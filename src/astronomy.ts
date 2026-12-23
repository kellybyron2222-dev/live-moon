import * as Astronomy from "astronomy-engine";
import { lonEast360, moonFixedToThree } from "./coords";
import type { LunarState } from "./types";

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

function rotZ(v: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: c * v.x - s * v.y, y: s * v.x + c * v.y, z: v.z };
}

function rotX(v: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: v.x, y: c * v.y - s * v.z, z: s * v.y + c * v.z };
}

/** Rotate an EQJ vector into the Moon body-fixed frame using IAU angles from astronomy-engine. */
export function eqjToMoonFixed(vec: Vec3, date: Date): Vec3 {
  const axis = Astronomy.RotationAxis(Astronomy.Body.Moon, date);
  const ra = Astronomy.DEG2RAD * axis.ra * 15;
  const dec = Astronomy.DEG2RAD * axis.dec;
  const spin = Astronomy.DEG2RAD * axis.spin;
  let p = rotZ(vec, -(Math.PI / 2 + ra));
  p = rotX(p, -(Math.PI /  2 - dec));
  p = rotZ(p, -spin);
  return p;
}

function selenographic(vec: Vec3): { lat: number; lon: number } {
  const r = Math.hypot(vec.x, vec.y, vec.z) || 1;
  const lat = (Math.asin(Math.max(-1, Math.min(1, vec.z / r))) * 180) / Math.PI;
  const lon = lonEast360((Math.atan2(vec.y, vec.x) * 180) / Math.PI);
  return { lat, lon };
}

function phaseName(phaseAngleDeg: number): string {
  const a = ((phaseAngleDeg % 360) + 360) % 360;
  if (a < 22.5 || a >= 337.5) return "New Moon";
  if (a < 67.5) return "Waxing crescent";
  if (a < 112.5) return "First quarter";
  if (a < 157.5) return "Waxing gibbous";
  if (a < 202.5) return "Full Moon";
  if (a < 247.5) return "Waning gibbous";
  if (a < 292.5) return "Third quarter";
  return "Waning crescent";
}

export function computeLunarState(date: Date): LunarState {
  const lib = Astronomy.Libration(date);
  const illum = Astronomy.Illumination(Astronomy.Body.Moon, date);
  const phaseAngleDeg = Astronomy.MoonPhase(date);

  const moonGeo = Astronomy.GeoMoon(date);
  const earthFromMoon = { x: -moonGeo.x, y: -moonGeo.y, z: -moonGeo.z };
  const subEarth = selenographic(eqjToMoonFixed(earthFromMoon, date));

  const moonHelio = Astronomy.HelioVector(Astronomy.Body.Moon, date);
  const sunFromMoon = { x: -moonHelio.x, y: -moonHelio.y, z: -moonHelio.z };
  const subSolarFixed = eqjToMoonFixed(sunFromMoon, date);
  const subSolar = selenographic(subSolarFixed);

  const sunThree = moonFixedToThree(subSolarFixed.x, subSolarFixed.y, subSolarFixed.z).normalize();
  const earthFixed = eqjToMoonFixed(earthFromMoon, date);
  const earthThree = moonFixedToThree(earthFixed.x, earthFixed.y, earthFixed.z).normalize();

  return {
    date,
    phaseAngleDeg,
    phaseFraction: illum.phase_fraction,
    phaseName: phaseName(phaseAngleDeg),
    subEarthLat: subEarth.lat,
    subEarthLon: subEarth.lon,
    subSolarLat: subSolar.lat,
    subSolarLon: subSolar.lon,
    librationLat: lib.elat,
    librationLon: lib.elon,
    distanceKm: lib.dist_km,
    sunDirThree: { x: sunThree.x, y: sunThree.y, z: sunThree.z },
    earthDirThree: { x: earthThree.x, y: earthThree.y, z: earthThree.z },
  };
}
