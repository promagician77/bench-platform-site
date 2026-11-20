// Association staff views. Analysts see the same pages read-only; the API enforces it.
import { api } from './client.js';
import { fmt, esc, when, day } from './format.js';
import { stripPlot, wireTips } from './charts.js';
import { state, page, toast, go } from './app.js';

const $ = (s, el = document) => el.querySelector(s);
const isAdmin = () => state.me.role === 'admin';
const STATUS = { not_started: 'Not started', in_progress: 'In progress', submitted: 'Submitted', draft: 'Draft', open: 'Open', closed: 'Closed' };
const TYPES = { number: 'Number', currency: 'Currency ($)', percent: 'Percentage (%)', dropdown: 'Dropdown', text: 'Text' };
const yearOpts = (years, sel) => years.map((y) => `<option ${y === sel ? 'selected' : ''}>${y}</option>`).join('');
const call = async (fn, ok) => { try { const r = await fn(); if (ok) toast(ok); return r; } catch (e) { toast(e.message); throw e; } };

async function overview() {
  const o = await api('GET', '/api/admin/overview');
  const total = o.companies;
  await page('/admin', 'Overview', `
    <header><h1>${esc(o.survey.title)}</h1><p>Survey status: <span class="status ${o.survey.status}">${STATUS[o.survey.status]}</span>${o.survey.published_at ? ` Benchmarks published ${day(o.survey.published_at)}.` : ''}</p></header>
    <div class="tiles">
      <div class="tile"><b>${o.submitted}</b><span>submitted of ${total} member companies</span></div>
      <div class="tile"><b>${o.inProgress}</b><span>in progress</span></div>
      <div class="tile"><b>${o.notStarted}</b><span>not started</span></div>
      <div class="tile"><b>${o.users}</b><span>active users</span></div>
    </div>
    <section class="card" style="margin-top:16px"><h2 style="font-size:18px;margin-bottom:10px">Responses</h2>
      <svg viewBox="0 0 600 28" role="img" aria-label="${o.submitted} submitted, ${o.inProgress} in progress, ${o.notStarted} not started" style="width:100%;height:auto">
        <rect x="0" y="4" width="${(o.submitted / total) * 600}" height="20" rx="3" fill="#1e7b4a"/>
        <rect x="${(o.submitted / total) * 600 + 2}" y="4" width="${Math.max(0, (o.inProgress / total) * 600 - 2)}" height="20" rx="3" fill="#c98a12"/>
        <rect x="${((o.submitted + o.inProgress) / total) * 600 + 2}" y="4" width="${Math.max(0, (o.notStarted / total) * 600 - 2)}" height="20" rx="3" fill="#dce1e8"/></svg>
      <div class="legend" style="margin-top:8px"><span>Submitted ${o.submitted}</span><span>In progress ${o.inProgress}</span><span>Not started ${o.notStarted}</span></div>
      <div class="row" style="margin-top:12px"><a class="btn" href="#/admin/submissions?year=${o.survey.year}">See every company</a><a class="btn quiet" href="#/admin/benchmarks?year=${o.survey.year}">Preview ${o.survey.year} benchmarks</a>${isAdmin() ? `<a class="btn quiet" href="#/admin/builder?year=${o.survey.year}">Edit questions</a>` : ''}</div></section>
    <p class="hint" style="margin-top:12px">Confidentiality: groups under ${o.rules.minN} companies are hidden; 10th and 90th percentiles need ${o.rules.outerMinN}; complementary hiding is ${o.rules.complementary ? 'on' : 'off'}.</p>`);
}

