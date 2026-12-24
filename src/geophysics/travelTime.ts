/**
 * First-arrival P and S travel times from the Weber et al. (2011) /
 * Garcia et al. (2011) layered lunar model. Uses closed-form Tau-p
 * integrals in constant-velocity spherical shells (real ray tracing,
 * not sketched curves). Predicted times, not Apollo picks.
 */

import {
  INTERIOR_LAYERS,
  MOON_RADIUS_KM,
  type SeismicPhase,
} from "./interior";

export interface TravelTimeSample {
  deltaDeg: number;
  timeS: number | null;
}

export interface TravelTimeCurve {
  phase: SeismicPhase;
  depthKm: number;
  samples: TravelTimeSample[];
}

export interface TauPBranch {
  p: number;
  deltaDeg: number;
  timeS: number;
  turningRadiusKm: number;
}

const R = MOON_RADIUS_KM;
const DEG = 180 / Math.PI;
const RAD = Math.PI / 180;

function phaseVelocity(layerIndex: number, phase: SeismicPhase): number {
  const layer = INTERIOR_LAYERS[layerIndex];
  return phase === "P" ? layer.vpKmS : layer.vsKmS;
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, value));
}

/** One-way Tau-p contribution through a constant-velocity shell from rLo to rHi. */
export function shellTauP(
  rLo: number,
  rHi: number,
  velocityKmS: number,
  p: number,
): { deltaRad: number; timeS: number } | null {
  if (velocityKmS <= 0) return null;
  const lo = Math.min(rLo, rHi);
  const hi = Math.max(rLo, rHi);
  if (hi - lo < 1e-9) return { deltaRad: 0, timeS: 0 };
  const a = p * velocityKmS;
  if (a > lo + 1e-6) return null;
  const r1 = Math.max(lo, a);
  const r2 = hi;
  const deltaRad = Math.acos(clamp(a / r2, -1, 1)) - Math.acos(clamp(a / r1, -1, 1));
  const timeS = (Math.sqrt(Math.max(0, r2 * r2 - a * a)) - Math.sqrt(Math.max(0, r1 * r1 - a * a))) / velocityKmS;
  return { deltaRad: Math.max(0, deltaRad), timeS: Math.max(0, timeS) };
}

function layerIndexAtRadius(radiusKm: number): number {
  const r = clamp(radiusKm, 0, R);
  for (let i = 0; i < INTERIOR_LAYERS.length; i++) {
    const layer = INTERIOR_LAYERS[i];
    if (r <= layer.radiusOuterKm + 1e-8 && r > layer.radiusInnerKm + 1e-8) return i;
  }
  return INTERIOR_LAYERS.length - 1;
}

/**
 * Integrate a ray with spherical ray parameter p (s/rad) from sourceRadius
 * down to its turning point and back to the surface. Returns null if the
 * ray cannot turn (grazing / transmitted into a faster or slower shell
 * without a turning radius).
 */
