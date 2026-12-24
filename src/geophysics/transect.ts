/**
 * Geophysical great-circle transects sampled from the shipped LOLA and GRAIL
 * rasters. Decode scales come from public/data/textures/meta.json and
 * public/data/gravity/meta.json.
 */

/** Mean lunar radius used by LOLA / GRAIL products, km. */
export const MOON_RADIUS_KM = 1737.4;

function lonEast360(lonDeg: number): number {
  return ((lonDeg % 360) + 360) % 360;
}

function lonSigned(lonDeg: number): number {
  const lon = lonEast360(lonDeg);
  return lon > 180 ? lon - 360 : lon;
}

export const RASTER_WIDTH = 2048;
export const RASTER_HEIGHT = 1024;

/** LOLA RG8: elevation_m = uint16 * 0.5 - 10000, relative to the 1737.4 km sphere. */
export const LOLA_UINT16_SCALE_M = 0.5;
export const LOLA_UINT16_OFFSET_M = -10000;

/** GRAIL Bouguer colour map is linear and symmetric about 0 mGal. */
export const BOUGUER_MIN_MGAL = -750;
export const BOUGUER_MAX_MGAL = 750;

/** Wieczorek Model 1 u8 raster: thickness_km = idx / 255 * 70. */
export const CRUST_U8_MAX_KM = 70;

export const DEFAULT_TRANSECT_SAMPLES = 256;

export interface LatLon {
  lat: number;
  lon: number;
}

export interface TransectSample {
  distanceKm: number;
  lat: number;
  lon: number;
  elevationKm: number;
  bouguerMgal: number;
  crustKm: number;
  mohoDepthKm: number;
}

export interface RasterImage {
  width: number;
  height: number;
  /** Interleaved RGB or RGBA bytes, row-major, top row = north. */
  data: Uint8ClampedArray | Uint8Array;
  channels: 1 | 3 | 4;
}

export interface TransectRasters {
  lola: RasterImage;
  bouguer: RasterImage;
  crust: RasterImage;
}

export type TransectPresetId = "imbrium" | "orientale" | "spa" | "dichotomy";

export interface TransectPreset {
  id: TransectPresetId;
  name: string;
  summary: string;
  start: LatLon;
  end: LatLon;
  lengthKmApprox: number;
}

export const TRANSECT_PRESETS: TransectPreset[] = [
  {
    id: "imbrium",
    name: "Mare Imbrium Mascon",
    summary: "NW–SE across Imbrium: Bouguer high with thinned crust and mantle uplift.",
    start: { lat: 52.0, lon: 318.0 },
    end: { lat: 14.0, lon: 8.0 },
    lengthKmApprox: 1600,
  },
  {
    id: "orientale",
    name: "Orientale Multi-Ring Basin",
    summary: "W–E across Mare Orientale: central Bouguer high, negative moat, and ring topography.",
    start: { lat: -19.0, lon: 241.0 },
    end: { lat: -19.0, lon: 289.0 },
    lengthKmApprox: 1400,
  },
  {
    id: "spa",
    name: "South Pole–Aitken Basin",
    summary: "N–S across the farside SPA basin: deepest lunar topography and thinned crust.",
    start: { lat: 8.0, lon: 191.0 },
    end: { lat: -84.0, lon: 191.0 },
    lengthKmApprox: 2800,
  },
  {
    id: "dichotomy",
    name: "Nearside–Farside Dichotomy",
    summary: "Equatorial slice from Oceanus Procellarum across the farside highlands.",
    start: { lat: 0.0, lon: 310.0 },
    end: { lat: 0.0, lon: 145.0 },
    lengthKmApprox: 5000,
  },
];

const BOUGUER_STOPS: Array<{ t: number; value: number; rgb: [number, number, number] }> = [
  { t: 0.0, value: -750.0, rgb: [5, 48, 97] },
  { t: 0.125, value: -562.5, rgb: [33, 102, 172] },
  { t: 0.25, value: -375.0, rgb: [67, 147, 195] },
  { t: 0.375, value: -187.5, rgb: [147, 197, 222] },
  { t: 0.5, value: 0.0, rgb: [246, 245, 245] },
  { t: 0.625, value: 187.5, rgb: [244, 165, 131] },
  { t: 0.75, value: 375.0, rgb: [214, 96, 77] },
  { t: 0.875, value: 562.5, rgb: [178, 24, 43] },
  { t: 1.0, value: 750.0, rgb: [103, 0, 31] },
];

let loadedRasters: TransectRasters | null = null;

export function setTransectRasters(rasters: TransectRasters | null): void {
  loadedRasters = rasters;
}

export function getTransectRasters(): TransectRasters | null {
  return loadedRasters;
}

export function presetById(id: string): TransectPreset | null {
  return TRANSECT_PRESETS.find((preset) => preset.id === id) ?? null;
}