async function surveys() {
  const list = await api('GET', '/api/admin/surveys');
  await page('/admin/surveys', 'Surveys', `
    <header><h1>Surveys</h1><p>One survey per year. Copy last year's to start the next; questions keep their metric keys so trends line up.</p></header>
    <div class="tablewrap"><table class="t"><thead><tr><th scope="col">Year</th><th scope="col">Title</th><th scope="col">Status</th><th scope="col" class="num">Questions</th><th scope="col" class="num">Submitted</th><th scope="col">Benchmarks</th><th scope="col">Actions</th></tr></thead><tbody>
    ${list.map((s) => `<tr><td>${s.year}</td><td>${esc(s.title)}</td><td><span class="status ${s.status}">${STATUS[s.status]}</span></td><td class="num">${s.questions}</td><td class="num">${s.submitted}${s.inProgress ? ` <span class="muted">(+${s.inProgress} in progress)</span>` : ''}</td><td>${s.published_at ? 'Published ' + day(s.published_at) : '<span class="muted">Not published</span>'}</td>
      <td><div class="row"><a class="btn sm" href="#/admin/builder?year=${s.year}">${isAdmin() ? 'Edit questions' : 'View questions'}</a>${isAdmin() ? `${s.status !== 'open' ? `<button class="btn sm quiet" data-status="open" data-year="${s.year}">Open</button>` : `<button class="btn sm quiet" data-status="closed" data-year="${s.year}">Close</button>`}` : ''}</div></td></tr>`).join('')}
    </tbody></table></div>
    ${isAdmin() ? `<form class="card row" id="copy" style="margin-top:16px;align-items:end"><label class="f">Copy the survey from<select name="from">${yearOpts(list.map((s) => s.year), list[0].year)}</select></label><label class="f">to year<input name="to" type="number" value="${list[0].year + 1}" min="2000" max="2100"></label><button class="btn" type="submit">Copy survey</button></form>` : ''}`,
  (main) => {
    main.querySelectorAll('[data-status]').forEach((b) => (b.onclick = async () => { await call(() => api('POST', '/api/admin/surveys/status', { body: { year: b.dataset.year, status: b.dataset.status } }), 'Survey updated.'); surveys(); }));
    if ($('#copy')) $('#copy').onsubmit = async (e) => { e.preventDefault(); const f = e.target; const r = await call(() => api('POST', '/api/admin/surveys/copy', { body: { from: f.from.value, to: f.to.value } }), 'Survey copied as a draft.'); go(`/admin/builder?year=${r.year}`); };
  });
}

