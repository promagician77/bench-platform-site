import { api, mode, resetDemo, ApiError } from './client.js';
import { fmt, ordinal, change, tone, esc, when, day } from './format.js';
import { rangeBar, trendChart, wireTips } from './charts.js';
import { adminRoutes } from './admin.js';

const $ = (s, el = document) => el.querySelector(s);
const root = $('#root');
export const state = { me: null, openYear: null, publishedYears: [] };
export const DEMO_ACCOUNTS = [
  ['priya@harborline.example', 'Priya Raman', 'Company lead, Harborline Foods. Fills in and submits the survey.'],
  ['sam@harborline.example', 'Sam Ortega', 'Company contributor, Harborline Foods. Fills in, cannot submit.'],
  ['dana@association.example', 'Dana Whitfield', 'Association admin. Builds the survey, manages users, publishes benchmarks.'],
  ['omar@association.example', 'Omar Haddad', 'Association analyst. Read-only view of submissions and benchmarks.'],
];
const DEMO_PASSWORD = 'Benchmark-demo-2026';

export function toast(text) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.textContent = text;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3000);
}

export function route() {
  const h = location.hash.slice(1) || '/';
  const [path, qs] = h.split('?');
  return { path, q: Object.fromEntries(new URLSearchParams(qs || '')) };
}
export const go = (path) => { location.hash = '#' + path; };
const isStaff = () => state.me && ['admin', 'analyst'].includes(state.me.role);

function shell(active, inner) {
  const me = state.me;
  const nav = isStaff()
    ? [['/admin', 'Overview'], ['/admin/surveys', 'Surveys'], ['/admin/submissions', 'Submissions'], ['/admin/benchmarks', 'Benchmarks'], ...(me.role === 'admin' ? [['/admin/users', 'Users'], ['/admin/audit', 'Audit log']] : []), ['/dashboard', 'Member dashboard'], ['/reports', 'Reports']]
    : [['/home', 'Home'], ['/survey', `${state.openYear || ''} survey`.trim()], ['/dashboard', 'Benchmarks'], ['/reports', 'Reports']];
  return `
  ${mode === 'demo' ? `<div class="demo-note" role="note"><span>Demo: runs entirely in your browser with invented data. Nothing you enter leaves this device.</span><button type="button" id="switch">Switch user</button><button type="button" id="reset">Reset demo data</button></div>` : ''}
  <header class="top">
    <a class="brand" href="#/"><i aria-hidden="true"></i>Benchmark Portal <small>Deduction Benchmarking</small></a>
    <div class="who"><span><b>${esc(me.name)}</b>${me.company ? `, ${esc(me.company.name)}` : ''}</span><span class="badge">${esc(me.roleLabel)}</span><button class="btn sm quiet" id="logout" type="button">Sign out</button></div>
  </header>
  <div class="layout">
    <nav class="side" aria-label="Main">${isStaff() ? '<h2>Association</h2>' : ''}${nav.map(([p, t]) => `<a href="#${p}" ${active === p ? 'aria-current="page"' : ''}>${esc(t)}</a>`).join('')}</nav>
    <main class="page" id="main" tabindex="-1">${inner}</main>
  </div>`;
}

function wireShell() {
  $('#logout').onclick = async () => { await api('POST', '/api/logout').catch(() => {}); state.me = null; go('/login'); };
  if ($('#switch')) $('#switch').onclick = async () => { await api('POST', '/api/logout').catch(() => {}); state.me = null; go('/login'); };
  if ($('#reset')) $('#reset').onclick = async () => { $('#reset').textContent = 'Resetting…'; await resetDemo(); state.me = null; toast('Demo data reset.'); go('/login'); };
}

let lastTitle = '';
export async function page(active, title, inner, after) {
  document.title = `${title} | Benchmark Portal`;
  if (title !== lastTitle) window.scrollTo(0, 0); // a new page starts at the top; a refresh of the same page keeps its place
  lastTitle = title;
  root.innerHTML = shell(active, inner);
  wireShell();
  if (after) await after($('#main'));
}

