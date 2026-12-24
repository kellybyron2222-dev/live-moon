import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dataPath = (rel) => join(root, "public/data", rel);
const data = (rel) => JSON.parse(readFileSync(dataPath(rel), "utf8"));

const EXPECTED = {
  "radar/ce3_lpr.json": "9d275e19ab7aa99afab08f53f1871b442a3f58cd7f2b9133789b595f1f63542c",
  "radar/ce3_lpr_radargram.webp": "80f7eaa18fdeb4197bf98efb9f3c4607df0999a3feb778b9348950ba9954465b",
  "radar/ce3_lpr_radargram_panel.webp": "e44053d7e0e2f57107d10a316d20d4fe78d9f1c0f895dea0603e0d5043c5590d",
  "radar/ce5_lrpr.json": "aae989ac169b9d8848d9fb0590f4ea81274104b4627e654ae594cfb35f6ca9b1",
  "radar/ce5_lrpr_radargram.webp": "bf26cee7e93fee0ed74ea7005b44ad49cf397d63002f11066b44b4d0ee8619b3",
  "radar/ce5_lrpr_radargram_panel.webp": "d21bbedb5e8800372f66744fac9216741fe8b5d767a58da4ff3bb5848530813b",
  "seismic/ilsa_events.json": "234af8b0d827dea05b7cf1437ab94728bf75e2a6836ad4fbb795912dcd1277c0",
};

test("Sprint 9 verified assets keep the staged SHA-256 hashes", () => {
  for (const [rel, sha] of Object.entries(EXPECTED)) {
    assert.equal(existsSync(dataPath(rel)), true, rel);
    const buf = readFileSync(dataPath(rel));
    assert.equal(createHash("sha256").update(buf).digest("hex"), sha, rel);
  }
});

test("Chang'e-3 LPR JSON carries distance, elevation, and an approximate depth note", () => {
  const ce3 = data("radar/ce3_lpr.json");
  assert.equal(ce3.schema, "live-moon/radar/ce3-lpr/v1");
  assert.equal(ce3.horizontal_axis.n_traces, 1575);
  assert.equal(ce3.horizontal_axis.distance_m_by_trace.length, 1575);
  assert.equal(ce3.elevation_profile.elevation_m_by_trace.length, 1575);
  assert.match(ce3.vertical_axis.apparent_depth_eps1_formula, /permittivity/i);
  assert.match(ce3.ground_track_note, /No latitude\/longitude per trace/i);
});

test("Chang'e-5 LRPR JSON is a stationary 12-antenna array with no depth axis", () => {
  const ce5 = data("radar/ce5_lrpr.json");
  assert.equal(ce5.schema, "live-moon/radar/ce5-lrpr/v1");
  assert.equal(ce5.qc.n_traces, 132);
  assert.equal(ce5.traces.length, 132);
  assert.match(ce5.geometry, /12-antenna array/);
  assert.match(ce5.vertical_axis.zero_time_note, /No depth axis/i);
  assert.equal(ce5.cross_check_against_zenodo_level01.identical_gain_arrays, true);
});

test("ILSA catalog ships 236 events, 9 John Table 1 records, and no waveforms", () => {
  const ilsa = data("seismic/ilsa_events.json");
  assert.equal(ilsa.schema, "live-moon/seismic/ilsa-catalog/v1");
  assert.equal(ilsa.waveforms.included, false);
  assert.equal(ilsa.isro_event_list_transcription.n_events, 236);
  assert.equal(ilsa.isro_event_list_transcription.events.length, 236);
  assert.equal(ilsa.john2024_table1.records.length, 9);
  assert.equal(ilsa.instrument_location.lat, -69.37);
  assert.equal(ilsa.instrument_location.lon_east, 32.32);
});

test("provenance lists the Sprint 9 shipped files", () => {
  const prov = data("provenance.json");
  const ids = prov.datasets.map((d) => d.id);
  for (const id of ["change3_lpr_radar", "change5_lrpr_radar", "chandrayaan3_ilsa_catalog"]) {
    assert.ok(ids.includes(id), id);
  }
  const shipped = prov.datasets.flatMap((d) => d.shipped_files.map((f) => f.path));
  for (const rel of Object.keys(EXPECTED)) {
    assert.ok(shipped.includes(`public/data/${rel}`), rel);
  }
});
