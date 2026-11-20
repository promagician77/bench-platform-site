// PDF and Excel files, made in the browser from the same API data the pages use.
// jsPDF (MIT) and ExcelJS (MIT) load only when a file is requested.
import { fmt, ordinal, change } from './format.js';

const scripts = {};
function load(src) {
  if (!scripts[src]) scripts[src] = new Promise((res, rej) => { const s = document.createElement('script'); s.src = new URL(src, import.meta.url).href; s.onload = res; s.onerror = () => rej(new Error('could not load ' + src)); document.head.appendChild(s); });
  return scripts[src];
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  return name;
}
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
async function fontB64(file) {
  const buf = await (await fetch(new URL(`../fonts/pdf/${file}`, import.meta.url))).arrayBuffer();
  let s = '';
  const a = new Uint8Array(buf);
  for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000));
  return btoa(s);
}

const PEER = [47, 93, 168], YOU = [194, 65, 12], INK = [26, 34, 48], MUTED = [86, 96, 112], LINE = [220, 225, 232], SOFT = [238, 241, 245];
const dirText = (d) => (d === 'lower' ? 'lower is better' : d === 'higher' ? 'higher is better' : 'context');

export async function pdfReport(data) {
  await load('./vendor/jspdf.umd.min.js');
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  doc.addFileToVFS('Barlow-Regular.ttf', await fontB64('Barlow-Regular.ttf'));
  doc.addFileToVFS('Barlow-SemiBold.ttf', await fontB64('Barlow-SemiBold.ttf'));
  doc.addFont('Barlow-Regular.ttf', 'Barlow', 'normal');
  doc.addFont('Barlow-SemiBold.ttf', 'Barlow', 'bold');
  const bm = data.benchmarks;
  const company = data.user.company;
  const who = company ? company.name : 'Association staff (group figures only)';
  doc.setProperties({ title: `${bm.year} Deduction Benchmarking Report: ${who}`, subject: `Compared with ${bm.segment.label}`, author: 'Benchmark Portal', creator: 'Benchmark Portal' });
  const W = 612, M = 48;
  const color = (c, kind = 'text') => (kind === 'text' ? doc.setTextColor(...c) : kind === 'fill' ? doc.setFillColor(...c) : doc.setDrawColor(...c));
  const text = (t, x, y, { size = 9.5, bold = false, c = INK, align = 'left' } = {}) => { doc.setFont('Barlow', bold ? 'bold' : 'normal'); doc.setFontSize(size); color(c); doc.text(String(t), x, y, { align }); };
  const footer = () => {
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      doc.setPage(i);
      text(`Confidential. Prepared for ${who}. Contains group figures only; no other company's answers.`, M, 772, { size: 7.5, c: MUTED });
      text(`Page ${i} of ${n}`, W - M, 772, { size: 7.5, c: MUTED, align: 'right' });
    }
  };

  // page 1: summary
  text(`${bm.year} Deduction Benchmarking Report`, M, 64, { size: 22, bold: true });
  text(`${who} compared with ${bm.segment.label.toLowerCase()}`, M, 86, { size: 12, c: MUTED });
  text(`Generated ${new Date(data.generatedAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}. Groups under ${bm.rules.minN} companies are hidden.`, M, 102, { size: 9, c: MUTED });
  let y = 130;
  // legend
  const legend = [[YOU, 'Your company', 'dot'], [PEER, 'Peer median', 'tick'], [PEER, 'Middle half of peers', 'band']].filter((l) => company || l[1] !== 'Your company');
  let lx = M;
  for (const [c, t, k] of legend) {
    if (k === 'dot') { color(c, 'fill'); doc.circle(lx + 4, y - 3, 4, 'F'); }
    else if (k === 'tick') { color(c, 'fill'); doc.rect(lx + 2, y - 8, 2.5, 10, 'F'); }
    else { doc.setFillColor(194, 206, 230); doc.rect(lx, y - 7, 16, 8, 'F'); }
    text(t, lx + 20, y, { size: 8.5, c: MUTED });
    lx += 30 + doc.getTextWidth(t) + 14;
  }
  y += 16;
  const cols = company ? [[M, 'Measure'], [262, 'You'], [320, 'Median'], [378, 'Middle half'], [458, 'Where you stand'], [W - M, 'Percentile']] : [[M, 'Measure'], [300, 'Median'], [370, 'Middle half'], [458, 'Spread'], [W - M, 'Companies']];
  color(SOFT, 'fill');
  doc.rect(M - 6, y - 11, W - 2 * M + 12, 17, 'F');
  cols.forEach(([x, t], i) => text(t, x, y, { size: 8.5, bold: true, c: MUTED, align: i > 0 && i < cols.length - 1 && t !== 'Where you stand' && t !== 'Spread' ? 'right' : i === cols.length - 1 ? 'right' : 'left' }));
  y += 18;
  const bar = (s, own, x0, x1, yy) => {
    const vals = [s.p10 ?? s.p25, s.p90 ?? s.p75, s.median, own].filter((v) => typeof v === 'number');
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const pad = (hi - lo || 1) * 0.08; lo -= pad; hi += pad;
    const X = (v) => x0 + ((v - lo) / (hi - lo)) * (x1 - x0);
    color(LINE, 'draw'); doc.setLineWidth(1); doc.line(x0, yy, x1, yy);
    if (s.p10 != null) { doc.setFillColor(224, 231, 243); doc.rect(X(s.p10), yy - 5, Math.max(1, X(s.p90) - X(s.p10)), 10, 'F'); }
    doc.setFillColor(176, 194, 226); doc.rect(X(s.p25), yy - 5, Math.max(1, X(s.p75) - X(s.p25)), 10, 'F');
    color(PEER, 'fill'); doc.rect(X(s.median) - 1, yy - 7, 2, 14, 'F');
    if (typeof own === 'number') { doc.setFillColor(255, 255, 255); doc.circle(X(own), yy, 5, 'F'); color(YOU, 'fill'); doc.circle(X(own), yy, 3.8, 'F'); }
  };
  const sections = [...new Set(bm.rows.map((r) => r.section))];
  for (const sec of sections) {
    text(sec, M, y, { size: 10, bold: true });
    y += 6;
    color(LINE, 'draw'); doc.line(M, y, W - M, y);
    y += 14;
    for (const r of bm.rows.filter((x) => x.section === sec)) {
      text(r.label, M, y, { size: 9.5, bold: true });
      text(dirText(r.direction), M, y + 10, { size: 7.5, c: MUTED });
      const h = r.stats && r.stats.hidden;
      if (company) {
        text(fmt(r.own, r.unit), 262, y, { size: 9.5, bold: true, align: 'right' });
        if (h) text(`Hidden for this group (${r.stats.hidden})`, 320, y, { size: 8.5, c: MUTED, align: 'left' });
        else {
          text(fmt(r.stats.median, r.unit), 320, y, { align: 'right' });
          text(`${fmt(r.stats.p25, r.unit, true)} to ${fmt(r.stats.p75, r.unit, true)}`, 440, y, { align: 'right', size: 8.5 });
          bar(r.stats, r.own, 458, 520, y - 3);
          text(r.pctRank === null ? '–' : ordinal(r.pctRank), W - M, y, { align: 'right' });
        }
      } else if (h) text(`Hidden for this group (${r.stats.hidden})`, 300, y, { size: 8.5, c: MUTED, align: 'right' });
      else {
        text(fmt(r.stats.median, r.unit), 300, y, { align: 'right' });
        text(`${fmt(r.stats.p25, r.unit, true)} to ${fmt(r.stats.p75, r.unit, true)}`, 440, y, { align: 'right', size: 8.5 });
        bar(r.stats, null, 458, 530, y - 3);
        text(String(r.stats.n), W - M, y, { align: 'right' });
      }
      y += 28;
    }
    y += 4;
  }
  text('Percentile: the share of companies in the group with a lower figure (Excel PERCENTRANK.INC). For "lower is better" measures, a low percentile is good.', M, Math.min(y + 4, 740), { size: 8, c: MUTED });

  // trends: small multiples, six per page
  doc.addPage();
  text('Trends', M, 60, { size: 18, bold: true });
  text(`${who} against the ${bm.segment.label.toLowerCase()} median, by survey year.`, M, 78, { size: 10, c: MUTED });
  const cw = (W - 2 * M - 24) / 2, ch = 180;
  data.trends.forEach((t, i) => {
    const slot = i % 6;
    if (i > 0 && slot === 0) { doc.addPage(); }
    const x0 = M + (slot % 2) * (cw + 24), y0 = 100 + Math.floor(slot / 2) * (ch + 32);
    text(t.metric.label, x0, y0, { size: 10, bold: true });
    text(dirText(t.metric.direction), x0, y0 + 11, { size: 7.5, c: MUTED });
    const pts = t.points;
    const vals = pts.flatMap((p) => [p.own, p.stats && !p.stats.hidden ? p.stats.p25 : null, p.stats && !p.stats.hidden ? p.stats.p75 : null]).filter((v) => typeof v === 'number');
    if (!vals.length) { text('No published figures for this group.', x0, y0 + 40, { size: 9, c: MUTED }); return; }
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const pad = (hi - lo || Math.abs(hi) || 1) * 0.1; lo -= pad; hi += pad;
    const L = x0 + 40, R = x0 + cw - 10, T = y0 + 22, B = y0 + ch - 18;
    const X = (i2) => L + (pts.length > 1 ? (i2 / (pts.length - 1)) * (R - L) : (R - L) / 2);
    const Y = (v) => B - ((v - lo) / (hi - lo)) * (B - T);
    color(LINE, 'draw'); doc.setLineWidth(0.6);
    for (let k = 0; k <= 3; k++) { const v = lo + ((hi - lo) * k) / 3; doc.line(L, Y(v), R, Y(v)); text(fmt(v, t.metric.unit, true), L - 5, Y(v) + 3, { size: 7, c: MUTED, align: 'right' }); }
    pts.forEach((p, k) => text(String(p.year), X(k), B + 12, { size: 7.5, c: MUTED, align: 'center' }));
    const band = pts.map((p, k) => (p.stats && !p.stats.hidden ? [X(k), Y(p.stats.p25), Y(p.stats.p75)] : null));
    for (let k = 0; k < band.length - 1; k++) if (band[k] && band[k + 1]) {
      doc.setFillColor(205, 216, 236);
      doc.triangle(band[k][0], band[k][2], band[k + 1][0], band[k + 1][2], band[k + 1][0], band[k + 1][1], 'F');
      doc.triangle(band[k][0], band[k][2], band[k + 1][0], band[k + 1][1], band[k][0], band[k][1], 'F');
    }
    const poly = (get, c, dash) => {
      color(c, 'draw'); doc.setLineWidth(1.6);
      if (dash) doc.setLineDashPattern([4, 3], 0);
      for (let k = 0; k < pts.length - 1; k++) { const a = get(pts[k]), b = get(pts[k + 1]); if (typeof a === 'number' && typeof b === 'number') doc.line(X(k), Y(a), X(k + 1), Y(b)); }
      doc.setLineDashPattern([], 0);
      pts.forEach((p, k) => { const v = get(p); if (typeof v === 'number') { color(c, 'fill'); doc.circle(X(k), Y(v), 2.6, 'F'); } });
    };
    poly((p) => (p.stats && !p.stats.hidden ? p.stats.median : null), PEER, true);
    if (company) poly((p) => p.own, YOU);
  });

  // definitions and rules
  doc.addPage();
  text('How these figures are made', M, 60, { size: 18, bold: true });
  y = 86;
  const para = (t, size = 9.5, c = INK) => { doc.setFont('Barlow', 'normal'); doc.setFontSize(size); color(c); const lines = doc.splitTextToSize(t, W - 2 * M); doc.text(lines, M, y); y += lines.length * size * 1.35 + 6; };
  para(`Figures come only from surveys submitted and accepted for ${bm.year}. The median is the middle company; the middle half runs from the 25th to the 75th percentile. Percentiles use the same method as Excel's PERCENTILE.INC, so they match the association's workbooks.`);
  para(`Confidentiality: no figure is shown for a group of fewer than ${bm.rules.minN} companies. The 10th and 90th percentiles need at least ${bm.rules.outerMinN}. When one group in a split (such as size bands) is hidden, enough others are hidden that it cannot be worked out from the total. Lowest and highest values are never shown, because each belongs to a single company.`);
  y += 6;
  text('Definitions', M, y, { size: 12, bold: true });
  y += 18;
  for (const r of bm.rows) {
    text(r.label, M, y, { size: 9.5, bold: true });
    text(`${r.description || 'As reported in the survey.'} (${dirText(r.direction)})`, M + 200, y, { size: 9, c: MUTED });
    y += 16;
  }
  if (data.answers) {
    y += 10;
    text(`Your ${bm.year} answers`, M, y, { size: 12, bold: true });
    y += 16;
    for (const a of data.answers) {
      if (y > 740) { doc.addPage(); y = 60; }
      text(a.label, M, y, { size: 8.5 });
      text(a.value === null ? '–' : a.type === 'currency' ? fmt(a.value, 'currency') : a.type === 'percent' ? a.value + '%' : typeof a.value === 'number' ? a.value.toLocaleString('en-US') : String(a.value).slice(0, 60), W - M, y, { size: 8.5, align: 'right' });
      y += 13;
    }
  }
  footer();
  return download(doc.output('blob'), `benchmark-report-${bm.year}-${slug(who)}-${slug(bm.segment.label)}.pdf`);
}

