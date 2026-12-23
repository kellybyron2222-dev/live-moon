/**
 * Published 1-D lunar velocity model used for the interior cutaway and for
 * predicted P/S travel times. Geometry follows Weber et al. (2011, Science
 * 331, 309–312): partial-melt boundary near 480 km radius, fluid outer core
 * near 330 km, solid inner core near 240 km. Layer velocities are the
 * display values specified for this app from Weber et al. (2011) and
 * Garcia et al. (2011, PEPI 188, 96–113). These are a reference model, not
 * picks from the shipped Apollo traces.
 */

export const MOON_RADIUS_KM = 1737.4;

export type SeismicPhase = "P" | "S";

export interface InteriorLayer {
  id: string;
  name: string;
  depthMinKm: number;
  depthMaxKm: number;
  radiusOuterKm: number;
  radiusInnerKm: number;
  vpKmS: number;
  vsKmS: number;
  vpLabel: string;
  vsLabel: string;
  color: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface RayPath {
  phase: SeismicPhase;
  deltaDeg: number;
  deltaKm: number;
  travelTimeS: number;
  turningRadiusKm: number;
  pointsKm: Vec3[];
  reachedStation: boolean;
}

export interface PredictedArrivals {
  deltaDeg: number;
  deltaKm: number;
  pTimeS: number | null;
  sTimeS: number | null;
  pPath: RayPath | null;
  sPath: RayPath | null;
  depthKm: number;
  depthAssumed: boolean;
}

const R = MOON_RADIUS_KM;

/** Weber 2011 radii: PMB 480 km, CMB 330 km, ICB 240 km. */
export const PMB_RADIUS_KM = 480;
export const CMB_RADIUS_KM = 330;
export const ICB_RADIUS_KM = 240;
export const CRUST_THICKNESS_KM = 38;
export const UPPER_MANTLE_BASE_DEPTH_KM = 480;

export const INTERIOR_LAYERS: InteriorLayer[] = [
  {
    id: "crust",
    name: "Crust",
    depthMinKm: 0,
    depthMaxKm: CRUST_THICKNESS_KM,
    radiusOuterKm: R,
    radiusInnerKm: R - CRUST_THICKNESS_KM,
    vpKmS: 6.15,
    vsKmS: 3.55,
    vpLabel: "Vp 5.5–6.8 km/s",
    vsLabel: "Vs 3.2–3.9 km/s",
    color: 0xc4a574,
  },
  {
    id: "upper_mantle",
    name: "Upper Mantle",
    depthMinKm: CRUST_THICKNESS_KM,
    depthMaxKm: UPPER_MANTLE_BASE_DEPTH_KM,
    radiusOuterKm: R - CRUST_THICKNESS_KM,
    radiusInnerKm: R - UPPER_MANTLE_BASE_DEPTH_KM,
    vpKmS: 7.7,
    vsKmS: 4.4,
    vpLabel: "Vp ~7.7 km/s",
    vsLabel: "Vs ~4.4 km/s",
    color: 0x8a6a52,
  },
  {
    id: "lower_mantle",
    name: "Lower Mantle",
    depthMinKm: UPPER_MANTLE_BASE_DEPTH_KM,
    depthMaxKm: R - PMB_RADIUS_KM,
    radiusOuterKm: R - UPPER_MANTLE_BASE_DEPTH_KM,
    radiusInnerKm: PMB_RADIUS_KM,
    vpKmS: 7.8,
    vsKmS: 4.4,
    vpLabel: "Vp ~7.8 km/s",
    vsLabel: "Vs ~4.4 km/s",
    color: 0x6e5344,
  },
  {
    id: "partial_melt",
    name: "Partial-Melt Boundary Layer",
    depthMinKm: R - PMB_RADIUS_KM,
    depthMaxKm: R - CMB_RADIUS_KM,
    radiusOuterKm: PMB_RADIUS_KM,
    radiusInnerKm: CMB_RADIUS_KM,
    vpKmS: 7.0,
    vsKmS: 3.2,
    vpLabel: "Vp ~7.0 km/s (Weber 10% P reduction)",
    vsLabel: "Vs ~3.2 km/s",
    color: 0xb85a3a,
  },
  {
    id: "outer_core",
    name: "Fluid Outer Core",
    depthMinKm: R - CMB_RADIUS_KM,
    depthMaxKm: R - ICB_RADIUS_KM,
    radiusOuterKm: CMB_RADIUS_KM,
    radiusInnerKm: ICB_RADIUS_KM,
    vpKmS: 4.1,
    vsKmS: 0,
    vpLabel: "Vp ~4.1 km/s",
    vsLabel: "Vs = 0",
    color: 0xc45c2a,
  },
  {
    id: "inner_core",
    name: "Solid Inner Core",
    depthMinKm: R - ICB_RADIUS_KM,
    depthMaxKm: R,
    radiusOuterKm: ICB_RADIUS_KM,
    radiusInnerKm: 0,
    vpKmS: 4.3,
    vsKmS: 2.3,
    vpLabel: "Vp ~4.3 km/s",
    vsLabel: "Vs ~2.3 km/s",
    color: 0xa33b32,
  },
];

export function layerAtDepth(depthKm: number): InteriorLayer {
  const d = Math.max(0, Math.min(R, depthKm));
  for (const layer of INTERIOR_LAYERS) {
    if (d >= layer.depthMinKm && d < layer.depthMaxKm) return layer;
  }
  return INTERIOR_LAYERS[INTERIOR_LAYERS.length - 1];
}

export function layerAtRadius(radiusKm: number): InteriorLayer {
  return layerAtDepth(R - radiusKm);
}

export function velocityAtRadius(radiusKm: number, phase: SeismicPhase): number {
  const layer = layerAtRadius(Math.max(0, Math.min(R, radiusKm)));
  return phase === "P" ? layer.vpKmS : layer.vsKmS;
}

export function latLonToMoonFixedKm(latDeg: number, lonDeg: number, radiusKm: number): Vec3 {
  const lat = (latDeg * Math.PI) / 180;
  const lon = ((((lonDeg % 360) + 360) % 360) * Math.PI) / 180;
  const cl = Math.cos(lat);
  return {
    x: radiusKm * cl * Math.cos(lon),
    y: radiusKm * cl * Math.sin(lon),
    z: radiusKm * Math.sin(lat),
  };
}

export function angularDistanceDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = latLonToMoonFixedKm(lat1, lon1, 1);
  const p2 = latLonToMoonFixedKm(lat2, lon2, 1);
  const dot = Math.max(-1, Math.min(1, p1.x * p2.x + p1.y * p2.y + p1.z * p2.z));
  return (Math.acos(dot) * 180) / Math.PI;
}

