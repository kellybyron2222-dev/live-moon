import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogOnlyBadge, sortEventsRecordedFirst, stationInspectTitle } from "../src/ui/catalogView.ts";
import { cullOverlappingLabels, labelPriority } from "../src/ui/labelCull.ts";
import { eventFlyDistance, fullMoonCameraDistance, orbitMinDistance } from "../src/ui/cameraFrame.ts";
import { craftSpeedKmS, formatCraftTelemetry } from "../src/ui/craftKinematics.ts";
import { staggerLabelOffsets, travelDeltaMax } from "../src/ui/travelPlot.ts";
import { liveBadgeCopy } from "../src/ui/timeScrubber.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const data = (rel) => JSON.parse(readFileSync(join(root, "public/data", rel), "utf8"));

test("catalog lists recorded events before catalog-only rows", () => {
  const sorted = sortEventsRecordedFirst([
    { id: "a", recordings: [] },
    { id: "b", recordings: [{ station: "S12" }] },
    { id: "c", recordings: [] },
    { id: "d", recordings: [{ station: "S14" }] },
  ]);
  assert.deepEqual(
    sorted.map((event) => event.id),
    ["b", "d", "a", "c"],
  );
  assert.equal(catalogOnlyBadge({ recordings: [] }), "Catalog only");
  assert.equal(catalogOnlyBadge({ recordings: [{ station: "S12" }] }), "");
});

test("Apollo station inspect titles stay public and specific", () => {
  assert.equal(stationInspectTitle("S12"), "Apollo 12 Passive Seismic Station (S12)");
  assert.equal(stationInspectTitle("S16"), "Apollo 16 Passive Seismic Station (S16)");
});

test("screen-space label culling keeps the higher-priority South Pole label", () => {
  const keep = cullOverlappingLabels([
    { id: "mission-artemis", x: 10, y: 10, w: 70, h: 14, priority: labelPriority({ kind: "mission" }) },
    { id: "craft-danuri", x: 18, y: 12, w: 54, h: 14, priority: labelPriority({ kind: "craft" }) },
    { id: "station-S12", x: 200, y: 40, w: 28, h: 14, priority: labelPriority({ kind: "station" }) },
    { id: "mission-apollo12", x: 206, y: 42, w: 64, h: 14, priority: labelPriority({ kind: "mission" }) },
  ]);
  assert.equal(keep.has("craft-danuri"), true);
  assert.equal(keep.has("mission-artemis"), false);
  assert.equal(keep.has("station-S12"), true);
  assert.equal(keep.has("mission-apollo12"), false);
});

test("portrait cameras pull back far enough to frame the full Moon disk", () => {
  const desktop = fullMoonCameraDistance(1280 / 800);
  const mobile = fullMoonCameraDistance(390 / 844);
  assert.ok(desktop >= 2.55);
  assert.ok(mobile > desktop);
  assert.ok(mobile > 5);
  assert.equal(orbitMinDistance(true), 1.42);
  assert.ok(orbitMinDistance(true, true) > 1.2);
  assert.equal(orbitMinDistance(false), 1.12);
  assert.ok(eventFlyDistance(true) > eventFlyDistance(false));
  assert.ok(eventFlyDistance(true) >= 2.7);
});

test("T-Δ axis auto-scales to station distances unless Full 180° is on", () => {
  assert.equal(travelDeltaMax([12, 22], false), 40);
  assert.equal(travelDeltaMax([48], false), 63);
  assert.equal(travelDeltaMax([48], true), 180);
  assert.deepEqual(staggerLabelOffsets([10, 18, 80]), [0, 1, 0]);
});

test("live badge and tour stop 1 use public ephemeris language", () => {
  const live = liveBadgeCopy(new Date("2026-12-24T12:00:00Z"), new Date("2026-12-24T12:00:00Z"));
  assert.equal(live.long, "Live · JPL Horizons");
  const tour = data("tour.json");
  assert.match(tour[0].caption, /JPL Horizons/);
  assert.doesNotMatch(tour[0].caption, /astronomy-engine/);
  const provenance = data("provenance.json");
  assert.doesNotMatch(provenance.purpose, /Byron Kelly|post-MVP|requested by/i);
});

test("orbiter speed is derived from Horizons state-vector samples", () => {
  const craft = {
    key: "lro",
    id: "-85",
    name: "LRO",
    agency: "NASA",
    color: "#fff",
    stepS: 120,
    tStart: 0,
    tEnd: 240,
    altKmMin: 80,
    altKmMax: 90,
    samples: [
      { x: 1800, y: 0, z: 0 },
      { x: 1800, y: 192, z: 0 },
      { x: 1800, y: 384, z: 0 },
    ],
  };
  const speed = craftSpeedKmS(craft, 120);
  assert.ok(speed != null);
  assert.ok(Math.abs(speed - 1.6) < 1e-6);
  assert.match(formatCraftTelemetry(87.4, speed), /87 km · 1.60 km\/s/);
});
