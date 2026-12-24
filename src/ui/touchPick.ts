/** Tap-vs-drag and screen-space picking helpers for mobile touch. */

export const TAP_MAX_TRAVEL_PX = 10;
export const TAP_MAX_DURATION_MS = 350;
export const MOBILE_PICK_RADIUS_PX = 26;
export const MOBILE_LAYOUT_QUERY = "(max-width: 767px)";
export const COARSE_POINTER_QUERY = "(pointer: coarse)";

export function isTapGesture(dx: number, dy: number, dtMs: number): boolean {
  return Math.hypot(dx, dy) < TAP_MAX_TRAVEL_PX && dtMs >= 0 && dtMs < TAP_MAX_DURATION_MS;
}

export function isMobileLayout(matchMedia: (query: string) => { matches: boolean } = window.matchMedia.bind(window)): boolean {
  return matchMedia(MOBILE_LAYOUT_QUERY).matches;
}

export function isTouchUi(matchMedia: (query: string) => { matches: boolean } = window.matchMedia.bind(window)): boolean {
  return matchMedia(MOBILE_LAYOUT_QUERY).matches || matchMedia(COARSE_POINTER_QUERY).matches;
}

export function rendererPixelRatio(
  devicePixelRatio: number,
  touchUi: boolean,
): number {
  const dpr = devicePixelRatio || 1;
  return Math.min(dpr, touchUi ? 1.75 : 2);
}

export interface ScreenPoint {
  x: number;
  y: number;
  visible: boolean;
}

export function nearestWithinRadius<T extends ScreenPoint>(
  points: T[],
  x: number,
  y: number,
  radiusPx: number,
): T | null {
  let best: T | null = null;
  let bestDist = radiusPx;
  for (const point of points) {
    if (!point.visible) continue;
    const dist = Math.hypot(point.x - x, point.y - y);
    if (dist <= bestDist) {
      best = point;
      bestDist = dist;
    }
  }
  return best;
}