export function integrateTurningRay(
  sourceRadiusKm: number,
  p: number,
  phase: SeismicPhase,
): TauPBranch | null {
  if (!(p > 0) || sourceRadiusKm <= 0) return null;
  const sourceLayer = layerIndexAtRadius(sourceRadiusKm - 1e-6);
  const sourceV = phaseVelocity(sourceLayer, phase);
  if (sourceV <= 0) return null;
  if (p * sourceV >= sourceRadiusKm - 1e-8) return null;

  let deltaRad = 0;
  let timeS = 0;
  let turning = sourceRadiusKm;
  let r = sourceRadiusKm;
  let idx = sourceLayer;

  while (idx < INTERIOR_LAYERS.length) {
    const layer = INTERIOR_LAYERS[idx];
    const v = phaseVelocity(idx, phase);
    if (v <= 0) return null;
    const rOuter = Math.min(r, layer.radiusOuterKm);
    const rInner = Math.max(layer.radiusInnerKm, 0.4);
    const turnR = p * v;
    if (turnR >= rOuter - 1e-8) return null;
    if (turnR > rInner + 1e-6) {
      const down = shellTauP(Math.max(turnR, rInner), rOuter, v, p);
      if (!down) return null;
      deltaRad += down.deltaRad;
      timeS += down.timeS;
      turning = turnR;
      break;
    }
    const down = shellTauP(rInner, rOuter, v, p);
    if (!down) return null;
    deltaRad += down.deltaRad;
    timeS += down.timeS;
    r = rInner;
    idx += 1;
    if (idx >= INTERIOR_LAYERS.length) return null;
    const nextV = phaseVelocity(idx, phase);
    if (nextV <= 0) return null;
    if (p * nextV >= r - 1e-8) return null;
  }

  // Upgoing path from the turning radius (or source, for the downward half)
  // back to the surface. Surface-focus rays are symmetric; deep sources add
  // the upward leg separately below.
  let upDelta = 0;
  let upTime = 0;
  let rUp = turning;
  while (rUp < R - 1e-8) {
    const upIdx = layerIndexAtRadius(rUp + 1e-6);
    const layer = INTERIOR_LAYERS[upIdx];
    const v = phaseVelocity(upIdx, phase);
    if (v <= 0) return null;
    const rOuter = Math.min(R, layer.radiusOuterKm);
    if (rOuter <= rUp + 1e-8) {
      rUp = Math.min(R, rUp + 0.05);
      continue;
    }
    const up = shellTauP(rUp, rOuter, v, p);
    if (!up) return null;
    upDelta += up.deltaRad;
    upTime += up.timeS;
    rUp = rOuter;
  }

  deltaRad += upDelta;
  timeS += upTime;
  let deltaDeg = deltaRad * DEG;
  if (!Number.isFinite(deltaDeg) || !Number.isFinite(timeS) || deltaDeg < 0) return null;
  deltaDeg = ((deltaDeg % 360) + 360) % 360;
  if (deltaDeg > 180) deltaDeg = 360 - deltaDeg;
  return { p, deltaDeg, timeS, turningRadiusKm: turning };
}

/** Direct upgoing ray from a buried source to a surface station. */
export function integrateUpgoingRay(
  sourceRadiusKm: number,
  p: number,
  phase: SeismicPhase,
): TauPBranch | null {
  if (!(p >= 0) || sourceRadiusKm >= R - 1e-6) return null;
  const sourceLayer = layerIndexAtRadius(sourceRadiusKm + 1e-6);
  const sourceV = phaseVelocity(sourceLayer, phase);
  if (sourceV <= 0) return null;
  if (p > 0 && p * sourceV >= sourceRadiusKm - 1e-8) return null;

  let deltaRad = 0;
  let timeS = 0;
  let r = sourceRadiusKm;
  let idx = sourceLayer;
  while (r < R - 1e-8) {
    const layer = INTERIOR_LAYERS[idx];
    const v = phaseVelocity(idx, phase);
    if (v <= 0) return null;
    const rOuter = Math.min(R, layer.radiusOuterKm);
    if (p === 0) {
      timeS += (rOuter - r) / v;
      r = rOuter;
    } else {
      const up = shellTauP(r, rOuter, v, p);
      if (!up) return null;
      deltaRad += up.deltaRad;
      timeS += up.timeS;
      r = rOuter;
    }
    idx = Math.max(0, idx - 1);
  }
  let deltaDeg = deltaRad * DEG;
  if (!Number.isFinite(deltaDeg) || deltaDeg < 0) return null;
  deltaDeg = ((deltaDeg % 360) + 360) % 360;
  if (deltaDeg > 180) deltaDeg = 360 - deltaDeg;
  return { p, deltaDeg, timeS, turningRadiusKm: sourceRadiusKm };
}

function integrateHeadWave(
  sourceRadiusKm: number,
  interfaceRadiusKm: number,
  vBelowKmS: number,
  p: number,
  phase: SeismicPhase,
  arcRad: number,
): TauPBranch | null {
  if (vBelowKmS <= 0 || arcRad < 0) return null;
  const down = integrateDowngoingToRadius(sourceRadiusKm, interfaceRadiusKm, p, phase);
  if (!down) return null;
  const up = integrateUpgoingFromRadius(interfaceRadiusKm, p, phase);
  if (!up) return null;
  const deltaRad = down.deltaRad + up.deltaRad + arcRad;
  const timeS = down.timeS + up.timeS + (interfaceRadiusKm * arcRad) / vBelowKmS;
  let deltaDeg = deltaRad * DEG;
  if (!Number.isFinite(deltaDeg) || deltaDeg < 0) return null;
  deltaDeg = ((deltaDeg % 360) + 360) % 360;
  if (deltaDeg > 180) deltaDeg = 360 - deltaDeg;
  return { p, deltaDeg, timeS, turningRadiusKm: interfaceRadiusKm };
}