// ---------- login ----------
function loginView(q) {
  document.title = 'Sign in | Benchmark Portal';
  root.innerHTML = `
  ${mode === 'demo' ? '<div class="demo-note" role="note"><span>Demo: runs entirely in your browser with invented data. The first visit sets up the demo database, which takes a few seconds.</span></div>' : ''}
  <header class="top"><a class="brand" href="#/"><i aria-hidden="true"></i>Benchmark Portal <small>Deduction Benchmarking</small></a></header>
  <main class="login"><div class="card">
    <h1>Sign in</h1><p class="muted" style="margin:0 0 14px">Members see their own company and the published benchmarks.</p>
    <form id="lf" class="stack" novalidate>
      <label class="f">Email<input name="email" type="email" autocomplete="username" required></label>
      <label class="f">Password<input name="password" type="password" autocomplete="current-password" required></label>
      <p id="lerr" class="msg bad" role="alert" hidden></p>
      <button class="btn primary" type="submit">Sign in</button>
    </form>
    ${mode === 'demo' ? `<div class="quick"><p class="hint" style="margin:6px 0 0">Demo accounts (password ${DEMO_PASSWORD}):</p>${DEMO_ACCOUNTS.map(([e, n, d]) => `<button type="button" data-email="${e}"><b>${esc(n)}</b><span class="muted">${esc(d)}</span></button>`).join('')}</div>` : ''}
  </div></main>`;
  const f = $('#lf');
  const submit = async () => {
    const err = $('#lerr');
    err.hidden = true;
    const btn = f.querySelector('button[type=submit]');
    btn.disabled = true;
    btn.textContent = 'Signing in…';
    try {
      await api('POST', '/api/login', { body: { email: f.email.value, password: f.password.value } });
      await loadMe();
      go(q.next || (isStaff() ? '/admin' : '/home'));
    } catch (e) {
      err.textContent = e.message;
      err.hidden = false;
      btn.disabled = false;
      btn.textContent = 'Sign in';
    }
  };
  f.onsubmit = (e) => { e.preventDefault(); submit(); };
  root.querySelectorAll('.quick button').forEach((b) => (b.onclick = () => { f.email.value = b.dataset.email; f.password.value = DEMO_PASSWORD; submit(); }));
  if (q.as) { const b = root.querySelector(`.quick button[data-email^="${q.as}@"]`); if (b) b.click(); }
}

async function loadMe() {
  const r = await api('GET', '/api/me');
  state.me = r.user;
  state.openYear = r.openYear;
  state.publishedYears = r.publishedYears;
}

