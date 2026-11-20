// Number formatting by metric unit. Compact for charts, full for tables and exports.
const nf = (d) => new Intl.NumberFormat('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

export function fmt(v, unit, compact = false) {
  if (v === null || v === undefined || v === '') return '–';
  if (typeof v !== 'number') return String(v);
  switch (unit) {
    case 'currency': {
      const a = Math.abs(v);
      if (compact && a >= 1e9) return '$' + nf(2).format(v / 1e9) + 'B';
      if (compact && a >= 1e6) return '$' + nf(1).format(v / 1e6) + 'M';
      if (compact && a >= 1e4) return '$' + nf(0).format(v / 1e3) + 'K';
      return '$' + nf(a < 100 ? 2 : 0).format(v);
    }
    case 'percent': return nf(1).format(v) + '%';
    case 'days': return nf(1).format(v) + (compact ? 'd' : ' days');
    case 'count': return nf(0).format(v);
    case 'ratio': return nf(0).format(v);
    default: return nf(Number.isInteger(v) ? 0 : 1).format(v);
  }
}

export function pct(v) {
  return v === null || v === undefined ? '–' : Math.round(v * 100) + 'th';
}

export function ordinal(p) {
  if (p === null || p === undefined) return '–';
  const n = Math.round(p * 100);
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th';
  return n + s;
}

export function change(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  const p = v * 100;
  return (p > 0 ? '+' : p < 0 ? '−' : '') + nf(1).format(Math.abs(p)) + '%';
}

// Is a change good or bad for this metric? Used for the colour of year-on-year text.
export function tone(v, direction) {
  if (v === null || v === undefined || direction === 'neutral' || Math.abs(v) < 0.005) return '';
  return (v < 0) === (direction === 'lower') ? 'good' : 'bad';
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const when = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '–');
export const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '–');