export function epicentralDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): { deg: number; km: number } {
  const deg = angularDistanceDeg(lat1, lon1, lat2, lon2);
  return { deg, km: (deg * Math.PI * R) / 180 };
}

function vlen(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

function vnorm(v: Vec3): Vec3 {
  const n = vlen(v) || 1;
  return { x: v.x / n, y: v.y / n, z: v.z / n };
}

function vadd(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function vscale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

function vdot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function vcross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function layerIndexAtRadius(radiusKm: number, inward: boolean): number {
  const r = Math.max(0, Math.min(R - 1e-6, radiusKm));
  for (let i = 0; i < INTERIOR_LAYERS.length; i++) {
    const layer = INTERIOR_LAYERS[i];
    if (r <= layer.radiusOuterKm + 1e-6 && r > layer.radiusInnerKm + 1e-6) return i;
    if (Math.abs(r - layer.radiusInnerKm) < 1e-4) return inward ? Math.min(i + 1, INTERIOR_LAYERS.length - 1) : i;
  }
  return INTERIOR_LAYERS.length - 1;
}

function phaseVelocity(layer: InteriorLayer, phase: SeismicPhase): number {
  return phase === "P" ? layer.vpKmS : layer.vsKmS;
}

interface PlaneHit {
  t: number;
  point: Vec3;
}

function nextSphereHit(pos: Vec3, dir: Vec3, radius: number): PlaneHit | null {
  const b = vdot(pos, dir);
  const c = vdot(pos, pos) - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  const t1 = -b - s;
  const t2 = -b + s;
  const t = t1 > 1e-6 ? t1 : t2 > 1e-6 ? t2 : null;
  if (t == null) return null;
  return { t, point: vadd(pos, vscale(dir, t)) };
}

function closestApproach(pos: Vec3, dir: Vec3): { t: number; radius: number; point: Vec3 } {
  const t = Math.max(0, -vdot(pos, dir));
  const point = vadd(pos, vscale(dir, t));
  return { t, radius: vlen(point), point };
}

function planeBasis(source: Vec3, station: Vec3): { u: Vec3; v: Vec3 } {
  const u = vnorm(source);
  const sta = vnorm(station);
  let n = vcross(u, sta);
  if (vlen(n) < 1e-10) {
    n = Math.abs(u.z) < 0.9 ? vcross(u, { x: 0, y: 0, z: 1 }) : vcross(u, { x: 1, y: 0, z: 0 });
  }
  n = vnorm(n);
  const v = vnorm(vcross(n, u));
  return { u, v };
}

function fromPlane(u: Vec3, v: Vec3, x: number, y: number): Vec3 {
  return { x: u.x * x + v.x * y, y: u.y * x + v.y * y, z: u.z * x + v.z * y };
}

interface TraceResult {
  deltaDeg: number;
  travelTimeS: number;
  turningRadiusKm: number;
  points: Array<{ x: number; y: number }>;
  emerged: boolean;
}

/**
 * Exact spherical-shell refraction: rays are straight in constant-velocity
 * layers and obey r sin(i) / v = p at each interface.
 */
function traceTakeoff(
  sourceRadiusKm: number,
  takeoffFromDownDeg: number,
  phase: SeismicPhase,
  upward: boolean,
): TraceResult | null {
  const i0 = (takeoffFromDownDeg * Math.PI) / 180;
  let x = sourceRadiusKm;
  let y = 0;
  const radialDown = { x: -1, y: 0 };
  const tangential = { x: 0, y: 1 };
  let dir = upward
    ? { x: Math.cos(i0), y: Math.sin(i0) }
    : { x: radialDown.x * Math.cos(i0) + tangential.x * Math.sin(i0), y: radialDown.y * Math.cos(i0) + tangential.y * Math.sin(i0) };
  const dir0 = vnorm({ x: dir.x, y: dir.y, z: 0 });
  dir = { x: dir0.x, y: dir0.y };

  const points: Array<{ x: number; y: number }> = [{ x, y }];
  let travel = 0;
  let turning = sourceRadiusKm;
  let inward = !upward;
  const maxSteps = 48;

  for (let step = 0; step < maxSteps; step++) {
    const r = Math.hypot(x, y);
    turning = Math.min(turning, r);
    const layer = INTERIOR_LAYERS[layerIndexAtRadius(r, inward)];
    const vel = phaseVelocity(layer, phase);
    if (vel <= 0) return null;

    const pos = { x, y, z: 0 };
    const direction = { x: dir.x, y: dir.y, z: 0 };
    const closest = closestApproach(pos, direction);
    const outer = layer.radiusOuterKm;
    const inner = Math.max(layer.radiusInnerKm, 0.5);

    let hit: PlaneHit | null = null;
    let hitKind: "outer" | "inner" | "turn" | "surface" = "outer";

    if (!inward) {
      hit = nextSphereHit(pos, direction, Math.min(outer, R));
      hitKind = outer >= R - 1e-6 ? "surface" : "outer";
      if (hit && vlen(hit.point) >= R - 1e-4) hitKind = "surface";
    } else if (closest.radius > inner + 1e-4 && closest.t > 1e-6) {
      hit = { t: closest.t * 2, point: vadd(pos, vscale(direction, closest.t * 2)) };
      hitKind = "turn";
    } else {
      hit = nextSphereHit(pos, direction, inner);
      hitKind = "inner";
    }

    if (!hit) return null;
    if (hitKind === "turn") {
      const mid = closestApproach(pos, direction);
      travel += mid.t / vel;
      points.push({ x: mid.point.x, y: mid.point.y });
      turning = Math.min(turning, mid.radius);
      travel += (hit.t - mid.t) / vel;
      x = hit.point.x;
      y = hit.point.y;
      points.push({ x, y });
    } else {
      const segLen = hit.t;
      travel += segLen / vel;
      x = hit.point.x;
      y = hit.point.y;
      points.push({ x, y });
      turning = Math.min(turning, Math.hypot(x, y));
    }

    if (hitKind === "surface" || Math.hypot(x, y) >= R - 1e-3) {
      const delta = (Math.atan2(y, x) * 180) / Math.PI;
      return {
        deltaDeg: delta < 0 ? delta + 360 : delta,
        travelTimeS: travel,
        turningRadiusKm: turning,
        points,
        emerged: true,
      };
    }

    const n = vnorm({ x, y, z: 0 });
    const tng = vnorm({ x: -n.y, y: n.x, z: 0 });
    const radialComp = vdot({ x: dir.x, y: dir.y, z: 0 }, n);
    const tangComp = vdot({ x: dir.x, y: dir.y, z: 0 }, tng);
    const goingIn = radialComp < 0;

    if (hitKind === "turn") {
      dir = vnorm({ x: n.x * Math.abs(radialComp) + tng.x * tangComp, y: n.y * Math.abs(radialComp) + tng.y * tangComp, z: 0 });
      inward = false;
      continue;
    }

    const nextLayer = hitKind === "inner"
      ? INTERIOR_LAYERS[Math.min(INTERIOR_LAYERS.length - 1, layerIndexAtRadius(Math.hypot(x, y) - 0.05, true))]
      : INTERIOR_LAYERS[Math.max(0, layerIndexAtRadius(Math.hypot(x, y) + 0.05, false))];
    const nextVel = phaseVelocity(nextLayer, phase);
    if (nextVel <= 0) return null;

    const rHit = Math.hypot(x, y);
    const sinI = Math.min(1, Math.abs(tangComp));
    const p = (rHit * sinI) / vel;
    const sin2 = (p * nextVel) / rHit;
    if (sin2 > 1) return null;
    const cos2 = Math.sqrt(Math.max(0, 1 - sin2 * sin2));
    const signT = tangComp >= 0 ? 1 : -1;
    const signR = goingIn && hitKind === "inner" ? -1 : 1;
    dir = vnorm({
      x: n.x * signR * cos2 + tng.x * signT * sin2,
      y: n.y * signR * cos2 + tng.y * signT * sin2,
      z: 0,
    });
    inward = signR < 0;
  }
  return null;
}

function samplePath(points: Array<{ x: number; y: number }>, u: Vec3, v: Vec3): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(1, Math.ceil(dist / 18));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      out.push(fromPlane(u, v, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t));
    }
  }
  const last = points[points.length - 1];
  out.push(fromPlane(u, v, last.x, last.y));
  return out;
}

