// SVG charts. Colours: peers blue, your company burnt orange (validated pair).
import { fmt, esc } from './format.js';

const PEER = '#2f5da8';
const YOU = '#c2410c';
const INK = '#1a2230';
const MUTED = '#566070';
const LINE = '#dce1e8';

const scale = (d0, d1, r0, r1) => (v) => r0 + ((v - d0) / (d1 - d0 || 1)) * (r1 - r0);

function domain(vals) {
  const a = vals.filter((v) => typeof v === 'number' && Number.isFinite(v));
  let lo = Math.min(...a), hi = Math.max(...a);
  if (lo === hi) { lo -= Math.abs(lo) * 0.1 || 1; hi += Math.abs(hi) * 0.1 || 1; }
  const pad = (hi - lo) * 0.08;
  return [lo - pad, hi + pad];
}

// One metric: middle half of peers (P25-P75), outer range (P10-P90) when shown,
// median tick, and your company as a dot.
export function rangeBar(stats, own, unit, label) {
  const W = 300, H = 40;
  const vals = [stats.p10 ?? stats.p25, stats.p90 ?? stats.p75, stats.median, own];
  const [d0, d1] = domain(vals);
  const x = scale(d0, d1, 8, W - 8);
  const parts = [`<line x1="8" x2="${W - 8}" y1="20" y2="20" stroke="${LINE}" stroke-width="2"/>`];
  if (stats.p10 !== null && stats.p10 !== undefined) parts.push(`<rect x="${x(stats.p10)}" y="12" width="${Math.max(2, x(stats.p90) - x(stats.p10))}" height="16" rx="3" fill="${PEER}" fill-opacity="0.13"/>`);
  parts.push(`<rect x="${x(stats.p25)}" y="12" width="${Math.max(2, x(stats.p75) - x(stats.p25))}" height="16" rx="3" fill="${PEER}" fill-opacity="0.32"/>`);
  parts.push(`<rect x="${x(stats.median) - 1.5}" y="8" width="3" height="24" rx="1" fill="${PEER}"/>`);
  if (typeof own === 'number') parts.push(`<circle cx="${x(own)}" cy="20" r="6.5" fill="${YOU}" stroke="#fff" stroke-width="2"/>`);
  const aria = `${label}: peer median ${fmt(stats.median, unit)}, middle half ${fmt(stats.p25, unit)} to ${fmt(stats.p75, unit)}${typeof own === 'number' ? `, your company ${fmt(own, unit)}` : ''}`;
  const tip = [
    stats.p10 != null ? `10th percentile: ${fmt(stats.p10, unit)}` : null,
    `25th percentile: ${fmt(stats.p25, unit)}`,
    `<b>Median: ${fmt(stats.median, unit)}</b>`,
    `75th percentile: ${fmt(stats.p75, unit)}`,
    stats.p90 != null ? `90th percentile: ${fmt(stats.p90, unit)}` : null,
    typeof own === 'number' ? `<b style="color:#ffb38a">You: ${fmt(own, unit)}</b>` : null,
    `${stats.n} companies`,
  ].filter(Boolean).join('<br>');
  return `<div class="chartbox" data-tip="${esc(tip)}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${parts.join('')}</svg></div>`;
}

