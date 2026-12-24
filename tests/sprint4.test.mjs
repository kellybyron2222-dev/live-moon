import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  decodeBouguerMgal,
  decodeCrustKm,
  decodeLolaElevationM,
  greatCircleDistanceKm,
  interpolateGreatCircle,
  presetById,
  sampleBouguerMgal,
  sampleCrustKm,
  sampleLolaElevationKm,
  sampleTransect,
  setTransectRasters,
  TRANSECT_PRESETS,
} from "../src/geophysics/transect.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dataPath = (rel) => join(root, "public/data", rel);

function ffmpegRaw(input, pixFmt, outPath) {
  const result = spawnSync("ffmpeg", ["-y", "-i", input, "-f", "rawvideo", "-pix_fmt", pixFmt, outPath], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr || `ffmpeg failed for ${input}`);
}

function loadRasters() {
  const dir = mkdtempSync(join(tmpdir(), "live-moon-transect-"));
  const lolaPath = join(dir, "lola.rgb");
  const bouguerPath = join(dir, "bouguer.rgb");
  const crustPath = join(dir, "crust.gray");
  ffmpegRaw(dataPath("textures/ldem_4_rg8.webp"), "rgb24", lolaPath);
  ffmpegRaw(dataPath("gravity/grail_bouguer_l600.webp"), "rgb24", bouguerPath);
  ffmpegRaw(dataPath("gravity/grail_crust_thickness_m1_u8.png"), "gray", crustPath);
  const rasters = {
    lola: { width: 2048, height: 1024, data: new Uint8Array(readFileSync(lolaPath)), channels: 3 },
    bouguer: { width: 2048, height: 1024, data: new Uint8Array(readFileSync(bouguerPath)), channels: 3 },
    crust: { width: 2048, height: 1024, data: new Uint8Array(readFileSync(crustPath)), channels: 1 },
  };
  setTransectRasters(rasters);
  return rasters;
}

test("LOLA and GRAIL decode scales match the shipped metadata", () => {
  const textures = JSON.parse(readFileSync(dataPath("textures/meta.json"), "utf8"));
  const gravity = JSON.parse(readFileSync(dataPath("gravity/meta.json"), "utf8"));
  assert.match(textures.displacement_encoding.formula, /uint16 \* 0\.5 - 10000/);
  assert.equal(gravity.layers.grail_bouguer_l600.colorbar.min, -750);
  assert.equal(gravity.layers.grail_bouguer_l600.colorbar.max, 750);
  assert.match(gravity.layers.grail_crust_thickness_m1.data_decode, /idx \/ 255 \* 70/);
  assert.equal(decodeLolaElevationM(0, 0), -10000);
  assert.equal(decodeCrustKm(255), 70);
  assert.ok(Math.abs(decodeBouguerMgal(246, 245, 245)) < 8);
});

test("great-circle distance and interpolation hit the endpoints", () => {
  const start = { lat: 0, lon: 0 };
  const end = { lat: 0, lon: 90 };
  const dist = greatCircleDistanceKm(start, end);
  assert.ok(Math.abs(dist - (Math.PI / 2) * 1737.4) < 1e-6, `quarter circumference ${dist}`);
  const mid = interpolateGreatCircle(start, end, 0.5);
  assert.ok(Math.abs(mid.lat) < 1e-6, `mid lat ${mid.lat}`);
  assert.ok(Math.abs(mid.lon - 45) < 1e-6, `mid lon ${mid.lon}`);
  const a = interpolateGreatCircle(start, end, 0);
  const b = interpolateGreatCircle(start, end, 1);
  assert.ok(Math.abs(a.lat - start.lat) < 1e-9 && Math.abs(a.lon - start.lon) < 1e-9);
  assert.ok(Math.abs(b.lat - end.lat) < 1e-9 && Math.abs(b.lon - 90) < 1e-9);
});