function wrappedDelta(deltaDeg: number): number {
  const d = ((deltaDeg % 360) + 360) % 360;
  return d > 180 ? 360 - d : d;
}

function refineBracket(
  sourceRadiusKm: number,
  targetDeltaDeg: number,
  phase: SeismicPhase,
  upward: boolean,
  a: { angle: number; trace: TraceResult },
  b: { angle: number; trace: TraceResult },
): TraceResult {
  let lo = a;
  let hi = b;
  let chosen = Math.abs(a.trace.deltaDeg - targetDeltaDeg) < Math.abs(b.trace.deltaDeg - targetDeltaDeg) ? a.trace : b.trace;
  for (let k = 0; k < 20; k++) {
    const midAngle = 0.5 * (lo.angle + hi.angle);
    const trace = traceTakeoff(sourceRadiusKm, midAngle, phase, upward);
    if (!trace?.emerged) break;
    const mid = { angle: midAngle, trace: { ...trace, deltaDeg: wrappedDelta(trace.deltaDeg) } };
    chosen = mid.trace;
    const dLo = lo.trace.deltaDeg - targetDeltaDeg;
    const dMid = mid.trace.deltaDeg - targetDeltaDeg;
    if (dLo * dMid <= 0) hi = mid;
    else lo = mid;
  }
  return chosen;
}

