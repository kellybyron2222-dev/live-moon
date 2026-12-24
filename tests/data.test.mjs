import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const data = (rel) => JSON.parse(readFileSync(join(root, "public/data", rel), "utf8"));

function reconstruct(columns, row) {
  return Object.fromEntries(columns.map((c, i) => [c, row[i] ?? null]));
}

test("columnar catalog reconstructs 13057 events and the Apollo 14 recording", () => {
  const catalog = data("events.json");
  const { columns, rows } = catalog.events;
  assert.equal(rows.length, 13057);
  const events = rows.map((row) => reconstruct(columns, row));
  const located = events.filter((e) => e.lat != null && e.lon != null);
  assert.equal(located.length, 5164);
  assert.equal(catalog.deep_moonquake_clusters.length, 106);
  assert.equal(catalog.stations.length, 5);
  const a14 = events.find((e) => e.id === "a14_sivb");
  assert.ok(a14);
  assert.equal(a14.lat, -8.09);
  assert.equal(a14.lon, 333.98);
  assert.ok(a14.recordings.some((r) => r.trace === "data/traces/a14_sivb_S12.json"));
  assert.equal(a14.primary_recording, "data/traces/a14_sivb_S12.json");
});

test("tour stops resolve to real catalog and radar ids", () => {
  const catalog = data("events.json");
  const ids = new Set(catalog.events.rows.map((row) => row[0]));
  const tour = data("tour.json");
  assert.equal(tour.length, 10);
  for (const stop of tour) {
    if (stop.event_id) assert.ok(ids.has(stop.event_id), stop.event_id);
    if (stop.radar_id) assert.equal(stop.radar_id, "ce4_lpr");
  }
});

test("Apollo 14 trace carries offsets, speedup, and audio paths", () => {
  const trace = data("traces/a14_sivb_S12.json");
  assert.equal(trace.event_id, "a14_sivb");
  assert.equal(trace.speedup_factor, 200);
  assert.equal(trace.samples.length, trace.t_offsets_s.length);
  assert.equal(trace.audio.opus, "data/audio/a14_sivb_S12.opus");
  assert.equal(trace.audio.mp3, "data/audio/a14_sivb_S12.mp3");
});

test("ephemeris samples stay above the lunar surface", () => {
  const ephem = data("ephem/spacecraft.json");
  assert.equal(ephem.schema, "live-moon/spacecraft-ephem/v1");
  const radius = ephem.moon_radius_km;
  for (const [key, craft] of Object.entries(ephem.spacecraft)) {
    assert.ok(craft.samples.length > 10, key);
    for (const sample of craft.samples) {
      const r = Math.hypot(sample[0], sample[1], sample[2]);
      assert.ok(r > radius, `${key} radius ${r}`);
    }
  }
});