export function decodeLolaElevationM(r: number, g: number): number {
  const uint16 = (r & 255) * 256 + (g & 255);
  return uint16 * LOLA_UINT16_SCALE_M + LOLA_UINT16_OFFSET_M;
}

export function decodeCrustKm(index: number): number {
  return (Math.max(0, Math.min(255, index)) / 255) * CRUST_U8_MAX_KM;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function bouguerRgbAt(t: number): { rgb: [number, number, number]; value: number } {
  const u = Math.max(0, Math.min(1, t));
  for (let i = 0; i < BOUGUER_STOPS.length - 1; i++) {
    const a = BOUGUER_STOPS[i];
    const b = BOUGUER_STOPS[i + 1];
    if (u <= b.t || i === BOUGUER_STOPS.length - 2) {
      const f = b.t === a.t ? 0 : (u - a.t) / (b.t - a.t);
      return {
        rgb: [lerp(a.rgb[0], b.rgb[0], f), lerp(a.rgb[1], b.rgb[1], f), lerp(a.rgb[2], b.rgb[2], f)],
        value: lerp(a.value, b.value, f),
      };
    }
  }
  const last = BOUGUER_STOPS[BOUGUER_STOPS.length - 1];
  return { rgb: last.rgb, value: last.value };
}

/** Invert the shipped Bouguer colour map back to mGal using the metadata colorbar. */
export function decodeBouguerMgal(r: number, g: number, b: number): number {
  let bestT = 0;
  let bestD = Infinity;
  for (let i = 0; i <= 1500; i++) {
    const t = i / 1500;
    const sample = bouguerRgbAt(t);
    const d =
      (sample.rgb[0] - r) * (sample.rgb[0] - r) +
      (sample.rgb[1] - g) * (sample.rgb[1] - g) +
      (sample.rgb[2] - b) * (sample.rgb[2] - b);
    if (d < bestD) {
      bestD = d;
      bestT = t;
    }
  }
  const step = 1 / 1500;
  let lo = Math.max(0, bestT - step);
  let hi = Math.min(1, bestT + step);
  for (let i = 0; i < 12; i++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    const d1 = colorDist2(bouguerRgbAt(m1).rgb, r, g, b);
    const d2 = colorDist2(bouguerRgbAt(m2).rgb, r, g, b);
    if (d1 < d2) hi = m2;
    else lo = m1;
  }
  return bouguerRgbAt((lo + hi) / 2).value;
}

function colorDist2(rgb: [number, number, number], r: number, g: number, b: number): number {
  return (rgb[0] - r) * (rgb[0] - r) + (rgb[1] - g) * (rgb[1] - g) + (rgb[2] - b) * (rgb[2] - b);
}

export function latLonToPixel(lat: number, lon: number, width = RASTER_WIDTH, height = RASTER_HEIGHT): {
  x: number;
  y: number;
} {
  const u = (lonSigned(lon) + 180) / 360;
  const x = u * width - 0.5;
  const y = ((90 - lat) / 180) * height - 0.5;
  return { x, y };
}

function wrapX(x: number, width: number): number {
  return ((x % width) + width) % width;
}

function pixelIndex(image: RasterImage, x: number, y: number): number {
  const ix = wrapX(Math.round(x), image.width);
  const iy = Math.max(0, Math.min(image.height - 1, Math.round(y)));
  return (iy * image.width + ix) * image.channels;
}

function readRgb(image: RasterImage, x: number, y: number): [number, number, number] {
  const i = pixelIndex(image, x, y);
  if (image.channels === 1) {
    const v = image.data[i] ?? 0;
    return [v, v, v];
  }
  return [image.data[i] ?? 0, image.data[i + 1] ?? 0, image.data[i + 2] ?? 0];
}

function bilinearCorners(image: RasterImage, lat: number, lon: number): {
  x0: number;
  y0: number;
  fx: number;
  fy: number;
} {
  const { x, y } = latLonToPixel(lat, lon, image.width, image.height);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  return { x0, y0, fx: x - x0, fy: y - y0 };
}

export function sampleLolaElevationKm(image: RasterImage, lat: number, lon: number): number {
  const { x0, y0, fx, fy } = bilinearCorners(image, lat, lon);
  const e = (ix: number, iy: number) => {
    const [r, g] = readRgb(image, ix, iy);
    return decodeLolaElevationM(r, g);
  };
  const v =
    e(x0, y0) * (1 - fx) * (1 - fy) +
    e(x0 + 1, y0) * fx * (1 - fy) +
    e(x0, y0 + 1) * (1 - fx) * fy +
    e(x0 + 1, y0 + 1) * fx * fy;
  return v / 1000;
}

export function sampleBouguerMgal(image: RasterImage, lat: number, lon: number): number {
  const { x0, y0, fx, fy } = bilinearCorners(image, lat, lon);
  const v = (ix: number, iy: number) => {
    const [r, g, b] = readRgb(image, ix, iy);
    return decodeBouguerMgal(r, g, b);
  };
  return (
    v(x0, y0) * (1 - fx) * (1 - fy) +
    v(x0 + 1, y0) * fx * (1 - fy) +
    v(x0, y0 + 1) * (1 - fx) * fy +
    v(x0 + 1, y0 + 1) * fx * fy
  );
}

export function sampleCrustKm(image: RasterImage, lat: number, lon: number): number {
  const { x0, y0, fx, fy } = bilinearCorners(image, lat, lon);
  const v = (ix: number, iy: number) => {
    const i = pixelIndex(image, ix, iy);
    const idx = image.channels === 1 ? (image.data[i] ?? 0) : (image.data[i] ?? 0);
    return decodeCrustKm(idx);
  };
  return (
    v(x0, y0) * (1 - fx) * (1 - fy) +
    v(x0 + 1, y0) * fx * (1 - fy) +
    v(x0, y0 + 1) * (1 - fx) * fy +
    v(x0 + 1, y0 + 1) * fx * fy
  );
}

function toUnit(lat: number, lon: number): { x: number; y: number; z: number } {
  const latR = (lat * Math.PI) / 180;
  const lonR = (lonEast360(lon) * Math.PI) / 180;
  const cl = Math.cos(latR);
  return { x: cl * Math.cos(lonR), y: cl * Math.sin(lonR), z: Math.sin(latR) };
}

function fromUnit(v: { x: number; y: number; z: number }): LatLon {
  const r = Math.hypot(v.x, v.y, v.z) || 1;
  const lat = (Math.asin(Math.max(-1, Math.min(1, v.z / r))) * 180) / Math.PI;
  const lon = lonEast360((Math.atan2(v.y, v.x) * 180) / Math.PI);
  return { lat, lon };
}

export function greatCircleAngleRad(start: LatLon, end: LatLon): number {
  const a = toUnit(start.lat, start.lon);
  const b = toUnit(end.lat, end.lon);
  const dot = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z));
  return Math.acos(dot);
}

