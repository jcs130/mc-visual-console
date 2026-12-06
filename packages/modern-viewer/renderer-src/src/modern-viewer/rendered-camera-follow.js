/** Read the displayed entity root, never an animated head, name tag or camera. */
export function renderedEntityPosition(world, id) {
  if(id===undefined || id===null)return null;
  const root=world?.entities?.entities?.[String(id)];
  if(!root)return null;
  const position=world.sceneOrigin?.getWorldPosition(root);
  return position && ['x','y','z'].every(k=>Number.isFinite(position[k])) ? position : null;
}

/** The renderer advances entity tweens before world.render. Follow afterwards,
 * before scene-origin rebasing, culling and drawing, using that very frame. */
export function installRenderedCameraFollow(world, update, targetId = () => null) {
  const original=world.render;
  function render(...args) {
    // Inset/overview passes supply their own camera pose and shader origin.
    // Following the live avatar here would replace that pose before drawing.
    if(world.camera?.userData?.offscreenTerrain!==true) {
      // Hull tweens have advanced, but entities.render normally seats passengers
      // only AFTER the camera and culling pass. Follow this frame's exact seat,
      // including turning, multi-seat offsets and scene-origin rebasing. Reuse
      // native placement (idempotent), never integrate a separate camera path.
      const target=world.entities?.entities?.[targetId()];
      if(target?.userData?._passengerVehicleId!=null || target?.userData?._boatPassengerVehicleId!=null)
        world.entities.updateVehiclePassengerPositions?.();
      update();
    }
    return original.apply(this,args);
  }
  world.render=render;
  return ()=>{if(world.render===render)world.render=original;};
}