// Trend over survey years: band P25-P75, median line, your company line.
export function trendChart(points, unit, youLabel = 'You') {
  const W = 680, H = 270, L = 64, R = 92, T = 18, B = 34;
  const vals = points.flatMap((p) => [p.own, p.stats && !p.stats.hidden ? p.stats.p25 : null, p.stats && !p.stats.hidden ? p.stats.p75 : null, p.stats && !p.stats.hidden ? p.stats.median : null]);
  if (!vals.some((v) => typeof v === 'number')) return '<p class="muted">No published figures for this group yet.</p>';
  const [d0, d1] = domain(vals);
  const x = scale(0, Math.max(1, points.length - 1), L, W - R);
  const y = scale(d0, d1, H - B, T);
  const out = [];
  for (let i = 0; i <= 4; i++) {
    const v = d0 + ((d1 - d0) * i) / 4;
    out.push(`<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${LINE}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" font-size="12" fill="${MUTED}">${esc(fmt(v, unit, true))}</text>`);
  }
  points.forEach((p, i) => out.push(`<text x="${x(i)}" y="${H - 10}" text-anchor="middle" font-size="12.5" fill="${MUTED}">${p.year}</text>`));
  const shown = points.map((p, i) => ({ i, s: p.stats && !p.stats.hidden ? p.stats : null }));
  // band, drawn per run of years that are shown
  let run = [];
  const flush = () => {
    if (run.length > 1) out.push(`<path d="M${run.map((r) => `${x(r.i)},${y(r.s.p75)}`).join('L')}L${[...run].reverse().map((r) => `${x(r.i)},${y(r.s.p25)}`).join('L')}Z" fill="${PEER}" fill-opacity="0.18"/>`);
    run = [];
  };
  shown.forEach((r) => (r.s ? run.push(r) : flush()));
  flush();
  const line = (getter, color, dash) => {
    const segs = [];
    let cur = [];
    points.forEach((p, i) => { const v = getter(p); if (typeof v === 'number') cur.push(`${x(i)},${y(v)}`); else { if (cur.length) segs.push(cur); cur = []; } });
    if (cur.length) segs.push(cur);
    return segs.map((s) => (s.length > 1 ? `<polyline points="${s.join(' ')}" fill="none" stroke="${color}" stroke-width="2.5" ${dash ? 'stroke-dasharray="6 4"' : ''} stroke-linejoin="round"/>` : '')).join('');
  };
  out.push(line((p) => (p.stats && !p.stats.hidden ? p.stats.median : null), PEER, true));
  out.push(line((p) => p.own, YOU));
  points.forEach((p, i) => {
    if (p.stats && !p.stats.hidden) out.push(`<circle cx="${x(i)}" cy="${y(p.stats.median)}" r="4" fill="${PEER}"/>`);
    if (typeof p.own === 'number') out.push(`<circle cx="${x(i)}" cy="${y(p.own)}" r="5.5" fill="${YOU}" stroke="#fff" stroke-width="2"/>`);
    if (p.stats && p.stats.hidden) out.push(`<text x="${x(i)}" y="${T + 12}" text-anchor="middle" font-size="11" fill="${MUTED}">hidden</text>`);
  });
  const last = [...points].reverse();
  const lastOwn = last.find((p) => typeof p.own === 'number');
  const lastMed = last.find((p) => p.stats && !p.stats.hidden);
  const labels = [];
  if (lastOwn) labels.push({ y: y(lastOwn.own), t: youLabel, c: YOU, i: points.indexOf(lastOwn) });
  if (lastMed) labels.push({ y: y(lastMed.stats.median), t: 'Peer median', c: PEER, i: points.indexOf(lastMed) });
  if (labels.length === 2 && Math.abs(labels[0].y - labels[1].y) < 16) { const up = labels[0].y < labels[1].y ? 0 : 1; labels[up].y -= 9; labels[1 - up].y += 9; }
  labels.forEach((l) => out.push(`<text x="${x(l.i) + 10}" y="${l.y + 4}" font-size="13" font-weight="600" fill="${l.c === YOU ? '#9a3412' : '#244a86'}">${esc(l.t)}</text>`));
  // hover targets: one column per year
  const colW = points.length > 1 ? (W - L - R) / (points.length - 1) : 80;
  points.forEach((p, i) => {
    const tip = [`<b>${p.year}</b>`, typeof p.own === 'number' ? `You: ${fmt(p.own, unit)}` : 'You: not submitted', p.stats && !p.stats.hidden ? `Median: ${fmt(p.stats.median, unit)}` : 'Peers: hidden (small group)', p.stats && !p.stats.hidden ? `Middle half: ${fmt(p.stats.p25, unit)} to ${fmt(p.stats.p75, unit)}` : '', p.stats ? `${p.stats.n} companies` : ''].filter(Boolean).join('<br>');
    out.push(`<rect class="hit" data-x="${x(i)}" x="${x(i) - colW / 2}" y="${T}" width="${colW}" height="${H - T - B}" fill="transparent" data-tip="${esc(tip)}"/>`);
  });
  out.push(`<line class="cross" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="${INK}" stroke-opacity="0.35" visibility="hidden"/>`);
  return `<div class="chartbox trend"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Trend by year">${out.join('')}</svg></div>`;
}