const XL_FMT = { currency: '"$"#,##0', percent: '0.0"%"', days: '0.0" days"', count: '#,##0', ratio: '#,##0', number: '#,##0.0' };
const xlFmt = (unit, v) => (unit === 'currency' && typeof v === 'number' && Math.abs(v) < 100 ? '"$"#,##0.00' : XL_FMT[unit] || 'General');

function styleHeader(row) {
  row.font = { bold: true, color: { argb: 'FF566070' } };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF1F5' } };
  row.border = { bottom: { style: 'thin', color: { argb: 'FFDCE1E8' } } };
}

export async function excelReport(data) {
  await load('./vendor/exceljs.min.js');
  const wb = new window.ExcelJS.Workbook();
  wb.creator = 'Benchmark Portal';
  const bm = data.benchmarks;
  const company = data.user.company;
  const who = company ? company.name : 'Association staff';
  const s = wb.addWorksheet('Summary', { views: [{ state: 'frozen', ySplit: 4 }] });
  s.getCell('A1').value = `${bm.year} Deduction Benchmarking: ${who} compared with ${bm.segment.label}`;
  s.getCell('A1').font = { bold: true, size: 14 };
  s.getCell('A2').value = `Group figures only. Groups under ${bm.rules.minN} companies are hidden. Percentiles follow Excel PERCENTILE.INC.`;
  s.getCell('A2').font = { italic: true, color: { argb: 'FF566070' } };
  const head = ['Section', 'Measure', 'Better when', ...(company ? ['You', `You ${bm.year - 1}`] : []), 'Median', '25th percentile', '75th percentile', '10th percentile', '90th percentile', ...(company ? ['Your percentile', 'You minus median'] : []), 'Companies', 'Note'];
  s.addRow([]);
  styleHeader(s.addRow(head));
  for (const r of bm.rows) {
    const h = r.stats && r.stats.hidden;
    const st = h ? {} : r.stats;
    const row = s.addRow([r.section, r.label, r.direction === 'neutral' ? '' : r.direction, ...(company ? [r.own, r.ownPrev] : []), st.median ?? null, st.p25 ?? null, st.p75 ?? null, st.p10 ?? null, st.p90 ?? null, ...(company ? [r.pctRank, null] : []), r.stats ? r.stats.n : null, h ? `Hidden: ${r.stats.hidden}` : '']);
    const first = company ? 4 : 4;
    for (let c = first; c <= (company ? 10 : 8); c++) row.getCell(c).numFmt = xlFmt(r.unit, row.getCell(c).value);
    if (company) {
      row.getCell(11).numFmt = '0.0%';
      if (!h && typeof r.own === 'number') { row.getCell(12).value = { formula: `D${row.number}-F${row.number}`, result: r.own - st.median }; row.getCell(12).numFmt = xlFmt(r.unit, 1000); }
    }
  }
  s.columns.forEach((c, i) => (c.width = [24, 40, 12][i] || 15));
  s.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: head.length } };

  const t = wb.addWorksheet('Trends', { views: [{ state: 'frozen', ySplit: 1 }] });
  styleHeader(t.addRow(['Measure', 'Year', ...(company ? ['You'] : []), 'Median', '25th percentile', '75th percentile', 'Companies', 'Note']));
  for (const tr of data.trends) for (const p of tr.points) {
    const ok = p.stats && !p.stats.hidden;
    const row = t.addRow([tr.metric.label, p.year, ...(company ? [p.own] : []), ok ? p.stats.median : null, ok ? p.stats.p25 : null, ok ? p.stats.p75 : null, p.stats ? p.stats.n : null, p.stats && p.stats.hidden ? 'Hidden for this group' : '']);
    for (let c = 3; c <= (company ? 6 : 5); c++) row.getCell(c).numFmt = xlFmt(tr.metric.unit, row.getCell(c).value);
  }
  t.columns.forEach((c, i) => (c.width = i === 0 ? 40 : 15));

  if (data.answers) {
    const a = wb.addWorksheet('Your answers');
    styleHeader(a.addRow(['Section', 'Question', 'Your answer']));
    for (const x of data.answers) { const row = a.addRow([x.section, x.label, x.value]); if (typeof x.value === 'number') row.getCell(3).numFmt = x.type === 'currency' ? '"$"#,##0' : x.type === 'percent' ? '0.0"%"' : '#,##0.##'; }
    a.columns = [{ width: 22 }, { width: 64 }, { width: 22 }];
  }
  const about = wb.addWorksheet('About');
  ['How these figures are made', `Figures come only from surveys submitted for ${bm.year}.`, `No figure is shown for a group of fewer than ${bm.rules.minN} companies; 10th and 90th percentiles need ${bm.rules.outerMinN}.`, 'Lowest and highest values are never shown, because each belongs to a single company.', 'Percentiles use the PERCENTILE.INC method; your percentile uses PERCENTRANK.INC.'].forEach((x, i) => { const r = about.addRow([x]); if (!i) r.font = { bold: true, size: 13 }; });
  about.getColumn(1).width = 110;
  const buf = await wb.xlsx.writeBuffer();
  return download(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `benchmark-data-${bm.year}-${slug(who)}-${slug(bm.segment.label)}.xlsx`);
}