function integrateDowngoingToRadius(
  sourceRadiusKm: number,
  targetRadiusKm: number,
  p: number,
  phase: SeismicPhase,
): { deltaRad: number; timeS: number } | null {
  let deltaRad = 0;
  let timeS = 0;
  let r = sourceRadiusKm;
  while (r > targetRadiusKm + 1e-6) {
    const idx = layerIndexAtRadius(r - 1e-6);
    const layer = INTERIOR_LAYERS[idx];
    const v = phaseVelocity(idx, phase);
    if (v <= 0) return null;
    const rInner = Math.max(layer.radiusInnerKm, targetRadiusKm);
    const stepInner = Math.max(rInner, targetRadiusKm);
    const down = shellTauP(stepInner, r, v, p);
    if (!down) return null;
    deltaRad += down.deltaRad;
    timeS += down.timeS;
    r = stepInner;
    if (r <= targetRadiusKm + 1e-6) break;
    const nextIdx = idx + 1;
    if (nextIdx >= INTERIOR_LAYERS.length) return null;
    const nextV = phaseVelocity(nextIdx, phase);
    if (nextV <= 0 || p * nextV >= r - 1e-8) return null;
  }
  return { deltaRad, timeS };
}

function integrateUpgoingFromRadius(
  startRadiusKm: number,
  p: number,
  phase: SeismicPhase,
): { deltaRad: number; timeS: number } | null {
  let deltaRad = 0;
  let timeS = 0;
  let r = startRadiusKm;
  while (r < R - 1e-8) {
    const idx = layerIndexAtRadius(r + 1e-6);
    const v = phaseVelocity(idx, phase);
    if (v <= 0) return null;
    const rOuter = Math.min(R, INTERIOR_LAYERS[idx].radiusOuterKm);
    if (rOuter <= r + 1e-8) {
      r = Math.min(R, r + 0.05);
      continue;
    }
    const up = p === 0 ? { deltaRad: 0, timeS: (rOuter - r) / v } : shellTauP(r, rOuter, v, p);
    if (!up) return null;
    deltaRad += up.deltaRad;
    timeS += up.timeS;
    r = rOuter;
  }
  return { deltaRad, timeS };
}

function sampleHeadWaves(sourceRadiusKm: number, phase: SeismicPhase): TauPBranch[] {
  const out: TauPBranch[] = [];
  for (let i = 0; i < INTERIOR_LAYERS.length - 1; i++) {
    const above = phaseVelocity(i, phase);
    const below = phaseVelocity(i + 1, phase);
    const rIf = INTERIOR_LAYERS[i].radiusInnerKm;
    if (above <= 0 || below <= above + 0.02) continue;
    if (rIf >= sourceRadiusKm - 0.2) continue;
    const p = rIf / below;
    const critical = integrateHeadWave(sourceRadiusKm, rIf, below, p, phase, 0);
    if (!critical) continue;
    const maxArc = Math.max(0, 180 * RAD - (critical.deltaDeg * RAD));
    const steps = 48;
    for (let s = 0; s <= steps; s++) {
      const arc = (s / steps) * Math.min(maxArc, Math.PI);
      const branch = integrateHeadWave(sourceRadiusKm, rIf, below, p, phase, arc);
      if (branch) out.push(branch);
    }
  }
  return out;
}

function sampleBranches(depthKm: number, phase: SeismicPhase): TauPBranch[] {
  const depth = Math.max(0, Math.min(R - 1, depthKm));
  const sourceRadius = R - Math.max(depth, 0);
  const branches: TauPBranch[] = [];
  const sourceLayer = layerIndexAtRadius(sourceRadius - 1e-6);
  const sourceV = phaseVelocity(sourceLayer, phase);
  if (sourceV <= 0) return branches;
  const pMax = (sourceRadius / sourceV) * 0.9995;

  const n = 1800;
  for (let i = 1; i <= n; i++) {
    const p = (i / n) * pMax;
    const turning = integrateTurningRay(sourceRadius, p, phase);
    if (turning) branches.push(turning);
    if (depth > 0.2) {
      const up = integrateUpgoingRay(sourceRadius, p, phase);
      if (up) branches.push(up);
    }
  }
  for (let i = 0; i <= 80; i++) {
    const p = pMax * (0.992 + (0.008 * i) / 80);
    const turning = integrateTurningRay(sourceRadius, p, phase);
    if (turning) branches.push(turning);
  }
  if (depth > 0.2) {
    const radial = integrateUpgoingRay(sourceRadius, 0, phase);
    if (radial) branches.push(radial);
  }
  branches.push(...sampleHeadWaves(sourceRadius, phase));
  return branches;
}

