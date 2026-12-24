import type { CraftEphem, CraftSample } from "../types";

function sampleAt(craft: CraftEphem, unix: number): CraftSample | null {
  if (unix < craft.tStart || unix > craft.tEnd || craft.samples.length < 2) return null;
  const f = (unix - craft.tStart) / craft.stepS;
  const i = Math.min(craft.samples.length - 2, Math.max(0, Math.floor(f)));
  const u = Math.min(1, Math.max(0, f - i));
  const a = craft.samples[i];
  const b = craft.samples[i + 1];
  return {
    x: a.x + (b.x - a.x) * u,
    y: a.y + (b.y - a.y) * u,
    z: a.z + (b.z - a.z) * u,
  };
}

/** Instantaneous Moon-fixed speed from neighboring Horizons samples, km/s. */
export function craftSpeedKmS(craft: CraftEphem, unix: number): number | null {
  const dt = Math.max(1, craft.stepS);
  const before = sampleAt(craft, unix - dt);
  const after = sampleAt(craft, unix + dt);
  if (before && after) {
    const dist = Math.hypot(after.x - before.x, after.y - before.y, after.z - before.z);
    return dist / (2 * dt);
  }
  const now = sampleAt(craft, unix);
  const next = sampleAt(craft, unix + dt);
  if (now && next) {
    return Math.hypot(next.x - now.x, next.y - now.y, next.z - now.z) / dt;
  }
  const prev = sampleAt(craft, unix - dt);
  if (now && prev) {
    return Math.hypot(now.x - prev.x, now.y - prev.y, now.z - prev.z) / dt;
  }
  return null;
}

export function formatCraftTelemetry(altKm: number, speedKmS: number | null): string {
  const speed = speedKmS == null ? "speed unavailable" : `${speedKmS.toFixed(2)} km/s`;
  return `alt ${altKm.toFixed(0)} km · ${speed}`;
}
