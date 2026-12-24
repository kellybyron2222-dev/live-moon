export function travelDeltaMax(stationDeltas: number[], full180: boolean): number {
  if (full180) return 180;
  const maxStation = stationDeltas.length ? Math.max(...stationDeltas) : 0;
  return Math.min(180, Math.max(40, maxStation + 15));
}

export function staggerLabelOffsets(
  xs: number[],
  minGap = 28,
): number[] {
  const order = xs.map((x, i) => ({ x, i })).sort((a, b) => a.x - b.x);
  const offsets = xs.map(() => 0);
  let lastX = -Infinity;
  let tier = 0;
  for (const item of order) {
    if (item.x - lastX < minGap) tier = (tier + 1) % 3;
    else tier = 0;
    offsets[item.i] = tier;
    lastX = item.x;
  }
  return offsets;
}