// Staff export: every submitted answer, derived measures as live Excel formulas, and
// a Benchmarks sheet whose statistics are formulas over those rows, so the
// association can check every figure in Excel.
export async function excelAdminExport(data) {
  await load('./vendor/exceljs.min.js');
  const wb = new window.ExcelJS.Workbook();
  wb.creator = 'Benchmark Portal';
  const inputs = data.questions.filter((q) => q.active && q.type !== 'text').map((q) => data.metrics.find((m) => m.key === q.metric_key));
  const derived = data.metrics.filter((m) => m.formula);
  const cols = [...inputs, ...derived];
  const letter = (i) => { let s = ''; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  const colOf = Object.fromEntries(cols.map((m, i) => [m.key, letter(i + 1)]));
  const toExcel = (formula, row) => formula.replace(/[a-z_][a-z0-9_]*/gi, (id) => (colOf[id] ? `${colOf[id]}${row}` : id.toUpperCase()));
  const sub = wb.addWorksheet('Submitted', { views: [{ state: 'frozen', ySplit: 1, xSplit: 1 }] });
  styleHeader(sub.addRow(['Company', ...cols.map((m) => m.label)]));
  const rows = data.rows.filter((r) => r.status === 'submitted');
  rows.forEach((r, i) => {
    const n = i + 2;
    const row = sub.addRow([r.company, ...inputs.map((m) => r.values[m.key] ?? null), ...derived.map((m) => ({ formula: `IFERROR(${toExcel(m.formula, n)},"")`, result: r.values[m.key] ?? '' }))]);
    cols.forEach((m, k) => (row.getCell(k + 2).numFmt = xlFmt(m.unit, r.values[m.key])));
  });
  sub.getColumn(1).width = 28;
  cols.forEach((m, k) => (sub.getColumn(k + 2).width = 16));
  const last = rows.length + 1;
  const b = wb.addWorksheet('Benchmarks', { views: [{ state: 'frozen', ySplit: 1 }] });
  styleHeader(b.addRow(['Measure', 'Metric key', 'Companies', 'Mean', 'Median', '25th percentile', '75th percentile', '10th percentile', '90th percentile']));
  const fns = [['COUNT', null], ['AVERAGE', null], ['MEDIAN', null], ['_xlfn.PERCENTILE.INC', 0.25], ['_xlfn.PERCENTILE.INC', 0.75], ['_xlfn.PERCENTILE.INC', 0.1], ['_xlfn.PERCENTILE.INC', 0.9]];
  const { summarize } = await import('../core/stats.js');
  for (const m of data.metrics.filter((x) => x.benchmark && colOf[x.key])) {
    const range = `Submitted!${colOf[m.key]}2:${colOf[m.key]}${last}`;
    const st = summarize(rows.map((r) => r.values[m.key]));
    const res = [st.n, st.mean, st.median, st.p25, st.p75, st.p10, st.p90];
    const row = b.addRow([m.label, m.key, ...fns.map(([f, k], i) => ({ formula: k === null ? `${f}(${range})` : `${f}(${range},${k})`, result: res[i] }))]);
    for (let c = 4; c <= 9; c++) row.getCell(c).numFmt = xlFmt(m.unit, res[c - 3]);
  }
  b.getColumn(1).width = 40;
  b.getColumn(2).width = 24;
  for (let c = 3; c <= 9; c++) b.getColumn(c).width = 15;
  const ip = wb.addWorksheet('In progress');
  styleHeader(ip.addRow(['Company', 'Status', ...inputs.map((m) => m.label)]));
  data.rows.filter((r) => r.status !== 'submitted').forEach((r) => ip.addRow([r.company, r.status.replace('_', ' '), ...inputs.map((m) => r.values[m.key] ?? null)]));
  ip.getColumn(1).width = 28;
  const about = wb.addWorksheet('About');
  [`${data.survey.title}: staff export`, 'Contains company-level confidential answers. For association staff only; do not forward.', 'Derived measures and every statistic on the Benchmarks sheet are live Excel formulas over the Submitted sheet.', 'Benchmarks here are for all submitted companies, before the confidentiality rules that apply to member-facing figures.'].forEach((x, i) => { const r = about.addRow([x]); if (!i) r.font = { bold: true, size: 13 }; });
  about.getColumn(1).width = 110;
  const buf = await wb.xlsx.writeBuffer();
  return download(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `staff-export-${data.survey.year}.xlsx`);
}
