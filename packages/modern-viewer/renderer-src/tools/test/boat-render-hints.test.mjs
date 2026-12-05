import assert from "node:assert/strict";
import test from "node:test";
import { withBoatRenderHints } from "../../src/modern-viewer/boat-render-hints.js";

test("boat projection preserves world yaw, position, seat order and independent oars", () => {
  const source = Object.freeze({
    id: 12, name: "spruce_boat", yaw: Math.PI / 2, position: { x: 1, y: 63, z: -9 },
    passengerIds: Object.freeze([31, 0, 31, 12, -1, "13", NaN]), paddleLeft: true, paddleRight: false,
    renderHints: Object.freeze({ unrelated: true })
  });
  const result = withBoatRenderHints(source);
  assert.equal(result.position, source.position);
  assert.equal(result.yaw, source.yaw);
  assert.deepEqual(result.renderHints, {
    unrelated: true, passengerLayout: "boat", passengerIds: [31, 0],
    boatPaddleLeft: true, boatPaddleRight: false, boatWaterPatchVisible: false
  });
  assert.deepEqual(withBoatRenderHints(result), result);
});

test("a dismount clears native anchors and null paddles reset both targets even while drifting", () => {
  const renderHints = { passengerIds: [11], boatPaddleLeft: true, boatPaddleRight: true };
  const partial = withBoatRenderHints({ name: "boat", renderHints, paddleRight: false });
  assert.deepEqual(partial.renderHints.passengerIds, [11]);
  assert.equal(partial.renderHints.boatPaddleLeft, true);
  assert.equal(partial.renderHints.boatPaddleRight, false);
  const stopped = withBoatRenderHints({
    name: "oak_chest_boat", renderHints, passengerIds: [], paddleLeft: null, paddleRight: null,
    velocity: { x: 1, y: 0, z: 1 }
  });
  assert.deepEqual(stopped.renderHints.passengerIds, []);
  assert.equal(stopped.renderHints.boatPaddleLeft, false);
  assert.equal(stopped.renderHints.boatPaddleRight, false);
  assert.equal(Object.hasOwn(stopped.renderHints, "localVehicle"), false);
});

test("water depth mask follows surface evidence and never cuts through rafts or submerged boats", () => {
  const mask = props => withBoatRenderHints({ name: "chest_boat", ...props }).renderHints.boatWaterPatchVisible;
  assert.equal(mask({ passengerIds: [5] }), false);
  assert.equal(mask({ inWater: true }), true);
  assert.equal(mask({ isInWater: true, submerged: true }), false);
  assert.equal(mask({ inWater: true, boatWaterPatchVisible: false }), false);
  assert.equal(mask({ inWater: false, renderHints: { boatWaterPatchVisible: true } }), false);
  for (const name of ["bamboo_raft", "minecraft:bamboo_chest_raft"]) {
    const { renderHints } = withBoatRenderHints({ name, inWater: true, paddleRight: true });
    assert.equal(renderHints.boatWaterPatchVisible, false);
    assert.equal(renderHints.boatPaddleRight, true);
  }
});

test("unrelated entities and missing data pass through unchanged", () => {
  for (const entity of [null, {}, { name: "player" }, { name: "minecart", passengerIds: [2] }]) {
    assert.equal(withBoatRenderHints(entity), entity);
  }
});
