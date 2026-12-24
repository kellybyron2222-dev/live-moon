import test from "node:test";
import assert from "node:assert/strict";
import { catalogArrival } from "../src/geophysics/arrivals.ts";
import { curtainMantleFloor, curtainRadii, CURTAIN_CRUST_EXAGGERATION, CURTAIN_TOPO_EXAGGERATION } from "../src/geophysics/curtain.ts";
import { seismicCsvFilename, serializeSeismicCsv, SEISMIC_CSV_COLUMNS } from "../src/export/seismicCsv.ts";
import { KEYBOARD_SHORTCUTS } from "../src/ui/shortcuts.ts";

test("Nakamura catalog pick for Apollo 14 S-IVB at S12 is 35.7 s", () => {
  const pick = catalogArrival("a14_sivb", "S12");
  assert.ok(pick);
  assert.equal(pick.pS, 35.7);
  assert.match(pick.source, /Nakamura/);
});

test("seismic CSV uses time_s,amplitude and cites Apollo PSE / EarthScope", () => {
  const csv = serializeSeismicCsv(
    {
      eventId: "a14_sivb",
      eventLabel: "Apollo 14 S-IVB impact",
      station: "S12",
      channel: "MHZ",
      sampleRateHz: 6.625,
      startUtc: "1971-02-04T07:35:55.461Z",
      eventUtc: "1971-02-04T07:40:55.400Z",
      durationS: 10,
      speedup: 200,
      eventOffsetS: 300,
      tOffsetsS: [1.81, 2.87],
      samples: [0.0018, -0.0001],
      units: "normalised",
      source: "EarthScope FDSN dataselect, network XA (Apollo PSE), DOI 10.7914/SN/XA_1969",
      historic: true,
      audioDurationS: 19.5,
    },
    {
      eventId: "a14_sivb",
      eventName: "Apollo 14 S-IVB impact",
      station: "S12",
      channel: "MHZ",
      originUtc: "1971-02-04T07:40:55.400Z",
      startUtc: "1971-02-04T07:35:55.461Z",
      sampleRateHz: 6.625,
      source: "EarthScope FDSN dataselect, network XA (Apollo PSE), DOI 10.7914/SN/XA_1969",
    },
  );
  const lines = csv.trimEnd().split("\n");
  assert.equal(SEISMIC_CSV_COLUMNS.join(","), "time_s,amplitude");
  assert.match(csv, /Apollo PSE/);
  assert.match(csv, /EarthScope/);
  assert.match(csv, /10.7914\/SN\/XA_1969/);
  const header = lines.find((line) => !line.startsWith("#"));
  assert.equal(header, "time_s,amplitude");
  assert.equal(lines.at(-1), "2.8700,-0.000100");
  assert.equal(seismicCsvFilename("a14_sivb", "S12"), "live-moon-seismic-a14_sivb-S12.csv");
});

test("curtain radii follow exaggerated LOLA topography and Wieczorek Moho", () => {
  const highland = curtainRadii({ elevationKm: 2, crustKm: 40, mohoDepthKm: 40 });
  const imbrium = curtainRadii({ elevationKm: -2.3, crustKm: 10, mohoDepthKm: 10 });
  assert.ok(highland.surface > imbrium.surface);
  assert.ok(imbrium.moho > highland.moho - 0.001 || imbrium.surface - imbrium.moho < highland.surface - highland.moho);
  assert.ok(highland.surface - highland.moho > imbrium.surface - imbrium.moho);
  assert.ok(CURTAIN_TOPO_EXAGGERATION > 1);
  assert.ok(CURTAIN_CRUST_EXAGGERATION > 1);
  assert.ok(highland.mantle < highland.moho);
  const floor = curtainMantleFloor([
    { elevationKm: 2, crustKm: 40, mohoDepthKm: 40 },
    { elevationKm: -2.3, crustKm: 10, mohoDepthKm: 10 },
  ]);
  assert.ok(floor < highland.moho);
  assert.ok(floor < imbrium.moho);
});

test("keyboard shortcut catalog includes presentation mode", () => {
  assert.ok(KEYBOARD_SHORTCUTS.some((row) => row.keys === "H"));
});
