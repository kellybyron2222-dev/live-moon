import * as THREE from "three";

/** Mean lunar radius used by LOLA / GRAIL products, km. */
export const MOON_RADIUS_KM = 1737.4;

/** Scene units: 1 = one lunar radius. */
export const SCENE_RADIUS = 1;

export function lonEast360(lonDeg: number): number {
  return ((lonDeg % 360) + 360) % 360;
}

export function lonSigned(lonDeg: number): number {
  const lon = lonEast360(lonDeg);
  return lon > 180 ? lon - 360 : lon;
}

/**
 * Moon-fixed IAU / MOON_ME axes:
 *   +X = 0°N, 0°E
 *   +Y = 0°N, 90°E
 *   +Z = north pole
 *
 * Three.js Y-up scene used by this app:
 *   +X_three = +X_moon
 *   +Y_three = +Z_moon
 *   +Z_three = -Y_moon
 *
 * That mapping keeps a right-handed frame and matches Three.js SphereGeometry
 * UVs to NASA CGI Moon Kit maps, which are centered on 0° longitude:
 *   u = 0.5 at +X (0°), u increases toward -Z, which is +90° east.
 */
export function moonFixedToThree(x: number, y: number, z: number, scale = 1): THREE.Vector3 {
  return new THREE.Vector3(x * scale, z * scale, -y * scale);
}

export function latLonToMoonFixed(latDeg: number, lonDeg: number, radiusKm: number): THREE.Vector3 {
  const lat = THREE.MathUtils.degToRad(latDeg);
  const lon = THREE.MathUtils.degToRad(lonEast360(lonDeg));
  const cl = Math.cos(lat);
  return new THREE.Vector3(
    radiusKm * cl * Math.cos(lon),
    radiusKm * cl * Math.sin(lon),
    radiusKm * Math.sin(lat),
  );
}

export function latLonToScene(latDeg: number, lonDeg: number, radius = SCENE_RADIUS): THREE.Vector3 {
  const p = latLonToMoonFixed(latDeg, lonDeg, radius);
  return moonFixedToThree(p.x, p.y, p.z, 1);
}

export function moonFixedKmToScene(x: number, y: number, z: number): THREE.Vector3 {
  return moonFixedToThree(x / MOON_RADIUS_KM, y / MOON_RADIUS_KM, z / MOON_RADIUS_KM, 1);
}

export function sceneToLatLon(position: THREE.Vector3): { lat: number; lon: number } {
  const x = position.x;
  const y = -position.z;
  const z = position.y;
  const r = Math.hypot(x, y, z) || 1;
  const lat = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(z / r, -1, 1)));
  const lon = lonEast360(THREE.MathUtils.radToDeg(Math.atan2(y, x)));
  return { lat, lon };
}

export function formatLat(lat: number): string {
  const hemi = lat >= 0 ? "N" : "S";
  return `${Math.abs(lat).toFixed(2)}°${hemi}`;
}

export function formatLon(lon: number): string {
  return `${lonEast360(lon).toFixed(2)}°E`;
}

export function angularDistanceDeg(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const p1 = latLonToMoonFixed(lat1, lon1, 1);
  const p2 = latLonToMoonFixed(lat2, lon2, 1);
  const dot = THREE.MathUtils.clamp(p1.dot(p2), -1, 1);
  return THREE.MathUtils.radToDeg(Math.acos(dot));
}
