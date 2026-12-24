import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dataPath = (rel) => join(root, "public/data", rel);
const data = (rel) => JSON.parse(readFileSync(dataPath(rel), "utf8"));

test("Kaguya LRS ships two historic 2008 mare tracks with image bounds", () => {
  const lrs = data("radar/kaguya_lrs.json");
  assert.equal(lrs.schema, "live-moon/radar/kaguya-lrs/v1");
  assert.equal(lrs.instrument.center_frequency_mhz, 5);
  assert.equal(lrs.depth.eps_r_assumed, 4);
  assert.equal(lrs.tracks.length, 2);
  const crisium = lrs.tracks.find((t) => t.id === "crisium");
  const serenitatis = lrs.tracks.find((t) => t.id === "serenitatis");
  assert.ok(crisium && serenitatis);
  assert.equal(crisium.region, "Mare Crisium");
  assert.equal(serenitatis.region, "Mare Serenitatis");
  assert.ok(crisium.displayed_segment.length_km > 1150 && crisium.displayed_segment.length_km < 1160);
  assert.ok(serenitatis.displayed_segment.length_km > 1270 && serenitatis.displayed_segment.length_km < 1280);
  assert.equal(crisium.ground_track[0].length, 3);
  assert.ok(crisium.ground_track.length > 1000);
  assert.ok(serenitatis.ground_track.length > 1000);
  assert.equal(crisium.images.texture.file, "kaguya_lrs_radargram.webp");
  assert.ok(existsSync(dataPath("radar/kaguya_lrs_radargram.webp")));
  assert.ok(existsSync(dataPath("radar/kaguya_lrs_radargram_panel.webp")));
});

test("DSN config records the six verified lunar target codes", () => {
  const cfg = data("dsn_config.json");
  assert.equal(cfg.schema, "live-moon/dsn-config/v1");
  assert.equal(cfg.endpoint, "https://eyes.nasa.gov/dsn/data/dsn.xml");
  assert.equal(cfg.cors_verified, true);
  assert.deepEqual(Object.keys(cfg.lunar_targets).sort(), ["CAPS", "CH2O", "KPLO", "LRO", "THB", "THC"]);
  assert.match(cfg.idle_message, /No lunar spacecraft appears in the live DSN Now feed/);
});

test("provenance manifest covers 12 families and 200+ checksums", () => {
  const prov = data("provenance.json");
  assert.equal(prov.schema, "live-moon/provenance/v1");
  assert.equal(prov.datasets.length, 12);
  const statuses = new Set(prov.datasets.map((d) => d.status));
  for (const status of ["live", "near-live", "historic", "static"]) {
    assert.ok(statuses.has(status), status);
  }
  const raw = prov.datasets.reduce((n, d) => n + d.raw_files.length, 0);
  const shipped = prov.datasets.reduce((n, d) => n + d.shipped_files.length, 0);
  const other = prov.other_shipped_files.files.length;
  assert.ok(raw + shipped + other >= 200, `checksums ${raw + shipped + other}`);
  const lola = prov.datasets.find((d) => d.id === "lola_elevation");
  assert.ok(lola.verification_checks.some((c) => String(c).includes("-5922.5")));
  const horizons = prov.datasets.find((d) => d.id === "spacecraft_ephemeris");
  assert.ok(horizons.verification_checks.some((c) => String(c).includes("7 m")));
  const kaguya = prov.datasets.find((d) => d.id === "kaguya_lrs");
  for (const file of kaguya.shipped_files) {
    const buf = readFileSync(join(root, file.path));
    assert.equal(buf.length, file.bytes);
    assert.equal(createHash("sha256").update(buf).digest("hex"), file.sha256);
  }
});

test("tour remains seven stops and still keys the Chang'e-4 radar id", () => {
  const tour = data("tour.json");
  assert.equal(tour.length, 7);
  assert.equal(tour[5].radar_id, "ce4_lpr");
});
