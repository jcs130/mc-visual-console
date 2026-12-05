// minecraft-renderer 0.1.96 owns the hull's local -π/2 yaw, both paddle
// pivots and the animation clock. Send targets, never another rotation/tween.
// Both entity and entityMoved apply these hints before the next render frame.
export function withBoatRenderHints(entity) {
  const name = entity?.name;
  if (typeof name !== "string" || !/^(?:minecraft:)?(?:[a-z0-9_]+_)?(?:boat|raft)$/.test(name)) return entity;

  const hints = { ...entity.renderHints, passengerLayout: "boat" };
  if (Array.isArray(entity.passengerIds)) {
    // Seat order matters. An explicit [] also releases the old anchor.
    hints.passengerIds = [...new Set(entity.passengerIds.filter(id =>
      Number.isSafeInteger(id) && id >= 0 && id !== Number(entity.id)
    ))];
  }
  // Missing fields on a movement delta preserve upstream hints. An explicit
  // null clears stale activity. Drifting on a current is no evidence of rowing.
  if (Object.hasOwn(entity, "paddleLeft")) hints.boatPaddleLeft = entity.paddleLeft === true;
  if (Object.hasOwn(entity, "paddleRight")) hints.boatPaddleRight = entity.paddleRight === true;

  // This is a depth-only water mask inside the hull. It would cut holes in
  // submerged scenery or a raft. A passenger alone does not imply water.
  const wet = entity.inWater ?? entity.isInWater;
  const submerged = entity.submerged === true || entity.underWater === true || entity.isUnderWater === true;
  const requested = entity.boatWaterPatchVisible ?? wet ?? hints.boatWaterPatchVisible;
  hints.boatWaterPatchVisible = !name.endsWith("raft") && !submerged && requested === true;
  return { ...entity, renderHints: hints };
}
