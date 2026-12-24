import test from "node:test";
import assert from "node:assert/strict";
import {
  isTapGesture,
  nearestWithinRadius,
  rendererPixelRatio,
  TAP_MAX_DURATION_MS,
  TAP_MAX_TRAVEL_PX,
  MOBILE_PICK_RADIUS_PX,
} from "../src/ui/touchPick.ts";

test("tap gesture requires short travel and duration", () => {
  assert.equal(isTapGesture(0, 0, 40), true);
  assert.equal(isTapGesture(6, 6, 200), true);
  assert.equal(isTapGesture(TAP_MAX_TRAVEL_PX, 0, 40), false);
  assert.equal(isTapGesture(0, 0, TAP_MAX_DURATION_MS), false);
  assert.equal(isTapGesture(12, 0, 80), false);
});

test("mobile pixel ratio is capped at 1.75", () => {
  assert.equal(rendererPixelRatio(3, true), 1.75);
  assert.equal(rendererPixelRatio(1.5, true), 1.5);
  assert.equal(rendererPixelRatio(3, false), 2);
});

test("nearest screen pick uses a 26px thumb radius", () => {
  assert.equal(MOBILE_PICK_RADIUS_PX, 26);
  const hit = nearestWithinRadius(
    [
      { id: "far", x: 80, y: 80, visible: true },
      { id: "near", x: 12, y: 10, visible: true },
      { id: "hidden", x: 4, y: 4, visible: false },
    ],
    10,
    10,
    MOBILE_PICK_RADIUS_PX,
  );
  assert.equal(hit?.id, "near");
  assert.equal(
    nearestWithinRadius([{ id: "far", x: 80, y: 80, visible: true }], 10, 10, MOBILE_PICK_RADIUS_PX),
    null,
  );
});
