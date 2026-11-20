// Benchmark statistics, written to match Excel's functions so figures agree with
// the association's existing workbooks:
//   AVERAGE, MEDIAN, PERCENTILE.INC, PERCENTRANK.INC (3 digits, truncated, as Excel does)

const num = (a) => a.filter((v) => typeof v === 'number' && Number.isFinite(v));

export function mean(values) {
  const a = num(values);
  if (!a.length) return null;
  let s = 0;
  for (const v of a) s += v;
  return s / a.length;
}

// PERCENTILE.INC: linear interpolation between closest ranks, k in [0, 1].
export function percentileInc(values, k) {
  const a = num(values).sort((x, y) => x - y);
  if (!a.length || k < 0 || k > 1) return null;
  const h = (a.length - 1) * k;
  const lo = Math.floor(h);
  const hi = Math.min(lo + 1, a.length - 1);
  return a[lo] + (h - lo) * (a[hi] - a[lo]);
}

export const median = (values) => percentileInc(values, 0.5);

// PERCENTRANK.INC(array, x, significance=3). Excel truncates (0.5556 -> 0.555) and
// interpolates between neighbouring values when x is not in the array.
export function percentRankInc(values, x, significance = 3) {
  const a = num(values).sort((p, q) => p - q);
  const n = a.length;
  if (!n || typeof x !== 'number' || x < a[0] || x > a[n - 1]) return null;
  if (n === 1) return 1;
  const rankOf = (v) => a.filter((u) => u < v).length / (n - 1);
  let r;
  if (a.includes(x)) r = rankOf(x);
  else {
    let i = 0;
    while (a[i + 1] < x) i++;
    const lo = a[i];
    const hi = a[i + 1];
    r = rankOf(lo) + ((x - lo) / (hi - lo)) * (rankOf(hi) - rankOf(lo));
  }
  const f = 10 ** significance;
  return Math.floor(r * f + 1e-9) / f;
}

export function yoy(now, before) {
  if (typeof now !== 'number' || typeof before !== 'number' || before === 0) return null;
  return now / before - 1;
}

export function summarize(values) {
  const a = num(values);
  return {
    n: a.length,
    mean: mean(a),
    median: median(a),
    p10: percentileInc(a, 0.1),
    p25: percentileInc(a, 0.25),
    p75: percentileInc(a, 0.75),
    p90: percentileInc(a, 0.9),
  };
}
