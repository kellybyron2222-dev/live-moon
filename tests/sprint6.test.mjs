import test from "node:test";
import assert from "node:assert/strict";
import {
  serializeTransectCsv,
  transectCsvFilename,
  transectExportSlug,
  transectPngFilename,
  TRANSECT_CSV_COLUMNS,
} from "../src/export/transectCsv.ts";
import { isTypingTarget, KEYBOARD_SHORTCUTS } from "../src/ui/shortcuts.ts";

const samples = [
  {
    distanceKm: 0,
    lat: 52,
    lon: 318,
    elevationKm: -1.23456,
    bouguerMgal: 120.456,
    crustKm: 28.1,
    mohoDepthKm: 28.1,
  },
  {
    distanceKm: 812.34567,
    lat: 33.1,
    lon: 343.25,
    elevationKm: -2.331,
    bouguerMgal: 619.62,
    crustKm: 10.26,
    mohoDepthKm: 10.26,
  },
];

test("transect CSV uses the requested columns and cites LOLA, GRAIL, and Wieczorek", () => {
  const csv = serializeTransectCsv(samples, {
    id: "imbrium",
    title: "Mare Imbrium Mascon",
    start: { lat: 52, lon: 318 },
    end: { lat: 14, lon: 8 },
  });
  const lines = csv.trimEnd().split("\n");
  assert.equal(TRANSECT_CSV_COLUMNS.join(","), "distance_km,lat_deg,lon_deg,lola_elevation_km,grail_bouguer_mgal,grail_moho_km");
  assert.ok(lines[0].startsWith("#"));
  assert.match(csv, /LOLA LDEM_4/);
  assert.match(csv, /GRAIL Bouguer L600/);
  assert.match(csv, /Wieczorek Model 1/);
  const header = lines.find((line) => !line.startsWith("#"));
  assert.equal(header, TRANSECT_CSV_COLUMNS.join(","));
  const rows = lines.filter((line) => line && !line.startsWith("#") && line !== header);
  assert.equal(rows.length, 2);
  assert.equal(rows[0], "0.0000,52.000000,318.000000,-1.23456,120.456,28.1000");
  assert.equal(rows[1].split(",").length, 6);
  assert.equal(Number(rows[1].split(",")[4]).toFixed(2), "619.62");
});

test("transect export filenames use the preset id or custom", () => {
  assert.equal(transectExportSlug("imbrium"), "imbrium");
  assert.equal(transectCsvFilename("orientale"), "live-moon-transect-orientale.csv");
  assert.equal(transectPngFilename("custom"), "live-moon-transect-custom.png");
  assert.equal(transectCsvFilename(null), "live-moon-transect-custom.csv");
});

test("keyboard shortcut catalog lists the Sprint 6 bindings", () => {
  const keys = KEYBOARD_SHORTCUTS.map((row) => row.keys);
  assert.deepEqual(keys, ["Space", "T", "C", "L", "G", "R", "H", "?", "Esc"]);
  assert.equal(isTypingTarget(null), false);
});