// ---------- survey builder ----------
async function builder(q) {
  const d = await api('GET', '/api/admin/survey', { query: { year: q.year } });
  const year = d.survey.year;
  const edit = isAdmin();
  const answered = new Set(d.answered);
  const metricsUsed = new Set(d.questions.filter((x) => x.active).map((x) => x.metric_key));
  const qRow = (x, i, arr) => `<div class="qrow ${x.active ? '' : 'off'}">
      ${edit ? `<div class="mv"><button class="iconbtn" data-qmove="${x.id}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move up: ${esc(x.label)}">↑</button><button class="iconbtn" data-qmove="${x.id}" data-dir="1" ${i === arr.length - 1 ? 'disabled' : ''} aria-label="Move down: ${esc(x.label)}">↓</button></div>` : '<span></span>'}
      <div><b>${esc(x.label)}</b>${x.active ? '' : ' <span class="badge">hidden</span>'}<div class="meta">${TYPES[x.type]}${x.required ? ', required' : ', optional'}${x.min !== null ? `, min ${x.min}` : ''}${x.max !== null ? `, max ${x.max}` : ''}${x.options ? `, ${x.options.length} options` : ''}. Metric <code class="k">${esc(x.metric_key)}</code>${answered.has(x.metric_key) ? ', has answers' : ''}</div></div>
      ${edit && x.active ? `<div class="row"><button class="btn sm quiet" data-qedit="${x.id}">Edit</button><button class="btn sm quiet" data-qdel="${x.id}">${answered.has(x.metric_key) ? 'Hide' : 'Remove'}</button></div>` : '<span></span>'}</div>`;
  await page('/admin/surveys', `Questions ${year}`, `
    <header><h1>${esc(d.survey.title)}</h1><p>Status <span class="status ${d.survey.status}">${STATUS[d.survey.status]}</span>. ${edit ? 'Changes apply at once, and every change is written to the audit log.' : 'Read only for your role.'} Removing a question that already has answers hides it, so no data is lost.</p></header>
    <div class="builder">
      ${d.sections.map((s, si) => {
        const qs = d.questions.filter((x) => x.section_id === s.id);
        return `<section class="sec-card" aria-labelledby="s-${s.id}"><div class="sec-head"><div><h3 id="s-${s.id}">${si + 1}. ${esc(s.title)}</h3><span class="hint">${esc(s.intro)}</span></div>
          ${edit ? `<div class="row"><button class="iconbtn" data-smove="${s.id}" data-dir="-1" ${si === 0 ? 'disabled' : ''} aria-label="Move section up: ${esc(s.title)}">↑</button><button class="iconbtn" data-smove="${s.id}" data-dir="1" ${si === d.sections.length - 1 ? 'disabled' : ''} aria-label="Move section down: ${esc(s.title)}">↓</button><button class="btn sm quiet" data-sedit="${s.id}">Rename</button><button class="btn sm quiet" data-sdel="${s.id}">Delete</button><button class="btn sm" data-qadd="${s.id}">Add question</button></div>` : ''}</div>
          ${qs.map(qRow).join('') || '<p class="hint" style="padding:10px 14px;margin:0">No questions yet.</p>'}</section>`;
      }).join('')}
      ${edit ? '<form id="addsec" class="row"><label class="f" style="flex:1 1 260px">New section<input name="title" type="text" placeholder="For example: Systems and tools"></label><button class="btn" type="submit" style="align-self:end">Add section</button></form>' : ''}
      <section class="card" aria-labelledby="rules-h"><h2 id="rules-h" style="font-size:18px">Validation rules</h2><p class="hint" style="margin:4px 0 10px">Checked as participants type and again at submit. Errors block submitting; warnings ask them to confirm. Write rules with metric keys, for example <code class="k">trade_pct + non_trade_pct = 100</code>.</p>
        <div class="tablewrap"><table class="t"><thead><tr><th scope="col">Rule</th><th scope="col">Message to participants</th><th scope="col">Type</th>${edit ? '<th scope="col"><span class="sr-only">Actions</span></th>' : ''}</tr></thead><tbody>
        ${d.rules.map((r) => `<tr><td><code class="k">${esc(r.expr)}</code></td><td>${esc(r.message)}</td><td>${r.severity === 'error' ? 'Must pass' : 'Warning'}</td>${edit ? `<td><button class="btn sm quiet" data-rdel="${r.id}">Remove</button></td>` : ''}</tr>`).join('')}
        </tbody></table></div>
        ${edit ? `<form id="addrule" class="stack" style="margin-top:12px"><div class="grid2"><label class="f">Rule<input name="expr" type="text" placeholder="writeoff_usd <= total_deductions_usd" autocomplete="off"><small id="rcheck" aria-live="polite"></small></label><label class="f">Message<input name="message" type="text"></label></div><div class="row"><label class="check"><input type="checkbox" name="warning"> Warning only (does not block submitting)</label><button class="btn" type="submit">Add rule</button></div></form>` : ''}
      </section>
    </div>
    <dialog id="qdlg"><form method="dialog" class="inner" id="qform"></form></dialog>`,
  (main) => {
    const reload = () => builder({ year });
    main.querySelectorAll('[data-qmove]').forEach((b) => (b.onclick = async () => { await call(() => api('POST', `/api/admin/questions/${b.dataset.qmove}/move`, { body: { dir: b.dataset.dir } })); reload(); }));
    main.querySelectorAll('[data-smove]').forEach((b) => (b.onclick = async () => { await call(() => api('POST', `/api/admin/sections/${b.dataset.smove}/move`, { body: { dir: b.dataset.dir } })); reload(); }));
    main.querySelectorAll('[data-qdel]').forEach((b) => (b.onclick = async () => { const r = await call(() => api('DELETE', `/api/admin/questions/${b.dataset.qdel}`)); toast(r.hidden ? 'Question hidden. Its answers are kept.' : 'Question removed.'); reload(); }));
    main.querySelectorAll('[data-sdel]').forEach((b) => (b.onclick = async () => { await call(() => api('DELETE', `/api/admin/sections/${b.dataset.sdel}`), 'Section deleted.'); reload(); }));
    main.querySelectorAll('[data-rdel]').forEach((b) => (b.onclick = async () => { await call(() => api('DELETE', `/api/admin/rules/${b.dataset.rdel}`), 'Rule removed.'); reload(); }));
    main.querySelectorAll('[data-sedit]').forEach((b) => (b.onclick = async () => {
      const s = d.sections.find((x) => x.id === Number(b.dataset.sedit));
      openDialog(`<h2>Rename section</h2><label class="f">Title<input name="title" type="text" value="${esc(s.title)}" required></label><label class="f">Introduction<input name="intro" type="text" value="${esc(s.intro)}"></label><div class="row"><button class="btn primary" value="ok">Save</button><button class="btn quiet" value="cancel" formnovalidate>Cancel</button></div>`, async (f) => { await call(() => api('PUT', `/api/admin/sections/${s.id}`, { body: { title: f.title.value, intro: f.intro.value } }), 'Section saved.'); reload(); });
    }));
    const qForm = (x, sectionId) => {
      const t = x ? x.type : 'number';
      const free = d.metrics.filter((m) => !metricsUsed.has(m.key) && !m.formula);
      return `<h2>${x ? 'Edit question' : 'Add a question'}</h2>
        <label class="f">Question wording<input name="label" type="text" value="${esc(x ? x.label : '')}" required></label>
        <label class="f">Help text <small>Optional, shown under the question</small><input name="help" type="text" value="${esc(x ? x.help : '')}"></label>
        <div class="grid2"><label class="f">Answer type<select name="type">${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${k === t ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        ${x ? `<div class="f"><span>Metric</span><code class="k">${esc(x.metric_key)}</code><small>Fixed, so year-on-year trends stay comparable.</small></div>` : `<label class="f">Metric<select name="metric">${free.map((m) => `<option value="${m.key}">${esc(m.label)} (${m.key})</option>`).join('')}<option value="__new" ${free.length ? '' : 'selected'}>New metric…</option></select></label>`}</div>
        ${x ? '' : `<div class="grid2" id="newm" ${free.length ? 'hidden' : ''}><label class="f">New metric key<input name="nkey" type="text" placeholder="claims_portal_pct" autocomplete="off"><small>Lowercase letters, numbers and underscores.</small></label><label class="f">Benchmark it<select name="nbench"><option value="0">No, collect only</option><option value="higher">Yes, higher is better</option><option value="lower">Yes, lower is better</option><option value="neutral">Yes, context only</option></select></label></div>`}
        <div class="grid2"><label class="f">Minimum<input name="min" type="number" step="any" value="${x && x.min !== null ? x.min : ''}"></label><label class="f">Maximum<input name="max" type="number" step="any" value="${x && x.max !== null ? x.max : ''}"></label><label class="f">Decimal places<input name="decimals" type="number" min="0" max="4" value="${x ? x.decimals : 0}"></label></div>
        <label class="f" id="optsl" ${t === 'dropdown' ? '' : 'hidden'}>Dropdown options <small>One per line</small><textarea name="options">${esc(x && x.options ? x.options.join('\n') : '')}</textarea></label>
        <label class="check"><input type="checkbox" name="required" ${!x || x.required ? 'checked' : ''}> Required to submit</label>
        <p class="msg bad" id="qerr" hidden></p>
        <div class="row"><button class="btn primary" value="ok">${x ? 'Save question' : 'Add question'}</button><button class="btn quiet" value="cancel" formnovalidate>Cancel</button></div>`;
    };
    const qPayload = (f) => ({ label: f.label.value, help: f.help.value, type: f.type.value, min: f.min.value, max: f.max.value, decimals: f.decimals.value, options: f.options.value, required: f.required.checked });
    main.querySelectorAll('[data-qadd]').forEach((b) => (b.onclick = () => openDialog(qForm(null, b.dataset.qadd), async (f) => {
      const body = { year, section_id: Number(b.dataset.qadd), ...qPayload(f) };
      if (f.metric.value === '__new') body.new_metric = { key: f.nkey.value, label: f.label.value, benchmark: f.nbench.value !== '0', direction: f.nbench.value === '0' ? 'neutral' : f.nbench.value };
      else body.metric_key = f.metric.value;
      await api('POST', '/api/admin/questions', { body });
      toast('Question added.');
      reload();
    })));
    main.querySelectorAll('[data-qedit]').forEach((b) => (b.onclick = () => { const x = d.questions.find((y) => y.id === Number(b.dataset.qedit)); openDialog(qForm(x), async (f) => { await api('PUT', `/api/admin/questions/${x.id}`, { body: qPayload(f) }); toast('Question saved.'); reload(); }); }));
    if ($('#addsec')) $('#addsec').onsubmit = async (e) => { e.preventDefault(); await call(() => api('POST', '/api/admin/sections', { body: { year, title: e.target.title.value } }), 'Section added.'); reload(); };
    if ($('#addrule')) {
      const f = $('#addrule');
      let t;
      const rc = f.querySelector('#rcheck');
      f.expr.oninput = () => { clearTimeout(t); t = setTimeout(async () => { if (!f.expr.value.trim()) return (rc.textContent = ''); try { const r = await api('POST', '/api/admin/formula-check', { body: { year, expr: f.expr.value } }); rc.textContent = 'Reads correctly. Uses ' + r.refs.join(', ') + '.'; rc.style.color = 'var(--ok)'; } catch (e) { rc.textContent = e.message; rc.style.color = 'var(--bad)'; } }, 300); };
      f.onsubmit = async (e) => { e.preventDefault(); await call(() => api('POST', '/api/admin/rules', { body: { year, expr: f.expr.value, message: f.message.value, severity: f.warning.checked ? 'warning' : 'error' } }), 'Rule added.'); reload(); };
    }
  });
}

