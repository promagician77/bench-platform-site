// The platform API. The same handlers run in the Node server and in the demo's
// browser worker. Every request is checked here: who is signed in, what their role
// allows, and (for member companies) that they only ever touch their own company.
import { can, isCompanyRole, ROLES } from './rbac.js';
import { summarize, percentRankInc, yoy } from './stats.js';
import { suppress, publishable, DEFAULT_RULES } from './disclosure.js';
import { validateField, compileRules, derive, checkRules, yoyWarnings, progress, missingRequired } from './survey.js';
import { parse, refs } from './formula.js';
import * as C from './crypto.js';

export class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
const fail = (s, m, x) => { throw new HttpError(s, m, x); };

const SESSION_HOURS = 8;
const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;

export function createApi({ db, master, clock = () => Date.now() }) {
  const iso = () => new Date(clock()).toISOString();
  const keyCache = new Map();

  // ---------- helpers ----------
  const audit = (user, action, target = '', detail = '') =>
    db.run('INSERT INTO audit_log (at, user_id, action, target, detail) VALUES (?,?,?,?,?)', [iso(), user ? user.id : null, action, target, typeof detail === 'string' ? detail : JSON.stringify(detail)]);

  const survey = (year) => {
    const s = year ? db.get('SELECT * FROM surveys WHERE year = ?', [Number(year)]) : db.get("SELECT * FROM surveys WHERE status = 'open' ORDER BY year DESC LIMIT 1");
    if (!s) fail(404, 'No such survey.');
    return s;
  };

  async function dataKey(surveyId) {
    if (keyCache.has(surveyId)) return keyCache.get(surveyId);
    let row = db.get('SELECT wrapped FROM data_keys WHERE survey_id = ?', [surveyId]);
    let key;
    if (!row) {
      const k = await C.newDataKey(master);
      db.run('INSERT INTO data_keys (survey_id, wrapped) VALUES (?,?)', [surveyId, k.wrapped]);
      key = k.key;
    } else key = await C.unwrapDataKey(master, row.wrapped);
    keyCache.set(surveyId, key);
    return key;
  }

  const metrics = () => db.all('SELECT * FROM metrics ORDER BY rowid');

  function definition(s, includeHidden = false) {
    const sections = db.all('SELECT id, title, intro, position FROM sections WHERE survey_id = ? ORDER BY position', [s.id]);
    const questions = db
      .all(`SELECT * FROM questions WHERE survey_id = ? ${includeHidden ? '' : 'AND active = 1'} ORDER BY position`, [s.id])
      .map((q) => ({ ...q, options: q.options ? JSON.parse(q.options) : null }));
    const rules = db.all('SELECT id, expr, message, severity, position FROM rules WHERE survey_id = ? ORDER BY position', [s.id]);
    return { survey: s, sections, questions, rules };
  }

  async function readValues(s, companyId) {
    const r = db.get('SELECT * FROM responses WHERE survey_id = ? AND company_id = ?', [s.id, companyId]);
    if (!r) return { response: null, values: {} };
    const key = await dataKey(s.id);
    const values = {};
    for (const row of db.all('SELECT metric_key, value_enc FROM response_values WHERE response_id = ?', [r.id])) {
      try {
        values[row.metric_key] = await C.decryptValue(key, C.aadFor(companyId, s.year, row.metric_key), row.value_enc);
      } catch {
        // Wrong key, edited ciphertext, or a value moved from another company's row.
        fail(500, `A stored answer failed its integrity check (${row.metric_key}). It has not been used.`);
      }
    }
    return { response: r, values };
  }

  async function writeValues(s, companyId, values, user) {
    let r = db.get('SELECT * FROM responses WHERE survey_id = ? AND company_id = ?', [s.id, companyId]);
    if (!r) {
      const { id } = db.run("INSERT INTO responses (survey_id, company_id, status, progress, updated_at, updated_by) VALUES (?,?, 'in_progress', 0, ?, ?)", [s.id, companyId, iso(), user.id]);
      r = db.get('SELECT * FROM responses WHERE id = ?', [id]);
    }
    const key = await dataKey(s.id);
    for (const [metric, value] of Object.entries(values)) {
      if (value === null) db.run('DELETE FROM response_values WHERE response_id = ? AND metric_key = ?', [r.id, metric]);
      else {
        const blob = await C.encryptValue(key, C.aadFor(companyId, s.year, metric), value);
        db.run('INSERT INTO response_values (response_id, metric_key, value_enc, updated_at) VALUES (?,?,?,?) ON CONFLICT (response_id, metric_key) DO UPDATE SET value_enc = excluded.value_enc, updated_at = excluded.updated_at', [r.id, metric, blob, iso()]);
      }
    }
    const { values: all } = await readValues(s, companyId);
    const def = definition(s);
    db.run('UPDATE responses SET progress = ?, updated_at = ?, updated_by = ? WHERE id = ?', [progress(def.questions, all), iso(), user.id, r.id]);
    return { response: db.get('SELECT * FROM responses WHERE id = ?', [r.id]), values: all };
  }

  const previousYear = (s) => db.get('SELECT * FROM surveys WHERE year = ?', [s.year - 1]);
  async function lastYearValues(s, companyId) {
    const p = previousYear(s);
    if (!p) return {};
    const { response, values } = await readValues(p, companyId);
    return response && response.status === 'submitted' ? values : {};
  }

  const settings = () => {
    const row = db.get("SELECT value FROM settings WHERE key = 'disclosure'");
    return row ? { ...DEFAULT_RULES, ...JSON.parse(row.value) } : { ...DEFAULT_RULES };
  };
  const segments = () => db.all('SELECT * FROM segments ORDER BY position').map((g) => ({ ...g, rule: JSON.parse(g.rule) }));
  const inSegment = (rule, v) => {
    if (rule.all) return true;
    const x = v[rule.metric];
    if (rule.equals !== undefined) return x === rule.equals;
    if (typeof x !== 'number') return false;
    return (rule.gte === undefined || x >= rule.gte) && (rule.lt === undefined || x < rule.lt);
  };

  async function submittedRows(s) {
    const ms = metrics();
    const out = [];
    for (const r of db.all("SELECT company_id FROM responses WHERE survey_id = ? AND status = 'submitted' ORDER BY company_id", [s.id])) {
      const { values } = await readValues(s, r.company_id);
      out.push({ company: r.company_id, values: derive(ms, values) });
    }
    return out;
  }

  // Benchmarks for one year: every metric x every peer group, with the
  // confidentiality rules applied across groups that split the same population.
  async function compute(s, rules = settings()) {
    const rows = await submittedRows(s);
    const segs = segments();
    const bms = metrics().filter((m) => m.benchmark);
    const result = [];
    for (const m of bms) {
      const cells = segs.map((g) => {
        const members = rows.filter((r) => inSegment(g.rule, r.values) && typeof r.values[m.key] === 'number');
        return { segment: g.id, partition: g.partition, members: members.map((r) => r.company), vals: members.map((r) => r.values[m.key]), stats: summarize(members.map((r) => r.values[m.key])) };
      });
      const hidden = suppress(cells, rules);
      for (const c of cells) result.push({ metric: m.key, ...c, hidden: hidden.get(c.segment) });
    }
    const membership = segs.map((g) => ({ segment: g.id, companies: rows.filter((r) => inSegment(g.rule, r.values)).map((r) => r.company) }));
    return { rows, cells: result, membership, rules };
  }

  async function publish(s, user) {
    const { cells, membership, rules, rows } = await compute(s);
    if (rows.length < rules.minN) fail(409, `At least ${rules.minN} submitted surveys are needed before publishing.`);
    db.exec('BEGIN');
    try {
      db.run('DELETE FROM snapshots WHERE survey_id = ?', [s.id]);
      db.run('DELETE FROM positions WHERE survey_id = ?', [s.id]);
      db.run('DELETE FROM memberships WHERE survey_id = ?', [s.id]);
      for (const c of cells) {
        if (c.hidden) {
          db.run('INSERT INTO snapshots (survey_id, segment_id, metric_key, n, hidden) VALUES (?,?,?,?,?)', [s.id, c.segment, c.metric, c.members.length, c.hidden]);
          continue;
        }
        const p = publishable(c.stats, rules);
        db.run('INSERT INTO snapshots (survey_id, segment_id, metric_key, n, mean, median, p10, p25, p75, p90, hidden) VALUES (?,?,?,?,?,?,?,?,?,?,?)', [s.id, c.segment, c.metric, p.n, p.mean, p.median, p.p10 ?? null, p.p25, p.p75, p.p90 ?? null, '']);
        c.members.forEach((company, i) => db.run('INSERT INTO positions (survey_id, segment_id, company_id, metric_key, pct_rank) VALUES (?,?,?,?,?)', [s.id, c.segment, company, c.metric, percentRankInc(c.vals, c.vals[i])]));
      }
      for (const m of membership) for (const company of m.companies) db.run('INSERT INTO memberships (survey_id, segment_id, company_id) VALUES (?,?,?)', [s.id, m.segment, company]);
      db.run("UPDATE surveys SET published_at = ?, status = 'closed' WHERE id = ?", [iso(), s.id]);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    audit(user, 'benchmarks.publish', `survey:${s.year}`, { companies: rows.length });
    return { year: s.year, companies: rows.length, cells: cells.length, hidden: cells.filter((c) => c.hidden).length };
  }

  const publishedYears = () => db.all('SELECT year FROM surveys WHERE published_at IS NOT NULL ORDER BY year').map((r) => r.year);
  const snap = (s, segment, metric) => db.get('SELECT * FROM snapshots WHERE survey_id = ? AND segment_id = ? AND metric_key = ?', [s.id, segment, metric]);
  const cleanSnap = (x) => (!x ? null : x.hidden ? { n: x.n, hidden: x.hidden } : { n: x.n, mean: x.mean, median: x.median, p10: x.p10, p25: x.p25, p75: x.p75, p90: x.p90 });

  async function ownDerived(s, companyId) {
    if (!companyId) return {};
    const { response, values } = await readValues(s, companyId);
    return response && response.status === 'submitted' ? derive(metrics(), values) : {};
  }

  async function benchmarks(user, year, segmentId) {
    const years = publishedYears();
    if (!years.length) return { years, segments: [], rows: [] };
    const y = year && years.includes(Number(year)) ? Number(year) : years[years.length - 1];
    const s = survey(y);
    const segs = segments();
    const seg = segs.find((g) => g.id === Number(segmentId)) || segs[0];
    const company = isCompanyRole(user.role) ? user.company_id : null;
    const own = await ownDerived(s, company);
    const prev = previousYear(s);
    const ownPrev = prev && prev.published_at ? await ownDerived(prev, company) : {};
    const member = company ? !!db.get('SELECT 1 FROM memberships WHERE survey_id = ? AND segment_id = ? AND company_id = ?', [s.id, seg.id, company]) : false;
    const rows = metrics()
      .filter((m) => m.benchmark)
      .map((m) => {
        const st = cleanSnap(snap(s, seg.id, m.key));
        const pst = prev && prev.published_at ? cleanSnap(snap(prev, seg.id, m.key)) : null;
        const pos = company ? db.get('SELECT pct_rank FROM positions WHERE survey_id = ? AND segment_id = ? AND company_id = ? AND metric_key = ?', [s.id, seg.id, company, m.key]) : null;
        return {
          metric: m.key, label: m.label, unit: m.unit, direction: m.direction, section: m.section, description: m.description,
          own: own[m.key] ?? null, ownPrev: ownPrev[m.key] ?? null, ownYoy: yoy(own[m.key], ownPrev[m.key]),
          stats: st, peerYoy: st && !st.hidden && pst && !pst.hidden ? yoy(st.median, pst.median) : null,
          pctRank: pos ? pos.pct_rank : null,
        };
      });
    return { year: y, years, segment: { id: seg.id, label: seg.label }, segments: segs.map((g) => ({ id: g.id, label: g.label })), member, rules: settings(), rows };
  }

  async function trends(user, metricKey, segmentId) {
    const m = db.get('SELECT * FROM metrics WHERE key = ? AND benchmark = 1', [metricKey]);
    if (!m) fail(404, 'No such benchmark.');
    const segs = segments();
    const seg = segs.find((g) => g.id === Number(segmentId)) || segs[0];
    const company = isCompanyRole(user.role) ? user.company_id : null;
    const points = [];
    for (const y of publishedYears()) {
      const s = survey(y);
      const own = await ownDerived(s, company);
      points.push({ year: y, own: own[m.key] ?? null, stats: cleanSnap(snap(s, seg.id, m.key)) });
    }
    return { metric: { key: m.key, label: m.label, unit: m.unit, direction: m.direction }, segment: { id: seg.id, label: seg.label }, points };
  }

  // ---------- sessions ----------
  async function userFromToken(token) {
    if (!token) return null;
    const row = db.get('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1', [await C.sha256(token), iso()]);
    return row || null;
  }
  const publicUser = (u) => {
    const c = u.company_id ? db.get('SELECT name FROM companies WHERE id = ?', [u.company_id]) : null;
    return { id: u.id, email: u.email, name: u.name, role: u.role, roleLabel: ROLES[u.role], company: c ? { id: u.company_id, name: c.name } : null };
  };

  const need = (user, perm) => {
    if (!user) fail(401, 'Please sign in.');
    if (!can(user, perm)) fail(403, 'Your role does not allow this.');
  };
  const num = (v, name) => {
    const n = Number(v);
    if (!Number.isInteger(n)) fail(400, `${name} is missing.`);
    return n;
  };
  const companyOf = (user) => {
    if (!isCompanyRole(user.role) || !user.company_id) fail(403, 'Only member companies fill in the survey.');
    return user.company_id;
  };

  // ---------- routes ----------
  const routes = [];
  const on = (method, pattern, fn) => routes.push({ method, re: typeof pattern === 'string' ? new RegExp(`^${pattern}$`) : pattern, fn });

  on('POST', '/api/login', async ({ b }) => {
    const email = String(b.email || '').trim().toLowerCase();
    const u = db.get('SELECT * FROM users WHERE email = ?', [email]);
    const generic = () => fail(401, 'Email or password is incorrect.');
    if (!u || !u.active || !u.password_hash) {
      await C.hashPassword('x', 1000); // similar work whether or not the account exists
      generic();
    }
    if (u.locked_until && u.locked_until > iso()) fail(423, `Too many attempts. Try again after ${new Date(u.locked_until).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.`);
    if (!(await C.verifyPassword(String(b.password || ''), u.password_hash))) {
      const n = u.failed_logins + 1;
      db.run('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?', [n >= LOCK_AFTER ? 0 : n, n >= LOCK_AFTER ? new Date(clock() + LOCK_MINUTES * 60000).toISOString() : null, u.id]);
      audit(u, n >= LOCK_AFTER ? 'login.locked' : 'login.failed', `user:${u.id}`);
      generic();
    }
    const token = C.randomToken();
    db.run('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)', [await C.sha256(token), u.id, iso(), new Date(clock() + SESSION_HOURS * 3600000).toISOString()]);
    db.run('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login = ? WHERE id = ?', [iso(), u.id]);
    audit(u, 'login', `user:${u.id}`);
    return { token, body: { user: publicUser(u) } };
  });

  on('POST', '/api/logout', async ({ token, user }) => {
    if (token) db.run('DELETE FROM sessions WHERE token_hash = ?', [await C.sha256(token)]);
    if (user) audit(user, 'logout', `user:${user.id}`);
    return { clear: true, body: { ok: true } };
  });

  on('GET', '/api/me', ({ user }) => {
    if (!user) fail(401, 'Please sign in.');
    const open = db.get("SELECT year FROM surveys WHERE status = 'open' ORDER BY year DESC LIMIT 1");
    return { body: { user: publicUser(user), openYear: open ? open.year : null, publishedYears: publishedYears() } };
  });

  // participant survey
  on('GET', '/api/survey', async ({ user, q }) => {
    need(user, 'survey.fill');
    const company = companyOf(user);
    const s = survey(q.year);
    if (s.status === 'draft') fail(404, 'This survey is not open yet.');
    const def = definition(s);
    const { response, values } = await readValues(s, company);
    const last = await lastYearValues(s, company);
    const compiled = compileRules(def.rules);
    const all = derive(metrics(), values);
    return {
      body: {
        ...def,
        response: response ? { status: response.status, progress: response.progress, updated_at: response.updated_at, submitted_at: response.submitted_at } : { status: 'not_started', progress: 0 },
        values, lastYear: last, canSubmit: can(user, 'survey.submit'),
        checks: { ...checkRules(compiled, all), yoy: yoyWarnings(def.questions, values, last) },
      },
    };
  });

  on('PUT', '/api/survey/values', async ({ user, b }) => {
    need(user, 'survey.fill');
    const company = companyOf(user);
    const s = survey(b.year);
    if (s.status !== 'open') fail(409, 'This survey is closed.');
    const current = db.get('SELECT status FROM responses WHERE survey_id = ? AND company_id = ?', [s.id, company]);
    if (current && current.status === 'submitted') fail(409, 'This survey has been submitted. Ask the association to reopen it to make changes.');
    const def = definition(s);
    const byKey = Object.fromEntries(def.questions.map((x) => [x.metric_key, x]));
    const errors = {};
    const ok = {};
    for (const [k, raw] of Object.entries(b.values || {})) {
      const qq = byKey[k];
      if (!qq) { errors[k] = 'Not a question in this survey.'; continue; }
      const r = validateField(qq, raw);
      if (r.error) errors[k] = r.error;
      else ok[k] = r.value;
    }
    const { response, values } = await writeValues(s, company, ok, user);
    audit(user, 'survey.save', `response:${response.id}`, { fields: Object.keys(ok) });
    const last = await lastYearValues(s, company);
    return { body: { saved: Object.keys(ok), errors, progress: response.progress, updated_at: response.updated_at, checks: { ...checkRules(compileRules(def.rules), derive(metrics(), values)), yoy: yoyWarnings(def.questions, values, last) } } };
  });

  on('POST', '/api/survey/submit', async ({ user, b }) => {
    need(user, 'survey.submit');
    const company = companyOf(user);
    const s = survey(b.year);
    if (s.status !== 'open') fail(409, 'This survey is closed.');
    const def = definition(s);
    const { response, values } = await readValues(s, company);
    if (!response) fail(422, 'Nothing has been entered yet.');
    if (response.status === 'submitted') fail(409, 'Already submitted.');
    const missing = missingRequired(def.questions, values);
    const { errors } = checkRules(compileRules(def.rules), derive(metrics(), values));
    if (missing.length || errors.length) fail(422, 'Some answers need attention before submitting.', { missing: missing.map((x) => x.metric_key), errors });
    db.run("UPDATE responses SET status = 'submitted', submitted_at = ?, submitted_by = ?, progress = 1 WHERE id = ?", [iso(), user.id, response.id]);
    audit(user, 'survey.submit', `response:${response.id}`);
    return { body: { ok: true, submitted_at: iso() } };
  });

  // benchmarks for members (and staff, who see aggregates without a company)
  on('GET', '/api/benchmarks', async ({ user, q }) => { need(user, 'benchmarks.view'); return { body: await benchmarks(user, q.year, q.segment) }; });
  on('GET', '/api/trends', async ({ user, q }) => { need(user, 'benchmarks.view'); return { body: await trends(user, q.metric, q.segment) }; });
  on('GET', '/api/report', async ({ user, q }) => {
    need(user, 'reports.download');
    const bm = await benchmarks(user, q.year, q.segment);
    const tr = [];
    for (const r of bm.rows) tr.push(await trends(user, r.metric, bm.segment && bm.segment.id));
    let answers = null;
    if (isCompanyRole(user.role) && bm.year) {
      const s = survey(bm.year);
      const def = definition(s);
      const { values } = await readValues(s, user.company_id);
      answers = def.questions.map((x) => ({ section: def.sections.find((z) => z.id === x.section_id)?.title, label: x.label, type: x.type, value: values[x.metric_key] ?? null }));
    }
    audit(user, 'report.download', `survey:${bm.year}`, { segment: bm.segment && bm.segment.label, format: q.format || '' });
    return { body: { user: publicUser(user), benchmarks: bm, trends: tr, answers, generatedAt: iso() } };
  });

  // ---------- administration ----------
  on('GET', '/api/admin/overview', ({ user }) => {
    need(user, 'admin.view');
    const s = db.get("SELECT * FROM surveys WHERE status = 'open' ORDER BY year DESC LIMIT 1") || db.get('SELECT * FROM surveys ORDER BY year DESC LIMIT 1');
    const companies = db.get('SELECT COUNT(*) AS n FROM companies WHERE active = 1').n;
    const by = Object.fromEntries(db.all('SELECT status, COUNT(*) AS n FROM responses WHERE survey_id = ? GROUP BY status', [s.id]).map((r) => [r.status, r.n]));
    return { body: { survey: s, companies, submitted: by.submitted || 0, inProgress: by.in_progress || 0, notStarted: companies - (by.submitted || 0) - (by.in_progress || 0), users: db.get('SELECT COUNT(*) AS n FROM users WHERE active = 1').n, publishedYears: publishedYears(), rules: settings() } };
  });

  on('GET', '/api/admin/surveys', ({ user }) => {
    need(user, 'admin.view');
    return {
      body: db.all('SELECT * FROM surveys ORDER BY year DESC').map((s) => ({
        ...s,
        questions: db.get('SELECT COUNT(*) AS n FROM questions WHERE survey_id = ? AND active = 1', [s.id]).n,
        submitted: db.get("SELECT COUNT(*) AS n FROM responses WHERE survey_id = ? AND status = 'submitted'", [s.id]).n,
        inProgress: db.get("SELECT COUNT(*) AS n FROM responses WHERE survey_id = ? AND status = 'in_progress'", [s.id]).n,
      })),
    };
  });

  on('GET', '/api/admin/survey', ({ user, q }) => {
    need(user, 'admin.view');
    const s = survey(q.year);
    return { body: { ...definition(s, true), metrics: metrics(), answered: db.all('SELECT DISTINCT rv.metric_key FROM response_values rv JOIN responses r ON r.id = rv.response_id WHERE r.survey_id = ?', [s.id]).map((r) => r.metric_key) } };
  });

  on('POST', '/api/admin/surveys/status', ({ user, b }) => {
    need(user, 'surveys.manage');
    const s = survey(b.year);
    if (!['draft', 'open', 'closed'].includes(b.status)) fail(400, 'Unknown status.');
    if (b.status === 'open' && db.get("SELECT 1 FROM surveys WHERE status = 'open' AND id != ?", [s.id])) fail(409, 'Close the other open survey first.');
    db.run('UPDATE surveys SET status = ? WHERE id = ?', [b.status, s.id]);
    audit(user, 'survey.status', `survey:${s.year}`, { status: b.status });
    return { body: { ok: true } };
  });

  on('POST', '/api/admin/surveys/copy', async ({ user, b }) => {
    need(user, 'surveys.manage');
    const from = survey(b.from);
    const to = Number(b.to);
    if (!Number.isInteger(to) || db.get('SELECT 1 FROM surveys WHERE year = ?', [to])) fail(409, `A ${to} survey already exists.`);
    const { id } = db.run("INSERT INTO surveys (year, title, status, created_at) VALUES (?,?, 'draft', ?)", [to, from.title.replace(String(from.year), String(to)), iso()]);
    const map = new Map();
    for (const sec of db.all('SELECT * FROM sections WHERE survey_id = ? ORDER BY position', [from.id])) map.set(sec.id, db.run('INSERT INTO sections (survey_id, title, intro, position) VALUES (?,?,?,?)', [id, sec.title, sec.intro, sec.position]).id);
    for (const x of db.all('SELECT * FROM questions WHERE survey_id = ? AND active = 1', [from.id]))
      db.run('INSERT INTO questions (survey_id, section_id, metric_key, label, help, type, required, min, max, decimals, options, position, active) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)', [id, map.get(x.section_id), x.metric_key, x.label, x.help, x.type, x.required, x.min, x.max, x.decimals, x.options, x.position]);
    for (const r of db.all('SELECT * FROM rules WHERE survey_id = ?', [from.id])) db.run('INSERT INTO rules (survey_id, expr, message, severity, position) VALUES (?,?,?,?,?)', [id, r.expr, r.message, r.severity, r.position]);
    await dataKey(id);
    audit(user, 'survey.copy', `survey:${to}`, { from: from.year });
    return { body: { year: to } };
  });

  const surveyOfSection = (id) => db.get('SELECT s.* FROM sections x JOIN surveys s ON s.id = x.survey_id WHERE x.id = ?', [id]) || fail(404, 'No such section.');
  const moveRow = (table, id, dir, scopeCol) => {
    const row = db.get(`SELECT * FROM ${table} WHERE id = ?`, [id]) || fail(404, 'Not found.');
    const sibs = db.all(`SELECT id, position FROM ${table} WHERE ${scopeCol} = ? ORDER BY position`, [row[scopeCol]]);
    const i = sibs.findIndex((r) => r.id === id);
    const j = i + (dir < 0 ? -1 : 1);
    if (j < 0 || j >= sibs.length) return;
    sibs.splice(j, 0, sibs.splice(i, 1)[0]);
    sibs.forEach((r, k) => db.run(`UPDATE ${table} SET position = ? WHERE id = ?`, [k + 1, r.id]));
  };

  on('POST', '/api/admin/sections', ({ user, b }) => {
    need(user, 'surveys.manage');
    const s = survey(b.year);
    const title = String(b.title || '').trim();
    if (!title) fail(400, 'Give the section a title.');
    const pos = (db.get('SELECT MAX(position) AS p FROM sections WHERE survey_id = ?', [s.id]).p || 0) + 1;
    const { id } = db.run('INSERT INTO sections (survey_id, title, intro, position) VALUES (?,?,?,?)', [s.id, title, String(b.intro || ''), pos]);
    audit(user, 'section.add', `section:${id}`, { title });
    return { body: { id } };
  });
  on('PUT', /^\/api\/admin\/sections\/(\d+)$/, ({ user, b, m }) => {
    need(user, 'surveys.manage');
    const id = Number(m[1]);
    surveyOfSection(id);
    const title = String(b.title || '').trim();
    if (!title) fail(400, 'Give the section a title.');
    db.run('UPDATE sections SET title = ?, intro = ? WHERE id = ?', [title, String(b.intro || ''), id]);
    audit(user, 'section.edit', `section:${id}`, { title });
    return { body: { ok: true } };
  });
  on('POST', /^\/api\/admin\/sections\/(\d+)\/move$/, ({ user, b, m }) => {
    need(user, 'surveys.manage');
    moveRow('sections', Number(m[1]), Number(b.dir), 'survey_id');
    audit(user, 'section.move', `section:${m[1]}`, { dir: b.dir });
    return { body: { ok: true } };
  });
  on('DELETE', /^\/api\/admin\/sections\/(\d+)$/, ({ user, m }) => {
    need(user, 'surveys.manage');
    const id = Number(m[1]);
    const s = surveyOfSection(id);
    const used = db.get('SELECT 1 FROM questions q JOIN response_values rv ON rv.metric_key = q.metric_key JOIN responses r ON r.id = rv.response_id AND r.survey_id = q.survey_id WHERE q.section_id = ? LIMIT 1', [id]);
    if (used) fail(409, 'This section has answers. Hide its questions instead, so no data is lost.');
    db.run('DELETE FROM questions WHERE section_id = ?', [id]);
    db.run('DELETE FROM sections WHERE id = ?', [id]);
    audit(user, 'section.remove', `section:${id}`, { survey: s.year });
    return { body: { ok: true } };
  });

  const QFIELDS = (b) => {
    const type = String(b.type || 'number');
    if (!['number', 'currency', 'percent', 'dropdown', 'text'].includes(type)) fail(400, 'Unknown field type.');
    const label = String(b.label || '').trim();
    if (!label) fail(400, 'The question needs wording.');
    const optNum = (v) => (v === '' || v === null || v === undefined ? null : Number.isFinite(Number(v)) ? Number(v) : fail(400, 'Limits must be numbers.'));
    let options = null;
    if (type === 'dropdown') {
      const list = (Array.isArray(b.options) ? b.options : String(b.options || '').split('\n')).map((x) => String(x).trim()).filter(Boolean);
      if (list.length < 2) fail(400, 'A dropdown needs at least two options.');
      options = JSON.stringify(list);
    }
    const min = optNum(b.min), max = optNum(b.max);
    if (min !== null && max !== null && min > max) fail(400, 'The minimum is above the maximum.');
    return { type, label, help: String(b.help || ''), required: b.required ? 1 : 0, min, max, decimals: Math.max(0, Math.min(4, Number(b.decimals) || 0)), options };
  };
  const unitFor = (type) => ({ currency: 'currency', percent: 'percent', dropdown: 'choice', text: 'text' })[type] || 'number';

  on('POST', '/api/admin/questions', ({ user, b }) => {
    need(user, 'surveys.manage');
    const s = survey(b.year);
    const sec = db.get('SELECT * FROM sections WHERE id = ? AND survey_id = ?', [Number(b.section_id), s.id]) || fail(400, 'Pick a section.');
    const f = QFIELDS(b);
    let key = String(b.metric_key || '').trim();
    if (b.new_metric) {
      key = String(b.new_metric.key || '').trim().toLowerCase();
      if (!/^[a-z][a-z0-9_]{2,40}$/.test(key)) fail(400, 'Metric keys use lowercase letters, numbers and underscores (3 to 41 characters).');
      if (db.get('SELECT 1 FROM metrics WHERE key = ?', [key])) fail(409, 'That metric key already exists. Choose it from the list instead.');
      db.run('INSERT INTO metrics (key, label, unit, direction, benchmark, section, description) VALUES (?,?,?,?,?,?,?)', [key, String(b.new_metric.label || f.label), unitFor(f.type), ['higher', 'lower', 'neutral'].includes(b.new_metric.direction) ? b.new_metric.direction : 'neutral', b.new_metric.benchmark && ['number', 'currency', 'percent'].includes(f.type) ? 1 : 0, sec.title, '']);
    } else if (!db.get('SELECT 1 FROM metrics WHERE key = ?', [key])) fail(400, 'Choose a metric or create a new one.');
    const existing = db.get('SELECT id, active FROM questions WHERE survey_id = ? AND metric_key = ?', [s.id, key]);
    if (existing && existing.active) fail(409, 'That metric is already asked in this survey.');
    const pos = (db.get('SELECT MAX(position) AS p FROM questions WHERE section_id = ?', [sec.id]).p || 0) + 1;
    let id;
    if (existing) {
      db.run('UPDATE questions SET section_id = ?, label = ?, help = ?, type = ?, required = ?, min = ?, max = ?, decimals = ?, options = ?, position = ?, active = 1 WHERE id = ?', [sec.id, f.label, f.help, f.type, f.required, f.min, f.max, f.decimals, f.options, pos, existing.id]);
      id = existing.id;
    } else id = db.run('INSERT INTO questions (survey_id, section_id, metric_key, label, help, type, required, min, max, decimals, options, position) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', [s.id, sec.id, key, f.label, f.help, f.type, f.required, f.min, f.max, f.decimals, f.options, pos]).id;
    audit(user, 'question.add', `question:${id}`, { metric: key, label: f.label });
    return { body: { id, metric_key: key } };
  });
  on('PUT', /^\/api\/admin\/questions\/(\d+)$/, ({ user, b, m }) => {
    need(user, 'surveys.manage');
    const id = Number(m[1]);
    const qq = db.get('SELECT * FROM questions WHERE id = ?', [id]) || fail(404, 'No such question.');
    const f = QFIELDS({ ...qq, options: qq.options ? JSON.parse(qq.options) : null, ...b });
    db.run('UPDATE questions SET label = ?, help = ?, type = ?, required = ?, min = ?, max = ?, decimals = ?, options = ? WHERE id = ?', [f.label, f.help, f.type, f.required, f.min, f.max, f.decimals, f.options, id]);
    audit(user, 'question.edit', `question:${id}`, { label: f.label });
    return { body: { ok: true } };
  });
  on('POST', /^\/api\/admin\/questions\/(\d+)\/move$/, ({ user, b, m }) => {
    need(user, 'surveys.manage');
    moveRow('questions', Number(m[1]), Number(b.dir), 'section_id');
    audit(user, 'question.move', `question:${m[1]}`, { dir: b.dir });
    return { body: { ok: true } };
  });
  on('DELETE', /^\/api\/admin\/questions\/(\d+)$/, ({ user, m }) => {
    need(user, 'surveys.manage');
    const id = Number(m[1]);
    const qq = db.get('SELECT * FROM questions WHERE id = ?', [id]) || fail(404, 'No such question.');
    const used = db.get('SELECT 1 FROM response_values rv JOIN responses r ON r.id = rv.response_id WHERE r.survey_id = ? AND rv.metric_key = ? LIMIT 1', [qq.survey_id, qq.metric_key]);
    if (used) db.run('UPDATE questions SET active = 0 WHERE id = ?', [id]);
    else db.run('DELETE FROM questions WHERE id = ?', [id]);
    audit(user, used ? 'question.hide' : 'question.remove', `question:${id}`, { metric: qq.metric_key });
    return { body: { ok: true, hidden: !!used } };
  });

  function checkExpr(s, expr) {
    let tree;
    try { tree = parse(String(expr || '')); } catch (e) { fail(400, `The rule does not read: ${e.message}.`); }
    if (tree.k !== 'cmp' && tree.k !== 'and' && tree.k !== 'or') fail(400, 'A rule must compare values, for example a + b = 100.');
    const known = new Set(metrics().map((x) => x.key));
    const unknown = [...refs(tree)].filter((r) => !known.has(r));
    if (unknown.length) fail(400, `Unknown metric: ${unknown.join(', ')}.`);
    return [...refs(tree)];
  }
  on('POST', '/api/admin/formula-check', ({ user, b }) => { need(user, 'surveys.manage'); return { body: { ok: true, refs: checkExpr(survey(b.year), b.expr) } }; });
  on('POST', '/api/admin/rules', ({ user, b }) => {
    need(user, 'surveys.manage');
    const s = survey(b.year);
    checkExpr(s, b.expr);
    const message = String(b.message || '').trim() || fail(400, 'Add the message participants will see.');
    const severity = b.severity === 'warning' ? 'warning' : 'error';
    const pos = (db.get('SELECT MAX(position) AS p FROM rules WHERE survey_id = ?', [s.id]).p || 0) + 1;
    const { id } = db.run('INSERT INTO rules (survey_id, expr, message, severity, position) VALUES (?,?,?,?,?)', [s.id, String(b.expr), message, severity, pos]);
    audit(user, 'rule.add', `rule:${id}`, { expr: b.expr });
    return { body: { id } };
  });
  on('DELETE', /^\/api\/admin\/rules\/(\d+)$/, ({ user, m }) => {
    need(user, 'surveys.manage');
    db.run('DELETE FROM rules WHERE id = ?', [Number(m[1])]);
    audit(user, 'rule.remove', `rule:${m[1]}`);
    return { body: { ok: true } };
  });

  on('GET', '/api/admin/submissions', ({ user, q }) => {
    need(user, 'submissions.view');
    const s = survey(q.year);
    const rows = db.all('SELECT c.id, c.name, r.status, r.progress, r.updated_at, r.submitted_at FROM companies c LEFT JOIN responses r ON r.company_id = c.id AND r.survey_id = ? WHERE c.active = 1 ORDER BY c.name', [s.id]);
    return { body: { survey: s, rows: rows.map((r) => ({ ...r, status: r.status || 'not_started', progress: r.progress || 0 })) } };
  });
  on('GET', '/api/admin/submission', async ({ user, q }) => {
    need(user, 'submissions.view');
    const s = survey(q.year);
    const company = db.get('SELECT * FROM companies WHERE id = ?', [num(q.company, 'Company')]) || fail(404, 'No such company.');
    const def = definition(s, true);
    const { response, values } = await readValues(s, company.id);
    audit(user, 'submission.view', `company:${company.id}`, { year: s.year });
    return { body: { ...def, company, response, values, lastYear: await lastYearValues(s, company.id), history: response ? db.all("SELECT a.at, a.action, a.detail, u.name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE a.target = ? ORDER BY a.id DESC LIMIT 30", [`response:${response.id}`]) : [] } };
  });
  on('PUT', '/api/admin/submission', async ({ user, b }) => {
    need(user, 'submissions.edit');
    const s = survey(b.year);
    const company = num(b.company, 'Company');
    const reason = String(b.reason || '').trim() || fail(400, 'Say why the answer is being changed. It goes in the audit trail.');
    const def = definition(s, true);
    const byKey = Object.fromEntries(def.questions.map((x) => [x.metric_key, x]));
    const ok = {};
    const errors = {};
    for (const [k, raw] of Object.entries(b.values || {})) {
      if (!byKey[k]) { errors[k] = 'Not a question in this survey.'; continue; }
      const r = validateField(byKey[k], raw);
      if (r.error) errors[k] = r.error;
      else ok[k] = r.value;
    }
    if (Object.keys(errors).length) fail(422, 'Some values are not valid.', { errors });
    const { response } = await writeValues(s, company, ok, user);
    audit(user, 'submission.edit', `response:${response.id}`, { fields: Object.keys(ok), reason });
    return { body: { ok: true } };
  });
  on('POST', '/api/admin/submission/status', ({ user, b }) => {
    need(user, 'submissions.edit');
    const s = survey(b.year);
    const r = db.get('SELECT * FROM responses WHERE survey_id = ? AND company_id = ?', [s.id, num(b.company, 'Company')]) || fail(404, 'Nothing submitted yet.');
    if (!['in_progress', 'submitted'].includes(b.status)) fail(400, 'Unknown status.');
    db.run('UPDATE responses SET status = ?, submitted_at = ? WHERE id = ?', [b.status, b.status === 'submitted' ? r.submitted_at || iso() : null, r.id]);
    audit(user, b.status === 'submitted' ? 'submission.lock' : 'submission.reopen', `response:${r.id}`);
    return { body: { ok: true } };
  });

  on('GET', '/api/admin/users', ({ user }) => {
    need(user, 'users.manage');
    return { body: { roles: ROLES, companies: db.all('SELECT id, name FROM companies WHERE active = 1 ORDER BY name'), users: db.all('SELECT u.id, u.email, u.name, u.role, u.company_id, c.name AS company, u.active, u.last_login, u.locked_until FROM users u LEFT JOIN companies c ON c.id = u.company_id ORDER BY u.role, c.name, u.name') } };
  });
  const tempPassword = () => C.randomToken(9);
  on('POST', '/api/admin/users', async ({ user, b }) => {
    need(user, 'users.manage');
    const email = String(b.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Enter a valid email.');
    if (db.get('SELECT 1 FROM users WHERE email = ?', [email])) fail(409, 'That email already has an account.');
    if (!ROLES[b.role]) fail(400, 'Pick a role.');
    const companyId = isCompanyRole(b.role) ? num(b.company_id, 'Company') : null;
    if (companyId && !db.get('SELECT 1 FROM companies WHERE id = ?', [companyId])) fail(400, 'Pick a company.');
    const pw = tempPassword();
    const { id } = db.run('INSERT INTO users (email, name, role, company_id, password_hash, created_at) VALUES (?,?,?,?,?,?)', [email, String(b.name || email).trim(), b.role, companyId, await C.hashPassword(pw), iso()]);
    audit(user, 'user.add', `user:${id}`, { email, role: b.role });
    return { body: { id, tempPassword: pw } };
  });
  on('PUT', /^\/api\/admin\/users\/(\d+)$/, ({ user, b, m }) => {
    need(user, 'users.manage');
    const id = Number(m[1]);
    const u = db.get('SELECT * FROM users WHERE id = ?', [id]) || fail(404, 'No such user.');
    const role = b.role || u.role;
    if (!ROLES[role]) fail(400, 'Pick a role.');
    const active = b.active === undefined ? u.active : b.active ? 1 : 0;
    if (id === user.id && (!active || role !== 'admin')) fail(409, 'You cannot remove your own admin access.');
    const companyId = isCompanyRole(role) ? num(b.company_id ?? u.company_id, 'Company') : null;
    db.run('UPDATE users SET role = ?, company_id = ?, active = ?, name = ? WHERE id = ?', [role, companyId, active, String(b.name || u.name), id]);
    if (!active) db.run('DELETE FROM sessions WHERE user_id = ?', [id]);
    audit(user, 'user.edit', `user:${id}`, { role, active });
    return { body: { ok: true } };
  });
  on('POST', /^\/api\/admin\/users\/(\d+)\/reset$/, async ({ user, m }) => {
    need(user, 'users.manage');
    const id = Number(m[1]);
    db.get('SELECT 1 FROM users WHERE id = ?', [id]) || fail(404, 'No such user.');
    const pw = tempPassword();
    db.run('UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL WHERE id = ?', [await C.hashPassword(pw), id]);
    db.run('DELETE FROM sessions WHERE user_id = ?', [id]);
    audit(user, 'user.reset', `user:${id}`);
    return { body: { tempPassword: pw } };
  });

  on('GET', '/api/admin/benchmarks', async ({ user, q }) => {
    need(user, 'admin.view');
    const s = survey(q.year);
    const segs = segments();
    const ms = Object.fromEntries(metrics().map((x) => [x.key, x]));
    if (q.mode === 'published') {
      const rows = db.all('SELECT * FROM snapshots WHERE survey_id = ?', [s.id]);
      return { body: { survey: s, segments: segs, metrics: ms, mode: 'published', cells: rows.map((r) => ({ metric: r.metric_key, segment: r.segment_id, n: r.n, stats: r.hidden ? null : r, hidden: r.hidden })) } };
    }
    const { cells, rows, rules } = await compute(s);
    return { body: { survey: s, segments: segs, metrics: ms, mode: 'preview', submitted: rows.length, rules, cells: cells.map((c) => ({ metric: c.metric, segment: c.segment, n: c.members.length, stats: c.stats, hidden: c.hidden })) } };
  });
  on('POST', '/api/admin/benchmarks/publish', async ({ user, b }) => { need(user, 'benchmarks.publish'); return { body: await publish(survey(b.year), user) }; });
  on('GET', '/api/admin/distribution', async ({ user, q }) => {
    need(user, 'submissions.view');
    const s = survey(q.year);
    const rows = await submittedRows(s);
    return { body: { values: rows.map((r) => r.values[q.metric]).filter((v) => typeof v === 'number').sort((a, c) => a - c) } };
  });
  on('GET', '/api/admin/settings', ({ user }) => { need(user, 'admin.view'); return { body: settings() }; });
  on('PUT', '/api/admin/settings', ({ user, b }) => {
    need(user, 'settings.manage');
    const minN = Number(b.minN), outerMinN = Number(b.outerMinN);
    if (!Number.isInteger(minN) || minN < 3 || minN > 50) fail(400, 'Minimum group size must be between 3 and 50.');
    if (!Number.isInteger(outerMinN) || outerMinN < minN) fail(400, 'The outer percentile minimum must be at least the group minimum.');
    const v = { minN, outerMinN, complementary: !!b.complementary };
    db.run("INSERT INTO settings (key, value) VALUES ('disclosure', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [JSON.stringify(v)]);
    audit(user, 'settings.disclosure', 'settings', v);
    return { body: v };
  });
  on('GET', '/api/admin/export', async ({ user, q }) => {
    need(user, 'data.export');
    const s = survey(q.year);
    const def = definition(s, true);
    const ms = metrics();
    const rows = [];
    for (const r of db.all('SELECT r.*, c.name FROM responses r JOIN companies c ON c.id = r.company_id WHERE r.survey_id = ? ORDER BY c.name', [s.id])) {
      const { values } = await readValues(s, r.company_id);
      rows.push({ company: r.name, status: r.status, submitted_at: r.submitted_at, values: derive(ms, values) });
    }
    audit(user, 'data.export', `survey:${s.year}`, { rows: rows.length });
    return { body: { survey: s, questions: def.questions, metrics: ms, rows } };
  });
  on('GET', '/api/admin/audit', ({ user, q }) => {
    need(user, 'audit.view');
    return { body: db.all('SELECT a.id, a.at, a.action, a.target, a.detail, u.name, u.email FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT ?', [Math.min(500, Number(q.limit) || 200)]) };
  });

  // ---------- dispatcher ----------
  async function handle({ method, path, query = {}, body = {}, token = null }) {
    try {
      const user = await userFromToken(token);
      for (const r of routes) {
        if (r.method !== method) continue;
        const m = path.match(r.re);
        if (!m) continue;
        const out = await r.fn({ user, q: query, b: body || {}, m, token });
        return { status: 200, ...out };
      }
      return { status: 404, body: { error: 'Not found.' } };
    } catch (e) {
      if (e instanceof HttpError) return { status: e.status, body: { error: e.message, ...(e.extra || {}) } };
      return { status: 500, body: { error: 'Something went wrong on the server.' }, internal: e };
    }
  }

  return { handle, publish: (year, user) => publish(survey(year), user), compute: (year, rules) => compute(survey(year), rules), writeValues: (year, company, values, user) => writeValues(survey(year), company, values, user), dataKey };
}
