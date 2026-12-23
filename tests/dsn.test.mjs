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
  assert.match(text, /Danuri \(KPLO\)/);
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
  assert.equal(text, "DSN: idle for lunar craft (no lunar downlink in the current XML).");
});
