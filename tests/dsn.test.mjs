import test from "node:test";
import assert from "node:assert/strict";
import { summarizeDsnXml } from "../src/dsn.ts";

const sample = `
<dsn>
  <station name="mdscc" friendlyName="Madrid" timeUTC="1" timeZoneOffset="0"/>
  <dish name="DSS65" azimuthAngle="137" elevationAngle="73" windSpeed="2" isMSPA="false" isArray="false" isDDOR="false" activity="Spacecraft Telemetry, Tracking, and Command">
    <upSignal active="true" signalType="data" dataRate="0" frequency="0" band="S" power="0.2" spacecraft="KPLO" spacecraftID="-155"/>
    <downSignal active="true" signalType="data" dataRate="8192" frequency="0" band="S" power="-100" spacecraft="KPLO" spacecraftID="-155"/>
    <downSignal active="true" signalType="data" dataRate="8500000" frequency="0" band="X" power="-86" spacecraft="KPLO" spacecraftID="-155"/>
    <target name="KPLO" id="155" uplegRange="-1" downlegRange="-1" rtlt="-1"/>
  </dish>
  <dish name="DSS63" azimuthAngle="92" elevationAngle="23" windSpeed="2" isMSPA="false" isArray="false" isDDOR="false" activity="Spacecraft Telemetry, Tracking, and Command">
    <upSignal active="true" signalType="data" dataRate="0" frequency="0" band="X" power="18" spacecraft="JNO" spacecraftID="-61"/>
    <downSignal active="true" signalType="data" dataRate="152800" frequency="0" band="X" power="-130" spacecraft="JNO" spacecraftID="-61"/>
    <target name="JNO" id="61" uplegRange="-1" downlegRange="-1" rtlt="-1"/>
  </dish>
</dsn>
`;

test("DSN summary names the lunar spacecraft, dish, station, and signal state", () => {
  const text = summarizeDsnXml(sample);
  assert.match(text, /Danuri \(Korea Pathfinder Lunar Orbiter\)/);
  assert.match(text, /KPLO/);
  assert.match(text, /DSS65/);
  assert.match(text, /Madrid/);
  assert.match(text, /downlink active/);
  assert.match(text, /8\.5 Mb\/s/);
  assert.match(text, /8\.2 kb\/s/);
  assert.doesNotMatch(text, /a lunar spacecraft name appears/);
  assert.doesNotMatch(text, /JNO/);
});

test("DSN summary stays idle when no lunar craft is present", () => {
  const text = summarizeDsnXml(`
    <dsn>
      <station name="gdscc" friendlyName="Goldstone"/>
      <dish name="DSS26">
        <downSignal active="true" signalType="data" dataRate="2500000" frequency="0" band="S" power="-110" spacecraft="MMS1" spacecraftID="-108"/>
        <target name="MMS1" id="108"/>
      </dish>
    </dsn>
  `);
  assert.match(text, /No lunar spacecraft appears in the live DSN Now feed right now/);
  assert.doesNotMatch(text, /MMS1/);
});

test("verified DSN config names the six lunar target codes and ignores CH2", async () => {
  const { readFileSync } = await import("node:fs");
  const { dirname, join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const raw = JSON.parse(readFileSync(join(root, "public/data/dsn_config.json"), "utf8"));
  const config = {
    endpoint: raw.endpoint,
    pollIntervalS: raw.poll_interval_s,
    idleMessage: raw.idle_message,
    activeMessageTemplate: raw.active_message_template,
    targets: Object.fromEntries(
      Object.entries(raw.lunar_targets).map(([code, target]) => [code, { code, name: target.name, agency: target.agency }]),
    ),
  };
  assert.deepEqual(Object.keys(config.targets).sort(), ["CAPS", "CH2O", "KPLO", "LRO", "THB", "THC"]);
  const idle = summarizeDsnXml("<dsn><timestamp>1798068236000</timestamp></dsn>", config);
  assert.equal(idle.startsWith(`DSN: ${raw.idle_message}`), true);
  const artemis = summarizeDsnXml(
    `<dsn>
      <station name="gdscc" friendlyName="Goldstone"/>
      <dish name="DSS24">
        <downSignal active="true" signalType="data" dataRate="2000" frequency="0" band="S" power="-120" spacecraft="THB" spacecraftID="-192"/>
        <target name="THB" id="192"/>
      </dish>
      <dish name="DSS26">
        <target name="CH2" id="152"/>
      </dish>
    </dsn>`,
    config,
  );
  assert.match(artemis, /ARTEMIS P1 \(THEMIS-B\)/);
  assert.match(artemis, /THB/);
  assert.match(artemis, /DSS24/);
  assert.match(artemis, /Goldstone/);
  assert.match(artemis, /S-band/);
  assert.match(artemis, /2(\.0)? kb\/s/);
  assert.doesNotMatch(artemis, /Queqiao/);
  assert.doesNotMatch(artemis, /CH2[^O]/);
});
