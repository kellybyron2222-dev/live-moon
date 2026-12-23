import test from "node:test";
import assert from "node:assert/strict";
import * as Astronomy from "astronomy-engine";

function rotZ(v, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: c * v.x - s * v.y, y: s * v.x + c * v.y, z: v.z };
}
function rotX(v, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: v.x, y: c * v.y - s * v.z, z: s * v.y + c * v.z };
}
function eqjToMoonFixed(vec, date) {
  const axis = Astronomy.RotationAxis(Astronomy.Body.Moon, date);
  const ra = Astronomy.DEG2RAD * axis.ra * 15;
  const dec = Astronomy.DEG2RAD * axis.dec;
  const spin = Astronomy.DEG2RAD * axis.spin;
  let p = rotZ(vec, -(Math.PI / 2 + ra));
  p = rotX(p, -(Math.PI / 2 - dec));
  p = rotZ(p, -spin);
  return p;
}

test("sub-Earth longitude matches astronomy-engine libration", () => {
  const date = new Date("2026-12-23T22:00:00Z");
  const lib = Astronomy.Libration(date);
  const moon = Astronomy.GeoMoon(date);
  const fixed = eqjToMoonFixed({ x: -moon.x, y: -moon.y, z: -moon.z }, date);
  const lon = (Math.atan2(fixed.y, fixed.x) * 180) / Math.PI;
  const lat = (Math.asin(fixed.z / Math.hypot(fixed.x, fixed.y, fixed.z)) * 180) / Math.PI;
  assert.ok(Math.abs(lon - lib.elon) < 0.05, `lon ${lon} vs elon ${lib.elon}`);
  assert.ok(Math.abs(lat - lib.elat) < 0.05, `lat ${lat} vs elat ${lib.elat}`);
});