// ---------- participant home ----------
async function homeView() {
  const [sv, bm] = await Promise.all([api('GET', '/api/survey').catch(() => null), api('GET', '/api/benchmarks')]);
  const better = (r) => (r.pctRank === null ? null : r.direction === 'lower' ? 1 - r.pctRank : r.direction === 'higher' ? r.pctRank : null);
  const scored = bm.rows.filter((r) => better(r) !== null && r.stats && !r.stats.hidden).sort((a, b) => better(b) - better(a));
  const strong = scored.slice(0, 2), weak = scored.slice(-2).reverse();
  const st = sv ? sv.response.status : null;
  await page('/home', 'Home', `
    <header><h1>Welcome, ${esc(state.me.name.split(' ')[0])}</h1><p>${esc(state.me.company.name)}</p></header>
    <div class="stack">
      ${sv ? `<section class="card" aria-labelledby="sv-h"><div class="row" style="justify-content:space-between"><h2 id="sv-h" style="font-size:19px">${esc(sv.survey.title)}</h2><span class="status ${st}">${{ not_started: 'Not started', in_progress: 'In progress', submitted: 'Submitted' }[st]}</span></div>
        <div class="row" style="margin:12px 0"><div class="bar" style="flex:1;max-width:360px" role="progressbar" aria-valuenow="${Math.round(sv.response.progress * 100)}" aria-valuemin="0" aria-valuemax="100" aria-label="Survey progress"><i style="width:${sv.response.progress * 100}%"></i></div><span>${Math.round(sv.response.progress * 100)}% of required answers</span></div>
        <p class="muted" style="margin:0 0 12px">${st === 'submitted' ? `Submitted ${day(sv.response.submitted_at)}. Thank you.` : sv.response.updated_at ? `Last saved ${when(sv.response.updated_at)}. Pick up where you left off.` : 'Your answers save as you go, so you can stop and come back.'}</p>
        <a class="btn primary" href="#/survey">${st === 'submitted' ? 'View your answers' : st === 'in_progress' ? 'Continue the survey' : 'Start the survey'}</a></section>` : ''}
      <section class="card" aria-labelledby="hl-h"><h2 id="hl-h" style="font-size:19px">Your ${bm.year} benchmarks against ${esc(bm.segment.label.toLowerCase())}</h2>
        <div class="grid2" style="margin-top:12px">
          <div><h3 style="font-size:15px;margin-bottom:6px">Ahead of most peers</h3>${strong.map((r) => `<p style="margin:4px 0"><b>${esc(r.label)}</b>: ${fmt(r.own, r.unit)}, better than ${Math.round(better(r) * 100)}% of the group</p>`).join('') || '<p class="muted">Nothing to show.</p>'}</div>
          <div><h3 style="font-size:15px;margin-bottom:6px">Most room to improve</h3>${weak.map((r) => `<p style="margin:4px 0"><b>${esc(r.label)}</b>: ${fmt(r.own, r.unit)}, peer median ${fmt(r.stats.median, r.unit)}</p>`).join('') || '<p class="muted">Nothing to show.</p>'}</div>
        </div>
        <div class="row" style="margin-top:12px"><a class="btn" href="#/dashboard">See all benchmarks</a><a class="btn quiet" href="#/reports">Download your report</a></div></section>
    </div>`);
}

