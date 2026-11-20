// Confidentiality rules applied before any benchmark leaves the server.
//
// 1. Minimum group size: no statistic from fewer than minN companies (default 5).
// 2. Outer percentiles (P10/P90) need a larger group (default 10).
// 3. Complementary suppression: segments that split the same population (e.g. sales
//    bands) are checked together. If one cell is hidden, its figure could be worked
//    back from the "all participants" total and the other cells, so more cells are
//    hidden until the hidden cells together hold at least minN companies.

export const DEFAULT_RULES = { minN: 5, outerMinN: 10, complementary: true };

// cells: [{ segment, partition, members: [companyIds], stats }]
// Returns a map segment -> reason ('' when publishable).
export function suppress(cells, rules = DEFAULT_RULES) {
  const reason = new Map();
  for (const c of cells) reason.set(c.segment, c.members.length < rules.minN ? `fewer than ${rules.minN} companies` : '');
  if (!rules.complementary) return reason;
  const byPartition = new Map();
  for (const c of cells) {
    if (!c.partition) continue;
    if (!byPartition.has(c.partition)) byPartition.set(c.partition, []);
    byPartition.get(c.partition).push(c);
  }
  for (const group of byPartition.values()) {
    const hidden = () => group.filter((c) => reason.get(c.segment));
    const size = () => hidden().reduce((s, c) => s + c.members.length, 0);
    while (hidden().length && (hidden().length < 2 || size() < rules.minN)) {
      const next = group.filter((c) => !reason.get(c.segment)).sort((a, b) => a.members.length - b.members.length)[0];
      if (!next) break;
      reason.set(next.segment, 'hidden so a smaller group cannot be worked out');
    }
  }
  return reason;
}

// What a participant may see for one cell: aggregates only, outer percentiles only
// for larger groups, never min or max (those are individual companies' figures).
export function publishable(stats, rules = DEFAULT_RULES) {
  const out = { n: stats.n, mean: stats.mean, median: stats.median, p25: stats.p25, p75: stats.p75 };
  if (stats.n >= rules.outerMinN) { out.p10 = stats.p10; out.p90 = stats.p90; }
  return out;
}