function openDialog(html, onOk) {
  const dlg = $('#qdlg');
  const f = $('#qform');
  f.innerHTML = html;
  const type = f.querySelector('[name=type]');
  if (type) type.onchange = () => { f.querySelector('#optsl').hidden = type.value !== 'dropdown'; };
  const metric = f.querySelector('[name=metric]');
  if (metric) metric.onchange = () => { f.querySelector('#newm').hidden = metric.value !== '__new'; };
  f.onsubmit = async (e) => {
    if (e.submitter && e.submitter.value === 'cancel') return;
    e.preventDefault();
    try {
      await onOk(f);
      dlg.close();
    } catch (err) {
      const box = f.querySelector('#qerr') || f.appendChild(Object.assign(document.createElement('p'), { className: 'msg bad', id: 'qerr' }));
      box.hidden = false;
      box.textContent = err.message;
    }
  };
  dlg.showModal();
}

// ---------- submissions ----------
async function submissions(q) {
  const list = await api('GET', '/api/admin/surveys');
  const year = Number(q.year) || list[0].year;
  const d = await api('GET', '/api/admin/submissions', { query: { year } });
  const by = (s) => d.rows.filter((r) => r.status === s).length;
  await page('/admin/submissions', 'Submissions', `
    <header><h1>Submissions</h1><p>${by('submitted')} submitted, ${by('in_progress')} in progress, ${by('not_started')} not started.</p></header>
    <div class="controls"><label class="f">Survey year<select id="yr">${yearOpts(list.map((s) => s.year), year)}</select></label><label class="f">Show<select id="flt"><option value="">All companies</option><option value="submitted">Submitted</option><option value="in_progress">In progress</option><option value="not_started">Not started</option></select></label>
      <button class="btn" type="button" id="exp" style="align-self:end">Export all answers to Excel</button><span id="es" class="hint" role="status" style="align-self:end"></span></div>
    <div class="tablewrap"><table class="t"><thead><tr><th scope="col">Company</th><th scope="col">Status</th><th scope="col">Progress</th><th scope="col">Last saved</th><th scope="col">Submitted</th><th scope="col"><span class="sr-only">Open</span></th></tr></thead><tbody id="rows">
    ${d.rows.map((r) => `<tr data-st="${r.status}"><td>${esc(r.name)}</td><td><span class="status ${r.status}">${STATUS[r.status]}</span></td><td><div class="row" style="flex-wrap:nowrap"><div class="bar" style="width:90px" aria-hidden="true"><i style="width:${r.progress * 100}%"></i></div><span class="hint">${Math.round(r.progress * 100)}%</span></div></td><td>${when(r.updated_at)}</td><td>${day(r.submitted_at)}</td><td>${r.status !== 'not_started' ? `<a class="btn sm quiet" href="#/admin/submission?year=${year}&company=${r.id}">Open</a>` : ''}</td></tr>`).join('')}
    </tbody></table></div>`,
  () => {
    $('#yr').onchange = () => go(`/admin/submissions?year=${$('#yr').value}`);
    $('#flt').onchange = () => document.querySelectorAll('#rows tr').forEach((tr) => (tr.hidden = !!$('#flt').value && tr.dataset.st !== $('#flt').value));
    $('#exp').onclick = async () => {
      $('#es').textContent = 'Preparing…';
      try {
        const data = await api('GET', '/api/admin/export', { query: { year } });
        const ex = await import('./exports.js');
        $('#es').textContent = 'Downloaded ' + (await ex.excelAdminExport(data)) + '.';
      } catch (e) { $('#es').textContent = e.message; }
    };
  });
}