function searchTakeoff(
  sourceRadiusKm: number,
  targetDeltaDeg: number,
  phase: SeismicPhase,
  upward: boolean,
): TraceResult | null {
  const samples: Array<{ angle: number; trace: TraceResult }> = [];
  for (let angle = 1; angle <= 89; angle += 0.5) {
    const raw = traceTakeoff(sourceRadiusKm, angle, phase, upward);
    if (!raw?.emerged) continue;
    const trace = { ...raw, deltaDeg: wrappedDelta(raw.deltaDeg) };
    samples.push({ angle, trace });
  }
  if (!samples.length) return null;

  const matched: TraceResult[] = [];
  for (const sample of samples) {
    if (Math.abs(sample.trace.deltaDeg - targetDeltaDeg) <= 0.35) matched.push(sample.trace);
  }
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    if (b.angle - a.angle > 1.01) continue;
    const da = a.trace.deltaDeg - targetDeltaDeg;
    const db = b.trace.deltaDeg - targetDeltaDeg;
    if (da * db > 0) continue;
    matched.push(refineBracket(sourceRadiusKm, targetDeltaDeg, phase, upward, a, b));
  }
  const usable = matched.filter((trace) => Math.abs(trace.deltaDeg - targetDeltaDeg) <= 1.0);
  const pool = usable.length ? usable : samples.map((s) => s.trace);
  pool.sort((a, b) => {
    const ea = Math.abs(a.deltaDeg - targetDeltaDeg);
    const eb = Math.abs(b.deltaDeg - targetDeltaDeg);
    if (Math.abs(ea - eb) > 0.4) return ea - eb;
    return a.travelTimeS - b.travelTimeS;
  });
  return pool[0] ?? null;
}

