// Survey answers: field checks, cross-field rules, derived metrics, progress.
import { parse, evaluate, refs } from './formula.js';

export const FIELD_TYPES = ['number', 'currency', 'percent', 'dropdown', 'text'];

// Turns what a participant typed into a stored value, or explains what is wrong.
// Empty is allowed while a survey is in progress; "required" is checked at submit.
export function validateField(q, raw) {
  if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) return { value: null };
  if (q.type === 'text') {
    const s = String(raw).trim();
    return s.length > 2000 ? { error: 'Please keep this under 2,000 characters.' } : { value: s };
  }
  if (q.type === 'dropdown') {
    const opts = Array.isArray(q.options) ? q.options : JSON.parse(q.options || '[]');
    return opts.includes(raw) ? { value: raw } : { error: 'Choose one of the listed options.' };
  }
  const n = typeof raw === 'number' ? raw : Number(String(raw).replace(/[$,%\s]/g, ''));
  if (!Number.isFinite(n)) return { error: 'Enter a number.' };
  if (q.min !== null && q.min !== undefined && n < q.min) return { error: `Must be at least ${fmtLimit(q, q.min)}.` };
  if (q.max !== null && q.max !== undefined && n > q.max) return { error: `Must be no more than ${fmtLimit(q, q.max)}.` };
  const d = Number(q.decimals || 0);
  if (Math.abs(n * 10 ** d - Math.round(n * 10 ** d)) > 1e-6) return { error: d ? `Use at most ${d} decimal place${d > 1 ? 's' : ''}.` : 'Enter a whole number.' };
  return { value: n };
}

function fmtLimit(q, v) {
  if (q.type === 'currency') return '$' + Number(v).toLocaleString('en-US');
  if (q.type === 'percent') return v + '%';
  return Number(v).toLocaleString('en-US');
}

export function compileRules(rules) {
  return rules.map((r) => {
    try {
      return { ...r, tree: parse(r.expr) };
    } catch (e) {
      return { ...r, tree: null, parseError: e.message };
    }
  });
}

// Adds derived metrics (formulas on stable metric keys) to a set of answers.
export function derive(metrics, values) {
  const out = { ...values };
  for (const m of metrics) {
    if (!m.formula) continue;
    try {
      const v = evaluate(parse(m.formula), out);
      out[m.key] = typeof v === 'number' && Number.isFinite(v) ? v : null;
    } catch {
      out[m.key] = null;
    }
  }
  return out;
}

export function checkRules(compiled, values) {
  const errors = [];
  const warnings = [];
  for (const r of compiled) {
    if (!r.tree) continue;
    const ok = evaluate(r.tree, values);
    if (ok === false) (r.severity === 'error' ? errors : warnings).push({ id: r.id, message: r.message, fields: [...refs(r.tree)] });
  }
  return { errors, warnings };
}

// Flags big year-over-year swings so participants confirm them before submitting.
export function yoyWarnings(questions, values, lastYear, threshold = 0.5) {
  const out = {};
  for (const q of questions) {
    if (!['number', 'currency', 'percent'].includes(q.type)) continue;
    const now = values[q.metric_key];
    const before = lastYear[q.metric_key];
    if (typeof now !== 'number' || typeof before !== 'number' || before === 0) continue;
    const change = now / before - 1;
    if (Math.abs(change) > threshold) out[q.metric_key] = `${change > 0 ? 'Up' : 'Down'} ${Math.round(Math.abs(change) * 100)}% on last year. Please check it is right.`;
  }
  return out;
}

export function progress(questions, values) {
  const req = questions.filter((q) => q.active && q.required);
  if (!req.length) return 1;
  return req.filter((q) => values[q.metric_key] !== null && values[q.metric_key] !== undefined).length / req.length;
}

export function missingRequired(questions, values) {
  return questions.filter((q) => q.active && q.required && (values[q.metric_key] === null || values[q.metric_key] === undefined));
}
