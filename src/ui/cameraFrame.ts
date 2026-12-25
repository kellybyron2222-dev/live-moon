/** Distance that fits the full Moon disk (radius 1) in the current viewport. */
export function fullMoonCameraDistance(
  aspect: number,
  fovDeg = 42,
  padding = 1.22,
  minDistance = 2.55,
): number {
  const half = Math.tan((fovDeg * Math.PI) / 360);
  const safeAspect = Math.max(0.2, aspect);
  const vertical = padding / half;
  const horizontal = padding / (half * safeAspect);
  return Math.max(minDistance, vertical, horizontal);
}

export function orbitMinDistance(mobile: boolean, closeFly = false): number {
  if (mobile) return closeFly ? 1.32 : 1.42;
  return closeFly ? 0.18 : 1.12;
}

/** Event fly-to distance. Mobile stays far enough to keep the lunar horizon readable. */
export function eventFlyDistance(mobile: boolean, deep = false): number {
  if (mobile) return deep ? 3.55 : 3.35;
  return deep ? 2.4 : 2.05;
}