function firstArrivalAt(branches: TauPBranch[], deltaDeg: number): number | null {
  const target = clamp(deltaDeg, 0, 180);
  let best: number | null = null;
  const window = 0.55;
  for (let i = 0; i < branches.length; i++) {
    const a = branches[i];
    if (Math.abs(a.deltaDeg - target) <= window) {
      if (best == null || a.timeS < best) best = a.timeS;
    }
    const b = branches[i + 1];
    if (!b) continue;
    const da = a.deltaDeg - target;
    const db = b.deltaDeg - target;
    if (da * db > 0) continue;
    const span = b.deltaDeg - a.deltaDeg;
    if (Math.abs(span) < 1e-6) continue;
    if (Math.abs(span) > 8) continue;
    const t = a.timeS + ((target - a.deltaDeg) / span) * (b.timeS - a.timeS);
    if (best == null || t < best) best = t;
  }
  return best;
}

const curveCache = new Map<string, TravelTimeCurve>();

export function travelTimeCurve(
  phase: SeismicPhase,
  depthKm = 0,
  stepDeg = 1,
): TravelTimeCurve {
  const depth = Math.max(0, depthKm);
  const key = `${phase}:${depth.toFixed(2)}:${stepDeg}`;
  const cached = curveCache.get(key);
  if (cached) return cached;
  const branches = sampleBranches(depth, phase);
  const samples: TravelTimeSample[] = [];
  const n = Math.round(180 / stepDeg);
  for (let i = 0; i <= n; i++) {
    const deltaDeg = Math.min(180, i * stepDeg);
    samples.push({ deltaDeg, timeS: firstArrivalAt(branches, deltaDeg) });
  }
  if (samples[0]) {
    samples[0] = { deltaDeg: 0, timeS: depth > 0.2 ? depth / (phase === "P" ? 6.15 : 3.55) : 0 };
  }
  const crustV = phase === "P" ? 6.15 : 3.55;
  for (const sample of samples) {
    if (sample.deltaDeg <= 0 || sample.deltaDeg > 4) continue;
    const direct = ((sample.deltaDeg * Math.PI) / 180) * R / crustV;
    if (sample.timeS == null || sample.timeS > direct * 1.08) sample.timeS = direct;
  }
  const curve = { phase, depthKm: depth, samples };
  curveCache.set(key, curve);
  return curve;
}

export function travelTimeAtDelta(
  deltaDeg: number,
  phase: SeismicPhase,
  depthKm = 0,
): number | null {
  const curve = travelTimeCurve(phase, depthKm, 0.5);
  const target = clamp(deltaDeg, 0, 180);
  let best: TravelTimeSample | null = null;
  let bestD = Infinity;
  for (const sample of curve.samples) {
    if (sample.timeS == null) continue;
    const d = Math.abs(sample.deltaDeg - target);
    if (d < bestD) {
      best = sample;
      bestD = d;
    }
  }
  if (!best || best.timeS == null || bestD > 0.76) return firstArrivalAt(sampleBranches(depthKm, phase), target);
  if (bestD < 1e-6) return best.timeS;
  const neighbor = curve.samples.find(
    (sample) => sample.timeS != null && sample.deltaDeg !== best!.deltaDeg && Math.abs(sample.deltaDeg - target) <= 0.51,
  );
  if (!neighbor || neighbor.timeS == null) return best.timeS;
  const span = neighbor.deltaDeg - best.deltaDeg;
  if (Math.abs(span) < 1e-9) return best.timeS;
  return best.timeS + ((target - best.deltaDeg) / span) * (neighbor.timeS - best.timeS);
}

export function clearTravelTimeCache(): void {
  curveCache.clear();
}

export function maxCurveTimeS(curves: TravelTimeCurve[]): number {
  let max = 1;
  for (const curve of curves) {
    for (const sample of curve.samples) {
      if (sample.timeS != null && sample.timeS > max) max = sample.timeS;
    }
  }
  return max;
}
