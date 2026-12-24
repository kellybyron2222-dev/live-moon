import type { TransectSample } from "./transect";

const MOON_RADIUS_KM = 1737.4;
const SCENE_RADIUS = 1;

function lonEast360(lonDeg: number): number {
  return ((lonDeg % 360) + 360) % 360;
}

/** Display exaggeration so LOLA relief and Wieczorek Moho relief read in 3D. */
export const CURTAIN_TOPO_EXAGGERATION = 18;
export const CURTAIN_CRUST_EXAGGERATION = 9;
export const CURTAIN_MANTLE_BAND_KM = 90;

export interface CurtainVertexRadii {
  surface: number;
  moho: number;
  mantle: number;
}

export function curtainRadii(sample: Pick<TransectSample, "elevationKm" | "crustKm" | "mohoDepthKm">): CurtainVertexRadii {
  const crustKm = sample.mohoDepthKm || sample.crustKm;
  const surface = SCENE_RADIUS + (sample.elevationKm / MOON_RADIUS_KM) * CURTAIN_TOPO_EXAGGERATION;
  const moho = surface - (Math.max(0.4, crustKm) / MOON_RADIUS_KM) * CURTAIN_CRUST_EXAGGERATION;
  const mantle = moho - (CURTAIN_MANTLE_BAND_KM / MOON_RADIUS_KM) * CURTAIN_CRUST_EXAGGERATION;
  return { surface, moho, mantle };
}

/** Uniform inner radius so the upper-mantle band has a smooth bottom beneath the Moho. */
export function curtainMantleFloor(
  samples: Array<Pick<TransectSample, "elevationKm" | "crustKm" | "mohoDepthKm">>,
): number {
  if (!samples.length) return SCENE_RADIUS - (CURTAIN_MANTLE_BAND_KM / MOON_RADIUS_KM) * CURTAIN_CRUST_EXAGGERATION;
  let minMoho = Infinity;
  for (const sample of samples) minMoho = Math.min(minMoho, curtainRadii(sample).moho);
  return minMoho - (CURTAIN_MANTLE_BAND_KM / MOON_RADIUS_KM) * CURTAIN_CRUST_EXAGGERATION;
}

/** Deep warm amber / olivine so the mantle band reads apart from Bouguer-tinted crust. */
export function mantleCurtainRgb(depthFrac = 0): [number, number, number] {
  const t = Math.max(0, Math.min(1, depthFrac));
  return [0.62 - 0.18 * t, 0.46 - 0.08 * t, 0.16 + 0.06 * t];
}

export function curtainPoint(
  sample: Pick<TransectSample, "lat" | "lon">,
  radius: number,
): { x: number; y: number; z: number } {
  const lat = (sample.lat * Math.PI) / 180;
  const lon = (lonEast360(sample.lon) * Math.PI) / 180;
  const cl = Math.cos(lat);
  const x = radius * cl * Math.cos(lon);
  const y = radius * cl * Math.sin(lon);
  const z = radius * Math.sin(lat);
  return { x, y: z, z: -y };
}

export function bouguerCurtainRgb(mgal: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, (mgal + 750) / 1500));
  const stops: Array<{ t: number; rgb: [number, number, number] }> = [
    { t: 0.0, rgb: [0.08, 0.18, 0.42] },
    { t: 0.35, rgb: [0.28, 0.38, 0.72] },
    { t: 0.5, rgb: [0.78, 0.8, 0.84] },
    { t: 0.68, rgb: [0.93, 0.62, 0.28] },
    { t: 0.82, rgb: [0.86, 0.28, 0.18] },
    { t: 1.0, rgb: [0.62, 0.08, 0.12] },
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (t <= b.t || i === stops.length - 2) {
      const f = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
      return [
        a.rgb[0] + (b.rgb[0] - a.rgb[0]) * f,
        a.rgb[1] + (b.rgb[1] - a.rgb[1]) * f,
        a.rgb[2] + (b.rgb[2] - a.rgb[2]) * f,
      ];
    }
  }
  return stops[stops.length - 1].rgb;
}