// Admin view of one metric: every submitted value as a dot (no names), quartiles marked.
export function stripPlot(values, stats, unit) {
  const W = 680, H = 92, L = 16, R = 16;
  if (!values.length) return '<p class="muted">No submitted values.</p>';
  const [d0, d1] = domain(values);
  const x = scale(d0, d1, L, W - R);
  const out = [`<line x1="${L}" x2="${W - R}" y1="46" y2="46" stroke="${LINE}"/>`];
  out.push(`<rect x="${x(stats.p25)}" y="30" width="${Math.max(2, x(stats.p75) - x(stats.p25))}" height="32" fill="${PEER}" fill-opacity="0.16"/>`);
  out.push(`<rect x="${x(stats.median) - 1.5}" y="24" width="3" height="44" fill="${PEER}"/>`);
  values.forEach((v, i) => out.push(`<circle cx="${x(v)}" cy="${46 + ((i % 5) - 2) * 5}" r="4" fill="${INK}" fill-opacity="0.55"/>`));
  out.push(`<text x="${L}" y="86" font-size="12" fill="${MUTED}">${esc(fmt(values[0], unit, true))}</text><text x="${W - R}" y="86" text-anchor="end" font-size="12" fill="${MUTED}">${esc(fmt(values[values.length - 1], unit, true))}</text><text x="${x(stats.median)}" y="16" text-anchor="middle" font-size="12" fill="#244a86">median ${esc(fmt(stats.median, unit, true))}</text>`);
  return `<div class="chartbox"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${values.length} submitted values">${out.join('')}</svg></div>`;
}

// One tooltip for every chart on the page.
export function wireTips(root) {
  let tip = null;
  const show = (el, html, cx, cy) => {
    const box = el.closest('.chartbox');
    if (!tip || tip.parentNode !== box) { if (tip) tip.remove(); tip = document.createElement('div'); tip.className = 'tip'; box.appendChild(tip); }
    tip.innerHTML = html;
    tip.style.left = cx + 'px';
    tip.style.top = cy + 'px';
  };
  const hide = () => { if (tip) { tip.remove(); tip = null; } root.querySelectorAll('.cross').forEach((c) => c.setAttribute('visibility', 'hidden')); };
  root.addEventListener('pointermove', (e) => {
    const hit = e.target.closest('.hit');
    const box = e.target.closest('.chartbox');
    if (!box) return hide();
    const r = box.getBoundingClientRect();
    if (hit) {
      const svg = hit.ownerSVGElement;
      const k = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
      const cx = Number(hit.dataset.x) * k;
      const cross = svg.querySelector('.cross');
      cross.setAttribute('x1', hit.dataset.x); cross.setAttribute('x2', hit.dataset.x); cross.setAttribute('visibility', 'visible');
      return show(hit, hit.dataset.tip, cx, e.clientY - r.top);
    }
    if (box.dataset.tip) return show(box, box.dataset.tip, e.clientX - r.left, 0);
    hide();
  });
  root.addEventListener('pointerleave', hide, true);
  root.addEventListener('focusin', (e) => {
    const box = e.target.closest && e.target.closest('tr') && e.target.closest('tr').querySelector('.chartbox[data-tip]');
    if (box) show(box, box.dataset.tip, box.getBoundingClientRect().width / 2, 0);
  });
  root.addEventListener('focusout', hide);
}