export function traceRayPath(
  sourceLat: number,
  sourceLon: number,
  sourceDepthKm: number,
  stationLat: number,
  stationLon: number,
  phase: SeismicPhase,
): RayPath | null {
  const depth = Math.max(0, Math.min(R - 1, sourceDepthKm));
  const sourceRadius = R - Math.max(depth, 0.15);
  const source = latLonToMoonFixedKm(sourceLat, sourceLon, sourceRadius);
  const station = latLonToMoonFixedKm(stationLat, stationLon, R);
  const { deg, km } = epicentralDistance(sourceLat, sourceLon, stationLat, stationLon);
  const { u, v } = planeBasis(source, station);

  const candidates: TraceResult[] = [];
  const down = searchTakeoff(sourceRadius, deg, phase, false);
  if (down) candidates.push(down);
  if (depth > 1) {
    const up = searchTakeoff(sourceRadius, deg, phase, true);
    if (up) candidates.push(up);
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => a.travelTimeS - b.travelTimeS);
  const best = candidates[0];
  const reached = Math.abs(best.deltaDeg - deg) < 1.25;
  const pointsKm = samplePath(best.points, u, v);
  if (pointsKm.length) {
    pointsKm[0] = source;
    pointsKm[pointsKm.length - 1] = station;
  }
  return {
    phase,
    deltaDeg: deg,
    deltaKm: km,
    travelTimeS: best.travelTimeS,
    turningRadiusKm: best.turningRadiusKm,
    pointsKm,
    reachedStation: reached,
  };
}

export function predictArrivals(
  eventLat: number,
  eventLon: number,
  eventDepthKm: number | null,
  stationLat: number,
  stationLon: number,
): PredictedArrivals {
  const depthAssumed = eventDepthKm == null;
  const depthKm = eventDepthKm ?? 0;
  const { deg, km } = epicentralDistance(eventLat, eventLon, stationLat, stationLon);
  const pPath = traceRayPath(eventLat, eventLon, depthKm, stationLat, stationLon, "P");
  const sPath = traceRayPath(eventLat, eventLon, depthKm, stationLat, stationLon, "S");
  return {
    deltaDeg: deg,
    deltaKm: km,
    pTimeS: pPath?.travelTimeS ?? null,
    sTimeS: sPath?.travelTimeS ?? null,
    pPath,
    sPath,
    depthKm,
    depthAssumed,
  };
}

export function pointAlongPath(points: Vec3[], fraction: number): Vec3 {
  if (!points.length) return { x: 0, y: 0, z: 0 };
  if (points.length === 1 || fraction <= 0) return points[0];
  if (fraction >= 1) return points[points.length - 1];
  let total = 0;
  const seg: number[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const d = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y, points[i + 1].z - points[i].z);
    seg.push(d);
    total += d;
  }
  let remain = fraction * total;
  for (let i = 0; i < seg.length; i++) {
    if (remain <= seg[i] || i === seg.length - 1) {
      const t = seg[i] > 0 ? remain / seg[i] : 0;
      return {
        x: points[i].x + (points[i + 1].x - points[i].x) * t,
        y: points[i].y + (points[i + 1].y - points[i].y) * t,
        z: points[i].z + (points[i + 1].z - points[i].z) * t,
      };
    }
    remain -= seg[i];
  }
  return points[points.length - 1];
}

export function layerLegendRows(): Array<{
  name: string;
  depth: string;
  velocity: string;
  color: string;
}> {
  return INTERIOR_LAYERS.map((layer) => ({
    name: layer.name,
    depth: `${layer.depthMinKm.toFixed(0)}–${layer.depthMaxKm.toFixed(1)} km`,
    velocity: `${layer.vpLabel} · ${layer.vsLabel}`,
    color: `#${layer.color.toString(16).padStart(6, "0")}`,
  }));
}
