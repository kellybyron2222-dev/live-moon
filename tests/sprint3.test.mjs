import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  INTERIOR_LAYERS,
  MOON_RADIUS_KM,
  angularDistanceDeg,
  epicentralDistance,
  layerAtDepth,
  predictArrivals,
  traceRayPath,
} from "../src/geophysics/interior.ts";
import { computeStft, fftRadix2, hannWindow } from "../src/geophysics/stft.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("Weber/Garcia interior layers cover the Moon and look up by depth", () => {
  assert.equal(MOON_RADIUS_KM, 1737.4);
  assert.equal(INTERIOR_LAYERS.length, 6);
  assert.equal(layerAtDepth(0).id, "crust");
  assert.equal(layerAtDepth(37.9).id, "crust");
  assert.equal(layerAtDepth(38).id, "upper_mantle");
  assert.equal(layerAtDepth(479).id, "upper_mantle");
  assert.equal(layerAtDepth(480).id, "lower_mantle");
  assert.equal(layerAtDepth(1300).id, "partial_melt");
  assert.equal(layerAtDepth(1450).id, "outer_core");
  assert.equal(layerAtDepth(1600).id, "inner_core");
  assert.equal(layerAtDepth(1450).vsKmS, 0);
  assert.ok(Math.abs(INTERIOR_LAYERS[3].radiusOuterKm - 480) < 1e-9);
  assert.ok(Math.abs(INTERIOR_LAYERS[4].radiusOuterKm - 330) < 1e-9);
  assert.ok(Math.abs(INTERIOR_LAYERS[5].radiusOuterKm - 240) < 1e-9);
});

test("epicentral distance matches the Apollo 14 S-IVB to S12 geometry", () => {
  const deg = angularDistanceDeg(-8.09, 333.98, -3.01084, 336.5754);
  const dist = epicentralDistance(-8.09, 333.98, -3.01084, 336.5754);
  assert.ok(deg > 5.4 && deg < 6.0, `delta ${deg}`);
  assert.equal(dist.deg, deg);
  assert.ok(Math.abs(dist.km - (deg * Math.PI * MOON_RADIUS_KM) / 180) < 1e-9);
});

test("P and S travel times increase with epicentral distance", () => {
  const deltas = [4, 8, 16, 24, 36, 50, 70];
  let prevP = 0;
  let prevS = 0;
  for (const delta of deltas) {
    const p = traceRayPath(0, 0, 0, 0, delta, "P");
    const s = traceRayPath(0, 0, 0, 0, delta, "S");
    assert.ok(p && s, `missing ray at ${delta}`);
    assert.ok(p.reachedStation, `P missed station at ${delta}`);
    assert.ok(s.reachedStation, `S missed station at ${delta}`);
    assert.ok(p.travelTimeS > prevP, `P time ${p.travelTimeS} not after ${prevP} at ${delta}`);
    assert.ok(s.travelTimeS > prevS, `S time ${s.travelTimeS} not after ${prevS} at ${delta}`);
    assert.ok(s.travelTimeS > p.travelTimeS, `S should lag P at ${delta}`);
    prevP = p.travelTimeS;
    prevS = s.travelTimeS;
  }
});

test("ray path endpoints sit at the hypocenter and station", () => {
  const path = traceRayPath(-8.09, 333.98, 0, -3.01084, 336.5754, "P");
  assert.ok(path);
  const start = path.pointsKm[0];
  const end = path.pointsKm[path.pointsKm.length - 1];
  const r0 = Math.hypot(start.x, start.y, start.z);
  const r1 = Math.hypot(end.x, end.y, end.z);
  assert.ok(Math.abs(r0 - (MOON_RADIUS_KM - 0.15)) < 1.0 || Math.abs(r0 - MOON_RADIUS_KM) < 1.0, `start r ${r0}`);
  assert.ok(Math.abs(r1 - MOON_RADIUS_KM) < 1.0, `end r ${r1}`);
  const pred = predictArrivals(-15.7, 323.4, 867, -3.6445, 342.5225);
  assert.ok(pred.pPath && pred.sPath);
  const deepStart = pred.pPath.pointsKm[0];
  assert.ok(Math.abs(Math.hypot(deepStart.x, deepStart.y, deepStart.z) - (MOON_RADIUS_KM - 867)) < 2);
});

test("Hann window and FFT recover a known sinusoid bin", () => {
  const n = 256;
  const w = hannWindow(n);
  assert.ok(Math.abs(w[0]) < 1e-12);
  assert.ok(Math.abs(w[n - 1]) < 1e-12);
  assert.ok(w[n / 2] > 0.99);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const k0 = 8;
  for (let i = 0; i < n; i++) re[i] = Math.cos((2 * Math.PI * k0 * i) / n);
  fftRadix2(re, im);
  let peak = 0;
  let peakK = 0;
  for (let k = 0; k <= n / 2; k++) {
    const mag = Math.hypot(re[k], im[k]);
    if (mag > peak) {
      peak = mag;
      peakK = k;
    }
  }
  assert.equal(peakK, k0);
});

test("STFT of a 2 Hz tone peaks near 2 Hz", () => {
  const sampleRate = 40;
  const n = 2048;
  const samples = new Float64Array(n);
  for (let i = 0; i < n; i++) samples[i] = Math.sin((2 * Math.PI * 2 * i) / sampleRate);
  const spec = computeStft(samples, sampleRate, { nFft: 256, hop: 64, fMin: 0.1, fMax: 10 });
  assert.ok(spec.nTime > 4);
  const mid = Math.floor(spec.nTime / 2);
  let peakF = 0;
  let peak = -Infinity;
  for (let f = 0; f < spec.nFreq; f++) {
    const db = spec.db[mid * spec.nFreq + f];
    if (db > peak) {
      peak = db;
      peakF = spec.freqsHz[f];
    }
  }
  assert.ok(Math.abs(peakF - 2) < 0.4, `peak ${peakF} Hz`);
});

test("provenance records the Weber/Garcia reference model as predicted times, not picks", () => {
  const prov = JSON.parse(readFileSync(join(root, "public/data/provenance.json"), "utf8"));
  const model = prov.datasets.find((d) => d.id === "lunar_velocity_model");
  assert.ok(model);
  assert.match(model.agency_and_citation, /Weber et al\. \(2011/);
  assert.match(model.agency_and_citation, /Garcia et al\. \(2011/);
  assert.match(JSON.stringify(model.caveats), /not raw seismic picks/i);
});