export function greatCircleDistanceKm(start: LatLon, end: LatLon): number {
  return greatCircleAngleRad(start, end) * MOON_RADIUS_KM;
}

export function interpolateGreatCircle(start: LatLon, end: LatLon, t: number): LatLon {
  const a = toUnit(start.lat, start.lon);
  const b = toUnit(end.lat, end.lon);
  const omega = greatCircleAngleRad(start, end);
  if (omega < 1e-12) return { lat: start.lat, lon: lonEast360(start.lon) };
  const s = Math.sin(omega);
  const w0 = Math.sin((1 - t) * omega) / s;
  const w1 = Math.sin(t * omega) / s;
  return fromUnit({
    x: a.x * w0 + b.x * w1,
    y: a.y * w0 + b.y * w1,
    z: a.z * w0 + b.z * w1,
  });
}

export function samplePoint(
  lat: number,
  lon: number,
  rasters: TransectRasters,
): Omit<TransectSample, "distanceKm"> {
  const elevationKm = sampleLolaElevationKm(rasters.lola, lat, lon);
  const bouguerMgal = sampleBouguerMgal(rasters.bouguer, lat, lon);
  const crustKm = sampleCrustKm(rasters.crust, lat, lon);
  return {
    lat,
    lon: lonEast360(lon),
    elevationKm,
    bouguerMgal,
    crustKm,
    mohoDepthKm: crustKm,
  };
}

/**
 * Sample a spherical great-circle transect. Distances are kilometres along
 * the 1737.4 km reference sphere. Elevation is LOLA kilometres relative to
 * that sphere; Bouguer is mGal; crust / Moho depth is Wieczorek Model 1 km.
 */
export function sampleTransect(startLatLon: LatLon, endLatLon: LatLon, numSamples: number): TransectSample[] {
  const rasters = loadedRasters;
  if (!rasters) {
    throw new Error("Transect rasters are not loaded");
  }
  const n = Math.max(2, Math.floor(numSamples));
  const lengthKm = greatCircleDistanceKm(startLatLon, endLatLon);
  const samples: TransectSample[] = [];
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : i / (n - 1);
    const ll = interpolateGreatCircle(startLatLon, endLatLon, t);
    const point = samplePoint(ll.lat, ll.lon, rasters);
    samples.push({
      distanceKm: t * lengthKm,
      ...point,
    });
  }
  return samples;
}

export function masconPeak(samples: TransectSample[]): TransectSample | null {
  if (!samples.length) return null;
  let best = samples[0];
  for (const sample of samples) {
    if (sample.bouguerMgal > best.bouguerMgal) best = sample;
  }
  return best;
}