// ---------- survey ----------
async function surveyView(q) {
  let d;
  try {
    d = await api('GET', '/api/survey', { query: { year: q.year } });
  } catch (e) {
    return page('/survey', 'Survey', `<header><h1>Survey</h1></header><p class="msg warn">${esc(e.message)}</p>`);
  }
  const locked = d.response.status === 'submitted' || d.survey.status !== 'open';
  const raw = {};
  for (const x of d.questions) raw[x.metric_key] = d.values[x.metric_key] ?? '';
  const errors = {};
  let checks = d.checks;
  let current = Math.min(Number(q.s) || 0, d.sections.length); // index; sections.length = review
  let pending = {};
  let timer = null;
  let saving = false;

  const qOf = (sec) => d.questions.filter((x) => x.section_id === sec.id);
  const answered = (x) => raw[x.metric_key] !== '' && raw[x.metric_key] !== null && raw[x.metric_key] !== undefined;
  const secDone = (sec) => qOf(sec).filter((x) => x.required).every(answered);
  const display = (x, v) => (v === '' || v === null || v === undefined ? '' : x.type === 'currency' || x.type === 'number' ? (typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: 4 }) : v) : v);

  function input(x) {
    const id = `f-${x.metric_key}`;
    const dis = locked ? 'disabled' : '';
    const inv = errors[x.metric_key] ? 'aria-invalid="true"' : '';
    const desc = `aria-describedby="${id}-n"`;
    const val = esc(display(x, raw[x.metric_key]));
    if (x.type === 'dropdown') return `<select id="${id}" data-k="${x.metric_key}" ${dis} ${inv} ${desc}><option value="">Choose…</option>${x.options.map((o) => `<option ${raw[x.metric_key] === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    if (x.type === 'text') return `<textarea id="${id}" data-k="${x.metric_key}" ${dis} ${desc}>${val}</textarea>`;
    const box = `<input id="${id}" data-k="${x.metric_key}" type="text" inputmode="decimal" autocomplete="off" value="${val}" ${dis} ${inv} ${desc}>`;
    if (x.type === 'currency') return `<div class="affix"><span aria-hidden="true">$</span>${box}</div>`;
    if (x.type === 'percent') return `<div class="affix">${box}<span aria-hidden="true">%</span></div>`;
    return box;
  }
  const lastText = (x) => {
    const v = d.lastYear[x.metric_key];
    if (v === undefined || v === null) return '';
    return `Last year: ${x.type === 'currency' ? fmt(v, 'currency') : x.type === 'percent' ? v + '%' : typeof v === 'number' ? v.toLocaleString('en-US') : esc(v)}`;
  };
  const notes = (x) => {
    const n = [];
    if (errors[x.metric_key]) n.push(`<span class="err">${esc(errors[x.metric_key])}</span>`);
    for (const r of checks.errors) if (r.fields.includes(x.metric_key)) n.push(`<span class="err">${esc(r.message)}</span>`);
    if (checks.yoy[x.metric_key]) n.push(`<span class="warn">${esc(checks.yoy[x.metric_key])}</span>`);
    for (const r of checks.warnings) if (r.fields.includes(x.metric_key)) n.push(`<span class="warn">${esc(r.message)}</span>`);
    return n.join('');
  };

  function renderSection() {
    const box = $('#sbody');
    $('#secnav').innerHTML = d.sections.map((s, i) => `<button type="button" data-i="${i}" ${i === current ? 'aria-current="step"' : ''}><span>${i + 1}. ${esc(s.title)}</span>${secDone(s) ? '<span class="done" aria-label="complete">✓</span>' : ''}</button>`).join('') + `<button type="button" data-i="${d.sections.length}" ${current === d.sections.length ? 'aria-current="step"' : ''}><span>${locked ? 'Summary' : 'Review and submit'}</span></button>`;
    $('#secnav').querySelectorAll('button').forEach((b) => (b.onclick = () => { current = Number(b.dataset.i); renderSection(); $('#main').focus(); }));
    if (current === d.sections.length) return renderReview(box);
    const sec = d.sections[current];
    box.innerHTML = `<section class="card" aria-labelledby="sec-h"><h2 id="sec-h" style="font-size:20px">${esc(sec.title)}</h2><p class="muted" style="margin:4px 0 4px">${esc(sec.intro)}</p>
      ${qOf(sec).map((x) => `<div class="q"><label class="lab" for="f-${x.metric_key}">${esc(x.label)}${x.required ? '' : ' <span class="muted" style="font-weight:400">(optional)</span>'}</label>${x.help ? `<span class="hint">${esc(x.help)}</span>` : ''}<div class="input">${input(x)}</div><div id="f-${x.metric_key}-n" class="stack" style="gap:2px" aria-live="polite">${lastText(x) ? `<span class="last">${lastText(x)}</span>` : ''}${notes(x)}</div></div>`).join('')}</section>
      <div class="savebar"><span class="saved" id="saved" role="status">${locked ? (d.response.status === 'submitted' ? `Submitted ${when(d.response.submitted_at)}. Answers are locked.` : 'This survey is closed.') : d.response.updated_at ? `All changes saved. Last saved ${when(d.response.updated_at)}.` : 'Answers save as you type.'}</span>
      <span class="row">${current > 0 ? '<button class="btn quiet" type="button" id="prev">Previous section</button>' : ''}<button class="btn primary" type="button" id="next">${current === d.sections.length - 1 ? (locked ? 'Summary' : 'Review and submit') : 'Next section'}</button></span></div>`;
    box.querySelectorAll('[data-k]').forEach((el) => {
      const k = el.dataset.k;
      const queue = () => { raw[k] = el.value; pending[k] = el.value; clearTimeout(timer); timer = setTimeout(flush, 600); setSaved('Saving…'); };
      el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', queue);
      el.addEventListener('blur', () => { if (pending[k] !== undefined) { clearTimeout(timer); flush(); } });
    });
    if ($('#prev')) $('#prev').onclick = () => { current--; renderSection(); window.scrollTo(0, 0); };
    $('#next').onclick = async () => { await flush(); current++; renderSection(); window.scrollTo(0, 0); };
  }
  const setSaved = (t) => { const s = $('#saved'); if (s) s.textContent = t; };

  async function flush() {
    if (saving || !Object.keys(pending).length) return;
    const batch = pending;
    pending = {};
    saving = true;
    try {
      const r = await api('PUT', '/api/survey/values', { body: { year: d.survey.year, values: batch } });
      for (const k of Object.keys(batch)) delete errors[k];
      Object.assign(errors, r.errors);
      for (const k of r.saved) { const x = d.questions.find((y) => y.metric_key === k); if (x && ['number', 'currency', 'percent'].includes(x.type) && raw[k] !== '') raw[k] = Number(String(raw[k]).replace(/[$,%\s]/g, '')); }
      checks = r.checks;
      d.response.progress = r.progress;
      d.response.updated_at = r.updated_at;
      d.response.status = d.response.status === 'not_started' ? 'in_progress' : d.response.status;
      const active = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.k : null;
      // refresh only the notes and the section ticks, so typing is not interrupted
      for (const x of d.questions) {
        const n = document.getElementById(`f-${x.metric_key}-n`);
        if (n) n.innerHTML = `${lastText(x) ? `<span class="last">${lastText(x)}</span>` : ''}${notes(x)}`;
        const el = document.getElementById(`f-${x.metric_key}`);
        if (el) { if (errors[x.metric_key]) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid'); }
      }
      $('#secnav').querySelectorAll('button').forEach((b, i) => { if (i < d.sections.length) b.innerHTML = `<span>${i + 1}. ${esc(d.sections[i].title)}</span>${secDone(d.sections[i]) ? '<span class="done" aria-label="complete">✓</span>' : ''}`; });
      setSaved(Object.keys(r.errors).length ? 'Saved, except answers marked in red.' : `All changes saved at ${new Date(r.updated_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.`);
      if (active) { const el = document.getElementById(`f-${active}`); if (el && document.activeElement !== el) el.focus(); }
    } catch (e) {
      Object.assign(pending, batch);
      setSaved('Not saved: ' + e.message);
    } finally {
      saving = false;
      if (Object.keys(pending).length) { clearTimeout(timer); timer = setTimeout(flush, 600); }
    }
  }

  function renderReview(box) {
    const missing = d.questions.filter((x) => x.required && !answered(x));
    const yoys = Object.entries(checks.yoy);
    box.innerHTML = `<section class="card stack" aria-labelledby="rv-h"><h2 id="rv-h" style="font-size:20px">${locked ? 'Summary' : 'Review and submit'}</h2>
      ${locked ? `<p class="msg ok">${d.response.status === 'submitted' ? `Submitted ${when(d.response.submitted_at)}.` : 'This survey is closed.'} To change an answer, contact the association.</p>` : ''}
      ${missing.length ? `<div class="msg bad"><b>${missing.length} required answer${missing.length > 1 ? 's' : ''} still missing</b><ul>${missing.map((x) => `<li><a href="#" data-goto="${d.sections.findIndex((s) => s.id === x.section_id)}">${esc(x.label)}</a></li>`).join('')}</ul></div>` : !locked ? '<p class="msg ok">Every required answer is filled in.</p>' : ''}
      ${checks.errors.length ? `<div class="msg bad"><b>Checks that must pass</b><ul>${checks.errors.map((r) => `<li>${esc(r.message)}</li>`).join('')}</ul></div>` : ''}
      ${checks.warnings.length || yoys.length ? `<div class="msg warn"><b>Please confirm</b><ul>${checks.warnings.map((r) => `<li>${esc(r.message)}</li>`).join('')}${yoys.map(([k, t]) => `<li>${esc(d.questions.find((x) => x.metric_key === k).label)}: ${esc(t)}</li>`).join('')}</ul></div>` : ''}
      ${locked ? '' : d.canSubmit ? `<div class="row"><button class="btn primary" type="button" id="submit" ${missing.length || checks.errors.length ? 'disabled' : ''}>Submit ${d.survey.year} survey</button><span class="hint">After submitting, answers are locked. The association can reopen them.</span></div>` : '<p class="msg warn">Your role can fill in answers but not submit. Your company lead submits the survey.</p>'}
      <div class="tablewrap"><table class="t"><thead><tr><th scope="col">Question</th><th scope="col" class="num">Your answer</th><th scope="col" class="num">Last year</th></tr></thead><tbody>
      ${d.sections.map((s) => `<tr><th colspan="3" scope="colgroup" style="background:var(--soft)">${esc(s.title)}</th></tr>` + qOf(s).map((x) => `<tr><td>${esc(x.label)}</td><td class="num">${answered(x) ? esc(x.type === 'currency' ? fmt(Number(raw[x.metric_key]), 'currency') : x.type === 'percent' ? raw[x.metric_key] + '%' : display(x, raw[x.metric_key])) : '<span class="muted">–</span>'}</td><td class="num muted">${esc(lastText(x).replace('Last year: ', '')) || '–'}</td></tr>`).join('')).join('')}
      </tbody></table></div></section>`;
    box.querySelectorAll('[data-goto]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); current = Number(a.dataset.goto); renderSection(); }));
    if ($('#submit')) $('#submit').onclick = async () => {
      $('#submit').disabled = true;
      try {
        const r = await api('POST', '/api/survey/submit', { body: { year: d.survey.year } });
        toast('Survey submitted. Thank you.');
        go('/survey?s=' + d.sections.length + '&t=' + Date.now());
      } catch (e) {
        toast(e.message);
        $('#submit').disabled = false;
      }
    };
  }

  await page('/survey', d.survey.title, `<header><h1>${esc(d.survey.title)}</h1><p>${esc(state.me.company.name)}. ${locked ? 'Read only.' : 'Answers save automatically, so you can leave and come back.'}</p></header>
    <div class="survey"><nav class="sections" id="secnav" aria-label="Survey sections"></nav><div id="sbody"></div></div>`, () => renderSection());
  window.addEventListener('hashchange', () => { if (Object.keys(pending).length) flush(); }, { once: true });
}

// ---------- dashboard ----------
async function dashboardView(q) {
  let bm;
  try {
    bm = await api('GET', '/api/benchmarks', { query: { year: q.year, segment: q.segment } });
  } catch (e) {
    return page('/dashboard', 'Benchmarks', `<p class="msg warn">${esc(e.message)}</p>`);
  }
  if (!bm.rows.length) return page('/dashboard', 'Benchmarks', '<header><h1>Benchmarks</h1></header><p class="msg warn">No benchmarks have been published yet.</p>');
  const company = state.me.company;
  const groups = [...new Set(bm.rows.map((r) => r.section))];
  const pos = (r) => {
    if (r.pctRank === null) return '–';
    const b = r.direction === 'lower' ? 1 - r.pctRank : r.pctRank;
    return r.direction === 'neutral' ? `${ordinal(r.pctRank)}` : `${ordinal(r.pctRank)}<small class="muted">better than ${Math.round(b * 100)}%</small>`;
  };
  const rowHtml = (r) => {
    const h = r.stats && r.stats.hidden;
    return `<tr>
      <td class="metric"><button type="button" class="linkish" data-metric="${r.metric}" aria-label="Show the trend for ${esc(r.label)}"><b>${esc(r.label)}</b></button><small>${r.direction === 'lower' ? 'Lower is better' : r.direction === 'higher' ? 'Higher is better' : 'Context measure'}</small></td>
      ${company ? `<td class="num"><b>${fmt(r.own, r.unit)}</b>${r.ownYoy !== null ? `<br><span class="yoy ${tone(r.ownYoy, r.direction)}">${change(r.ownYoy)} vs ${bm.year - 1}</span>` : ''}</td>` : ''}
      ${h ? `<td colspan="3" class="hiddencell">Hidden for this group (${esc(r.stats.hidden)}).</td>` : `<td class="num">${fmt(r.stats.median, r.unit)}${r.peerYoy !== null ? `<br><span class="yoy">${change(r.peerYoy)} vs ${bm.year - 1}</span>` : ''}</td><td class="num">${fmt(r.stats.p25, r.unit, true)} to ${fmt(r.stats.p75, r.unit, true)}</td><td class="viz" tabindex="0">${rangeBar(r.stats, company ? r.own : null, r.unit, r.label)}</td>`}
      ${company ? `<td class="pos">${h ? '–' : pos(r)}</td>` : ''}
      <td class="num">${r.stats ? r.stats.n : '–'}</td></tr>`;
  };
  await page('/dashboard', 'Benchmarks', `
    <header><h1>${bm.year} benchmarks</h1><p>${company ? `${esc(company.name)} compared with ${esc(bm.segment.label.toLowerCase())}.` : `Published aggregates for ${esc(bm.segment.label.toLowerCase())}.`} Only group figures are shown; no other company's answers are visible.</p></header>
    <div class="controls">
      <label class="f">Survey year<select id="yr">${bm.years.map((y) => `<option ${y === bm.year ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
      <label class="f">Peer group<select id="seg">${bm.segments.map((s) => `<option value="${s.id}" ${s.id === bm.segment.id ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select></label>
      <div class="legend" aria-hidden="true">${company ? '<span><i class="k-you"></i>Your company</span>' : ''}<span><i class="k-mid"></i>Peer median</span><span><i class="k-band"></i>Middle half of peers</span><span><i class="k-outer"></i>10th to 90th percentile</span></div>
    </div>
    ${company && !bm.member ? '<p class="msg warn">Your company is not in this group. Your figures are shown for reference only.</p>' : ''}
    <div class="tablewrap"><table class="t bm"><caption class="sr-only">Benchmarks for ${esc(bm.segment.label)}, ${bm.year}</caption><thead><tr><th scope="col">Measure</th>${company ? '<th scope="col" class="num">You</th>' : ''}<th scope="col" class="num">Peer median</th><th scope="col" class="num">Middle half</th><th scope="col">Where you stand</th>${company ? '<th scope="col">Your percentile</th>' : ''}<th scope="col" class="num">Companies</th></tr></thead><tbody>
      ${groups.map((g) => `<tr class="section"><td colspan="${company ? 7 : 5}">${esc(g)}</td></tr>` + bm.rows.filter((r) => r.section === g).map(rowHtml).join('')).join('')}
    </tbody></table></div>
    <p class="hint" style="margin-top:8px">Groups smaller than ${bm.rules.minN} companies are never shown. Percentiles follow Excel's PERCENTILE.INC and PERCENTRANK.INC.</p>
    <section class="card panel" id="trend" aria-live="polite"><p class="muted" style="margin:0">Choose a measure to see its trend over the years.</p></section>`,
  async (main) => {
    wireTips(main);
    const nav = () => go(`/dashboard?year=${$('#yr').value}&segment=${$('#seg').value}`);
    $('#yr').onchange = nav;
    $('#seg').onchange = nav;
    const showTrend = async (metric) => {
      const t = await api('GET', '/api/trends', { query: { metric, segment: bm.segment.id } });
      $('#trend').innerHTML = `<div class="row" style="justify-content:space-between"><h2 style="font-size:19px">${esc(t.metric.label)}: trend for ${esc(t.segment.label.toLowerCase())}</h2><span class="hint">${t.metric.direction === 'lower' ? 'Lower is better' : t.metric.direction === 'higher' ? 'Higher is better' : ''}</span></div>
        <div class="legend" style="margin:8px 0" aria-hidden="true">${company ? '<span><i class="k-you"></i>Your company</span>' : ''}<span><i class="k-mid"></i>Peer median</span><span><i class="k-band"></i>Middle half of peers</span></div>
        ${trendChart(t.points, t.metric.unit, company ? 'You' : '')}
        <details style="margin-top:8px"><summary>Show as a table</summary><div class="tablewrap" style="margin-top:8px"><table class="t"><thead><tr><th scope="col">Year</th>${company ? '<th scope="col" class="num">You</th>' : ''}<th scope="col" class="num">Median</th><th scope="col" class="num">25th</th><th scope="col" class="num">75th</th><th scope="col" class="num">Companies</th></tr></thead><tbody>${t.points.map((p) => `<tr><td>${p.year}</td>${company ? `<td class="num">${fmt(p.own, t.metric.unit)}</td>` : ''}${p.stats && !p.stats.hidden ? `<td class="num">${fmt(p.stats.median, t.metric.unit)}</td><td class="num">${fmt(p.stats.p25, t.metric.unit)}</td><td class="num">${fmt(p.stats.p75, t.metric.unit)}</td>` : '<td colspan="3" class="muted">Hidden for this group</td>'}<td class="num">${p.stats ? p.stats.n : '–'}</td></tr>`).join('')}</tbody></table></div></details>`;
    };
    main.querySelectorAll('[data-metric]').forEach((b) => (b.onclick = () => { showTrend(b.dataset.metric); $('#trend').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }));
    const first = bm.rows.find((r) => r.stats && !r.stats.hidden && r.direction !== 'neutral');
    if (first) await showTrend(q.metric || first.metric);
  });
}

// ---------- reports ----------
async function reportsView(q) {
  const bm = await api('GET', '/api/benchmarks', { query: { year: q.year, segment: q.segment } });
  await page('/reports', 'Reports', `
    <header><h1>Reports</h1><p>Your benchmark report as a PDF to share, or an Excel workbook to work with. Both contain group figures only.</p></header>
    <section class="card stack">
      <div class="controls" style="margin:0">
        <label class="f">Survey year<select id="yr">${bm.years.map((y) => `<option ${y === bm.year ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
        <label class="f">Peer group<select id="seg">${bm.segments.map((s) => `<option value="${s.id}" ${s.id === bm.segment.id ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select></label>
      </div>
      <div class="row"><button class="btn primary" type="button" id="pdf">Download PDF report</button><button class="btn" type="button" id="xlsx">Download Excel workbook</button><span id="rs" class="hint" role="status"></span></div>
      <ul class="muted" style="margin:0;padding-left:18px"><li>PDF: summary table with your position on every measure, trend charts, definitions and the confidentiality rules.</li><li>Excel: the same figures as numbers, with your answers and the trends on separate sheets.</li></ul>
    </section>`, () => {
    const run = async (kind) => {
      const rs = $('#rs'); // kept, so a late finish after leaving the page does nothing visible
      rs.textContent = 'Preparing…';
      try {
        const data = await api('GET', '/api/report', { query: { year: $('#yr').value, segment: $('#seg').value, format: kind } });
        const ex = await import('./exports.js');
        const name = await (kind === 'pdf' ? ex.pdfReport(data) : ex.excelReport(data));
        rs.textContent = `Downloaded ${name}.`;
      } catch (e) {
        rs.textContent = 'Could not create the file: ' + e.message;
      }
    };
    $('#pdf').onclick = () => run('pdf');
    $('#xlsx').onclick = () => run('xlsx');
  });
}

// ---------- router ----------
const ROUTES = { '/home': homeView, '/survey': surveyView, '/dashboard': dashboardView, '/reports': reportsView, ...adminRoutes };

async function render() {
  const { path, q } = route();
  if (path === '/login') return loginView(q);
  if (!state.me) {
    try {
      await loadMe();
    } catch {
      return go('/login' + (path && path !== '/' ? `?next=${encodeURIComponent(path)}` : ''));
    }
  }
  const fn = ROUTES[path];
  if (!fn) return go(isStaff() ? '/admin' : '/home');
  if (path.startsWith('/admin') && !isStaff()) return go('/home');
  try {
    await fn(q);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { state.me = null; return go('/login'); }
    await page(path, 'Error', `<p class="msg bad">${esc(e.message)}</p>`);
  }
}

window.addEventListener('hashchange', render);
root.innerHTML = '<p class="loading">Loading…</p>';
render();