async function submission(q) {
  const d = await api('GET', '/api/admin/submission', { query: { year: q.year, company: q.company } });
  const edit = isAdmin();
  const show = (x, v) => (v === undefined || v === null ? '' : x.type === 'currency' ? fmt(v, 'currency') : x.type === 'percent' ? v + '%' : typeof v === 'number' ? v.toLocaleString('en-US') : v);
  await page('/admin/submissions', d.company.name, `
    <header><h1>${esc(d.company.name)}</h1><p>${d.survey.year} survey. <span class="status ${d.response ? d.response.status : 'not_started'}">${STATUS[d.response ? d.response.status : 'not_started']}</span> ${d.response && d.response.submitted_at ? `Submitted ${when(d.response.submitted_at)}.` : ''}</p></header>
    ${edit ? `<div class="row" style="margin-bottom:12px">${d.response && d.response.status === 'submitted' ? '<button class="btn" id="reopen">Reopen for the company</button>' : d.response ? '<button class="btn" id="lock">Mark as submitted</button>' : ''}<button class="btn primary" id="save">Save corrections</button></div>` : ''}
    <form id="sf" class="stack">
    ${d.sections.map((s) => `<section class="card"><h2 style="font-size:18px;margin-bottom:6px">${esc(s.title)}</h2><div class="tablewrap"><table class="t"><thead><tr><th scope="col">Question</th><th scope="col">Answer</th><th scope="col" class="num">Last year</th></tr></thead><tbody>
      ${d.questions.filter((x) => x.section_id === s.id).map((x) => `<tr><td>${esc(x.label)}${x.active ? '' : ' <span class="badge">hidden</span>'}</td><td style="min-width:200px">${edit ? (x.type === 'dropdown' ? `<select name="${x.metric_key}" aria-label="${esc(x.label)}"><option value=""></option>${x.options.map((o) => `<option ${d.values[x.metric_key] === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>` : `<input name="${x.metric_key}" type="text" aria-label="${esc(x.label)}" value="${esc(d.values[x.metric_key] ?? '')}">`) : esc(show(x, d.values[x.metric_key])) || '<span class="muted">–</span>'}</td><td class="num muted">${esc(show(x, d.lastYear[x.metric_key])) || '–'}</td></tr>`).join('')}
    </tbody></table></div></section>`).join('')}
    ${edit ? '<label class="f">Reason for the change <small>Required. Saved in the audit trail with your name.</small><input name="__reason" type="text"></label>' : ''}
    </form>
    <section class="card" style="margin-top:16px"><h2 style="font-size:18px;margin-bottom:8px">History</h2>${d.history.length ? `<ul style="margin:0;padding-left:18px">${d.history.map((h) => `<li>${when(h.at)}: ${esc(h.name || 'System')} ${esc(h.action.replace('.', ' '))}${h.detail && JSON.parse(h.detail).reason ? ` (“${esc(JSON.parse(h.detail).reason)}”)` : ''}</li>`).join('')}</ul>` : '<p class="muted">No history yet.</p>'}</section>`,
  () => {
    if (!edit) return;
    if ($('#save')) $('#save').onclick = async () => {
      const f = $('#sf');
      const values = {};
      for (const x of d.questions) { const el = f.elements[x.metric_key]; if (el && String(el.value) !== String(d.values[x.metric_key] ?? '')) values[x.metric_key] = el.value; }
      if (!Object.keys(values).length) return toast('Nothing has changed.');
      await call(() => api('PUT', '/api/admin/submission', { body: { year: d.survey.year, company: d.company.id, values, reason: f.elements.__reason.value } }), 'Corrections saved.');
      submission(q);
    };
    if ($('#reopen')) $('#reopen').onclick = async () => { await call(() => api('POST', '/api/admin/submission/status', { body: { year: d.survey.year, company: d.company.id, status: 'in_progress' } }), 'Reopened. The company can edit again.'); submission(q); };
    if ($('#lock')) $('#lock').onclick = async () => { await call(() => api('POST', '/api/admin/submission/status', { body: { year: d.survey.year, company: d.company.id, status: 'submitted' } }), 'Marked as submitted.'); submission(q); };
  });
}

// ---------- users ----------
async function users() {
  const d = await api('GET', '/api/admin/users');
  await page('/admin/users', 'Users', `
    <header><h1>Users</h1><p>Member users only ever see their own company's answers and the published group figures.</p></header>
    <form id="nu" class="card stack" style="margin-bottom:16px"><h2 style="font-size:18px">Add a user</h2>
      <div class="grid2"><label class="f">Name<input name="name" type="text" required></label><label class="f">Email<input name="email" type="email" required></label>
      <label class="f">Role<select name="role">${Object.entries(d.roles).map(([k, v]) => `<option value="${k}" ${k === 'company_lead' ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
      <label class="f" id="cl">Company<select name="company_id">${d.companies.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label></div>
      <div class="row"><button class="btn primary" type="submit">Add user</button><span id="nuout" role="status"></span></div></form>
    <div class="tablewrap"><table class="t"><thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Role</th><th scope="col">Company</th><th scope="col">Last sign-in</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>
    ${d.users.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${esc(d.roles[u.role])}</td><td>${esc(u.company || '–')}</td><td>${u.last_login ? when(u.last_login) : '<span class="muted">Never</span>'}</td><td>${u.active ? (u.locked_until && u.locked_until > new Date().toISOString() ? '<span class="status in_progress">Locked</span>' : '<span class="status submitted">Active</span>') : '<span class="status not_started">Deactivated</span>'}</td>
      <td><div class="row" style="flex-wrap:nowrap"><button class="btn sm quiet" data-reset="${u.id}">Reset password</button>${u.id !== state.me.id ? `<button class="btn sm quiet" data-active="${u.id}" data-to="${u.active ? 0 : 1}">${u.active ? 'Deactivate' : 'Reactivate'}</button>` : ''}</div></td></tr>`).join('')}
    </tbody></table></div>`,
  () => {
    const f = $('#nu');
    const sync = () => ($('#cl').hidden = !f.role.value.startsWith('company'));
    f.role.onchange = sync;
    sync();
    f.onsubmit = async (e) => {
      e.preventDefault();
      const r = await call(() => api('POST', '/api/admin/users', { body: { name: f.name.value, email: f.email.value, role: f.role.value, company_id: f.company_id.value } }));
      $('#nuout').innerHTML = `Added. Temporary password: <code class="k">${esc(r.tempPassword)}</code> (shown once; send it securely).`;
    };
    document.querySelectorAll('[data-reset]').forEach((b) => (b.onclick = async () => { const r = await call(() => api('POST', `/api/admin/users/${b.dataset.reset}/reset`)); toast('Temporary password: ' + r.tempPassword); }));
    document.querySelectorAll('[data-active]').forEach((b) => (b.onclick = async () => { await call(() => api('PUT', `/api/admin/users/${b.dataset.active}`, { body: { active: b.dataset.to === '1' } }), 'User updated.'); users(); }));
  });
}

// ---------- benchmarks (staff) ----------
async function benchmarksAdmin(q) {
  const list = await api('GET', '/api/admin/surveys');
  const year = Number(q.year) || list[0].year;
  const s = list.find((x) => x.year === year);
  const m = q.mode || (s.published_at ? 'published' : 'preview');
  const d = await api('GET', '/api/admin/benchmarks', { query: { year, mode: m } });
  const rules = await api('GET', '/api/admin/settings');
  const metricKeys = [...new Set(d.cells.map((c) => c.metric))];
  const cell = (mk, seg) => d.cells.find((c) => c.metric === mk && c.segment === seg);
  const hiddenCount = d.cells.filter((c) => c.hidden).length;
  await page('/admin/benchmarks', 'Benchmarks', `
    <header><h1>${year} benchmarks</h1><p>${m === 'preview' ? `Live preview from ${d.submitted} submitted surveys. Members do not see this until it is published.` : `Published ${day(s.published_at)}. This is exactly what members see.`} ${hiddenCount} of ${d.cells.length} figures are hidden by the confidentiality rules.</p></header>
    <div class="controls"><label class="f">Survey year<select id="yr">${yearOpts(list.map((x) => x.year), year)}</select></label><label class="f">View<select id="md"><option value="preview" ${m === 'preview' ? 'selected' : ''}>Live preview</option><option value="published" ${m === 'published' ? 'selected' : ''} ${s.published_at ? '' : 'disabled'}>Published</option></select></label>
      ${isAdmin() ? `<button class="btn primary" id="pub" style="align-self:end">${s.published_at ? 'Republish' : 'Publish'} ${year} benchmarks</button>` : ''}</div>
    <p class="hint">Median by peer group. Hover a figure for its spread; hidden cells show why.</p>
    <div class="tablewrap"><table class="t matrix"><thead><tr><th scope="col">Measure</th>${d.segments.map((g) => `<th scope="col" class="num">${esc(g.label)}</th>`).join('')}</tr></thead><tbody>
    ${metricKeys.map((mk) => `<tr><th scope="row"><button class="linkish" style="background:none;border:0;padding:0;font:inherit;font-weight:600;cursor:pointer;text-align:left" data-dist="${mk}">${esc(d.metrics[mk].label)}</button></th>${d.segments.map((g) => { const c = cell(mk, g.id); return `<td class="num" title="${c.hidden ? esc(c.hidden) : c.stats ? `n=${c.n}, 25th ${fmt(c.stats.p25, d.metrics[mk].unit)}, 75th ${fmt(c.stats.p75, d.metrics[mk].unit)}` : ''}">${c.hidden ? `<span class="muted">hidden<br><small>n=${c.n}</small></span>` : c.stats ? `${fmt(c.stats.median, d.metrics[mk].unit, true)}<br><small class="muted">n=${c.n}</small>` : '–'}</td>`; }).join('')}</tr>`).join('')}
    </tbody></table></div>
    <section class="card panel" id="dist" aria-live="polite"><p class="muted" style="margin:0">Choose a measure to see every submitted value (no company names).</p></section>
    <form class="card stack panel" id="rules"><h2 style="font-size:18px">Confidentiality rules</h2>
      <div class="grid2"><label class="f">Smallest group shown<input name="minN" type="number" min="3" max="50" value="${rules.minN}" ${isAdmin() ? '' : 'disabled'}><small>No figure is published from fewer companies than this.</small></label>
      <label class="f">Smallest group for 10th and 90th percentiles<input name="outerMinN" type="number" min="3" max="50" value="${rules.outerMinN}" ${isAdmin() ? '' : 'disabled'}></label></div>
      <label class="check"><input type="checkbox" name="complementary" ${rules.complementary ? 'checked' : ''} ${isAdmin() ? '' : 'disabled'}> Complementary hiding: when one group in a split (size bands, industries) is hidden, hide enough others that it cannot be worked out from the total</label>
      ${isAdmin() ? '<div class="row"><button class="btn" type="submit">Save rules</button><span class="hint">Applies to previews now and to the next publish.</span></div>' : ''}</form>`,
  (main) => {
    wireTips(main);
    $('#yr').onchange = () => go(`/admin/benchmarks?year=${$('#yr').value}`);
    $('#md').onchange = () => go(`/admin/benchmarks?year=${year}&mode=${$('#md').value}`);
    if ($('#pub')) $('#pub').onclick = async () => { $('#pub').disabled = true; try { const r = await api('POST', '/api/admin/benchmarks/publish', { body: { year } }); toast(`Published from ${r.companies} companies; ${r.hidden} figures hidden.`); go(`/admin/benchmarks?year=${year}&mode=published&t=${Date.now()}`); } catch (e) { toast(e.message); $('#pub').disabled = false; } };
    main.querySelectorAll('[data-dist]').forEach((b) => (b.onclick = async () => {
      const mk = b.dataset.dist;
      const v = await api('GET', '/api/admin/distribution', { query: { year, metric: mk } });
      const all = cell(mk, d.segments[0].id);
      $('#dist').innerHTML = `<h2 style="font-size:18px;margin-bottom:6px">${esc(d.metrics[mk].label)}: all ${v.values.length} submitted values</h2>${all.stats ? stripPlot(v.values, all.stats, d.metrics[mk].unit) : ''}<p class="hint">Staff only. Useful for spotting values that need a call to the company before publishing.</p>`;
    }));
    $('#rules').onsubmit = async (e) => { e.preventDefault(); const f = e.target; await call(() => api('PUT', '/api/admin/settings', { body: { minN: Number(f.minN.value), outerMinN: Number(f.outerMinN.value), complementary: f.complementary.checked } }), 'Rules saved.'); benchmarksAdmin({ year, mode: 'preview' }); };
  });
}

async function audit() {
  const rows = await api('GET', '/api/admin/audit', { query: { limit: 200 } });
  await page('/admin/audit', 'Audit log', `
    <header><h1>Audit log</h1><p>Every sign-in, save, submission, correction, export and setting change. Values themselves are never written here.</p></header>
    <div class="tablewrap"><table class="t"><thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">What</th><th scope="col">Target</th><th scope="col">Detail</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td style="white-space:nowrap">${when(r.at)}</td><td>${esc(r.name || 'System')}</td><td>${esc(r.action)}</td><td><code class="k">${esc(r.target)}</code></td><td style="max-width:360px;overflow-wrap:anywhere"><small>${esc(r.detail)}</small></td></tr>`).join('')}
    </tbody></table></div>`);
}

export const adminRoutes = { '/admin': overview, '/admin/surveys': surveys, '/admin/builder': builder, '/admin/submissions': submissions, '/admin/submission': submission, '/admin/users': users, '/admin/benchmarks': benchmarksAdmin, '/admin/audit': audit };
