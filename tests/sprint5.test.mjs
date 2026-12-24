import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  LIVE_BADGE_EPSILON_S,
  advancePlay,
  clampToWindow,
  isTimeScrubMode,
  liveBadgeCopy,
  parseEphemWindow,
  sliderFromTime,
  stepByMs,
  timeFromSlider,
} from "../src/ui/timeScrubber.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const data = (rel) => JSON.parse(readFileSync(join(root, "public/data", rel), "utf8"));

const REQUIRED_IDS = [
  "apollo11",
  "apollo12",
  "apollo14",
  "apollo15",
  "apollo16",
  "apollo17",
  "change3",
  "change4",
  "change5",
  "change6",
  "chandrayaan3",
  "slim",
  "im1",
  "blueghost1",
  "fss",
  "artemis3",
];

test("time scrubber clamps to the shipped Horizons window", () => {
  const ephem = data("ephem/spacecraft.json");
  const window = parseEphemWindow(ephem.window_utc);
  assert.ok(window);
  assert.equal(clampToWindow(window.startMs - 86_400_000, window), window.startMs);
  assert.equal(clampToWindow(window.endMs + 3_600_000, window), window.endMs);
  const mid = (window.startMs + window.endMs) / 2;
  assert.equal(clampToWindow(mid, window), mid);
  assert.equal(stepByMs(window.startMs, -3_600_000, window), window.startMs);
  assert.equal(stepByMs(window.endMs, 86_400_000, window), window.endMs);
  const sliderMid = timeFromSlider(500, window);
  assert.ok(Math.abs(sliderMid - mid) < 2);
  assert.equal(sliderFromTime(window.startMs, window), 0);
  assert.equal(sliderFromTime(window.endMs, window), 1000);
});

test("live badge stays LIVE within 60 s and flips to TIME-SCRUB beyond that", () => {
  assert.equal(LIVE_BADGE_EPSILON_S, 60);
  const now = new Date("2026-12-24T12:00:00Z");
  const near = new Date(now.getTime() + 45_000);
  const far = new Date("2026-12-26T08:30:00Z");
  assert.equal(isTimeScrubMode(near.getTime(), now.getTime()), false);
  assert.equal(isTimeScrubMode(far.getTime(), now.getTime()), true);
  const live = liveBadgeCopy(near, now);
  assert.equal(live.scrub, false);
  assert.equal(live.short, "Live");
  const scrub = liveBadgeCopy(far, now);
  assert.equal(scrub.scrub, true);
  assert.equal(scrub.short, "TIME-SCRUB");
  assert.equal(scrub.long, "TIME-SCRUB · 2026-12-26T08:30:00Z");
  const snap = liveBadgeCopy(now, now);
  assert.equal(snap.scrub, false);
  assert.match(snap.long, /^Live/);
});

test("play advance uses selectable speeds and stops at the window end", () => {
  const window = { startMs: 0, endMs: 10_000 };
  const live = advancePlay(1000, 500, 1, window);
  assert.equal(live.ms, 1500);
  assert.equal(live.hitEnd, false);
  const hourPerSec = advancePlay(0, 1000, 3600, window);
  assert.equal(hourPerSec.ms, 10_000);
  assert.equal(hourPerSec.hitEnd, true);
  const day = advancePlay(0, 1000, 86400, window);
  assert.equal(day.hitEnd, true);
});

test("missions.json schema and selenographic coordinates match the repo convention", () => {
  const file = data("missions.json");
  assert.equal(file.schema, "live-moon/missions/v1");
  assert.match(file.longitude_convention, /0–360|0-360/);
  assert.equal(file.missions.length, REQUIRED_IDS.length);
  const ids = file.missions.map((m) => m.id);
  assert.deepEqual(ids, REQUIRED_IDS);
  for (const mission of file.missions) {
    assert.equal(typeof mission.name, "string");
    assert.equal(typeof mission.agency, "string");
    assert.equal(typeof mission.date, "string");
    assert.equal(typeof mission.notes, "string");
    assert.ok(mission.notes.length > 20, mission.id);
    assert.ok(mission.lat >= -90 && mission.lat <= 90, `${mission.id} lat`);
    assert.ok(mission.lon >= 0 && mission.lon < 360, `${mission.id} lon ${mission.lon}`);
  }
  const apollo11 = file.missions.find((m) => m.id === "apollo11");
  assert.ok(Math.abs(apollo11.lat - 0.67416) < 1e-5);
  assert.ok(Math.abs(apollo11.lon - 23.47314) < 1e-5);
  const ce4 = file.missions.find((m) => m.id === "change4");
  assert.equal(ce4.lat, -45.4561);
  assert.equal(ce4.lon, 177.5885);
  assert.match(ce4.notes, /500 MHz/);
  const fss = file.missions.find((m) => m.id === "fss");
  assert.equal(fss.kind, "upcoming_geophysics");
  assert.match(fss.notes, /Schrödinger|Schrodinger/);
  const apollo12 = file.missions.find((m) => m.id === "apollo12");
  assert.match(apollo12.notes, /ALSEP|PSE|S12/);
  const cy3 = file.missions.find((m) => m.id === "chandrayaan3");
  assert.match(cy3.notes, /ILSA/);
});

test("tour ships ten showcase stops covering Sprints 1–5", () => {
  const tour = data("tour.json");
  assert.equal(tour.length, 10);
  assert.equal(tour[0].id, "live_moon_terminator");
  assert.equal(tour[1].id, "orbiters_dsn");
  assert.equal(tour[2].event_id, "a14_sivb");
  assert.equal(tour[3].event_id, "dmq_1975_304_0634");
  assert.equal(tour[3].cutaway, true);
  assert.equal(tour[4].dock, "moveout");
  assert.equal(tour[5].transect_id, "imbrium");
  assert.equal(tour[6].transect_id, "orientale");
  assert.equal(tour[7].radar_id, "ce4_lpr");
  assert.equal(tour[8].kaguya_id, "crisium");
  assert.equal(tour[9].missions, true);
  assert.equal(tour[9].cutaway, true);
});
