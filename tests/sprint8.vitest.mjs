import { describe, expect, it } from "vitest";
import { predictArrivals } from "../src/geophysics/interior.ts";
import { travelTimeAtDelta, travelTimeCurve } from "../src/geophysics/travelTime.ts";

describe("Tau-p travel-time calculator", () => {
  it("increases with distance and keeps S behind P", () => {
    const deltas = [4, 8, 16, 24, 36, 50, 70, 90, 120];
    let prevP = 0;
    let prevS = 0;
    for (const delta of deltas) {
      const p = travelTimeAtDelta(delta, "P", 0);
      const s = travelTimeAtDelta(delta, "S", 0);
      expect(p).not.toBeNull();
      expect(s).not.toBeNull();
      expect(p).toBeGreaterThan(prevP);
      expect(s).toBeGreaterThan(prevS);
      expect(s).toBeGreaterThan(p);
      prevP = p;
      prevS = s;
    }
  });

  it("covers 0–180° and stays close to spherical ray tracing at regional Δ", () => {
    const pCurve = travelTimeCurve("P", 0, 5);
    const sCurve = travelTimeCurve("S", 0, 5);
    expect(pCurve.samples[0].deltaDeg).toBe(0);
    expect(pCurve.samples[pCurve.samples.length - 1].deltaDeg).toBe(180);
    expect(pCurve.samples.filter((sample) => sample.timeS == null)).toHaveLength(0);
    expect(sCurve.samples.some((sample) => sample.deltaDeg === 180 && sample.timeS != null)).toBe(true);
    const pred = predictArrivals(-8.09, 333.98, 0, -3.01084, 336.5754);
    const tauP = travelTimeAtDelta(pred.deltaDeg, "P", 0);
    const tauS = travelTimeAtDelta(pred.deltaDeg, "S", 0);
    expect(tauP).not.toBeNull();
    expect(pred.pTimeS).not.toBeNull();
    expect(Math.abs(tauP - pred.pTimeS)).toBeLessThan(6);
    expect(tauS).not.toBeNull();
    expect(pred.sTimeS).not.toBeNull();
    expect(Math.abs(tauS - pred.sTimeS)).toBeLessThan(8);
  });
});