test("bilinear raster sampling recovers LOLA, Bouguer, and crust spot checks", () => {
  const rasters = loadRasters();
  const imbriumElev = sampleLolaElevationKm(rasters.lola, 35, 343) * 1000;
  const spaElev = sampleLolaElevationKm(rasters.lola, -53, 191) * 1000;
  const ce4Elev = sampleLolaElevationKm(rasters.lola, -45.4561, 177.5885) * 1000;
  assert.ok(Math.abs(imbriumElev - -2331) < 8, `Imbrium elev ${imbriumElev}`);
  assert.ok(spaElev < -5000, `SPA elev ${spaElev}`);
  assert.ok(Math.abs(ce4Elev - -5922.5) < 8, `CE4 elev ${ce4Elev}`);

  const imbriumBouguer = sampleBouguerMgal(rasters.bouguer, 35, 343);
  const orientaleBouguer = sampleBouguerMgal(rasters.bouguer, -19, 265);
  const farsideBouguer = sampleBouguerMgal(rasters.bouguer, 0, 150);
  assert.ok(imbriumBouguer > 300, `Imbrium Bouguer ${imbriumBouguer}`);
  assert.ok(Math.abs(imbriumBouguer - 619.6) < 25, `Imbrium Bouguer ${imbriumBouguer}`);
  assert.ok(orientaleBouguer > 200, `Orientale Bouguer ${orientaleBouguer}`);
  assert.ok(farsideBouguer < 0, `Farside Bouguer ${farsideBouguer}`);

  const imbriumCrust = sampleCrustKm(rasters.crust, 35, 343);
  const crisiumCrust = sampleCrustKm(rasters.crust, 17, 59);
  const farsideCrust = sampleCrustKm(rasters.crust, 5, 155);
  assert.ok(Math.abs(imbriumCrust - 10.26) < 0.4, `Imbrium crust ${imbriumCrust}`);
  assert.ok(crisiumCrust < 15, `Crisium crust ${crisiumCrust}`);
  assert.ok(farsideCrust > 35, `Farside crust ${farsideCrust}`);
});

test("four iconic presets have valid endpoints, lengths, and sampled geophysics", () => {
  loadRasters();
  assert.equal(TRANSECT_PRESETS.length, 4);
  const ids = TRANSECT_PRESETS.map((preset) => preset.id);
  assert.deepEqual(ids, ["imbrium", "orientale", "spa", "dichotomy"]);

  for (const preset of TRANSECT_PRESETS) {
    assert.equal(presetById(preset.id)?.name, preset.name);
    const length = greatCircleDistanceKm(preset.start, preset.end);
    assert.ok(
      Math.abs(length - preset.lengthKmApprox) < 180,
      `${preset.id} length ${length} vs ${preset.lengthKmApprox}`,
    );
    const samples = sampleTransect(preset.start, preset.end, 128);
    assert.equal(samples.length, 128);
    assert.ok(Math.abs(samples[0].lat - preset.start.lat) < 1e-6);
    assert.ok(Math.abs(samples[0].lon - preset.start.lon) < 1e-6);
    assert.ok(Math.abs(samples[samples.length - 1].lat - preset.end.lat) < 1e-6);
    assert.ok(Math.abs(samples[samples.length - 1].distanceKm - length) < 1e-6);
    for (const sample of samples) {
      assert.ok(Number.isFinite(sample.elevationKm));
      assert.ok(Number.isFinite(sample.bouguerMgal));
      assert.ok(sample.crustKm > 0 && sample.crustKm < 70);
      assert.equal(sample.mohoDepthKm, sample.crustKm);
    }
  }

  const imbrium = sampleTransect(presetById("imbrium").start, presetById("imbrium").end, 160);
  const imbriumPeak = Math.max(...imbrium.map((s) => s.bouguerMgal));
  const imbriumMinCrust = Math.min(...imbrium.map((s) => s.crustKm));
  assert.ok(imbriumPeak > 300, `Imbrium peak ${imbriumPeak}`);
  assert.ok(imbriumMinCrust < 25, `Imbrium thin crust ${imbriumMinCrust}`);

  const orientale = sampleTransect(presetById("orientale").start, presetById("orientale").end, 160);
  const orientalePeak = Math.max(...orientale.map((s) => s.bouguerMgal));
  const orientaleMin = Math.min(...orientale.map((s) => s.bouguerMgal));
  assert.ok(orientalePeak > 200, `Orientale peak ${orientalePeak}`);
  assert.ok(orientaleMin < 0, `Orientale moat ${orientaleMin}`);

  const spa = sampleTransect(presetById("spa").start, presetById("spa").end, 160);
  const spaMinElev = Math.min(...spa.map((s) => s.elevationKm));
  assert.ok(spaMinElev < -5, `SPA deepest ${spaMinElev} km`);

  const dichotomy = sampleTransect(presetById("dichotomy").start, presetById("dichotomy").end, 200);
  const nearside = dichotomy.filter((s) => s.lon > 280 || s.lon < 40);
  const farside = dichotomy.filter((s) => s.lon > 120 && s.lon < 200);
  const nearMean = nearside.reduce((n, s) => n + s.crustKm, 0) / Math.max(1, nearside.length);
  const farMean = farside.reduce((n, s) => n + s.crustKm, 0) / Math.max(1, farside.length);
  assert.ok(farMean > nearMean + 4, `dichotomy crust ${nearMean.toFixed(1)} vs ${farMean.toFixed(1)}`);
});
