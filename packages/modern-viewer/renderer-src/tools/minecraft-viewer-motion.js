/** The live camera consumes the same presentation clock as entity movement. */
import { EntityPositionTimeline as CortiCameraTrack } from "./entity-position-timeline.js";
import { renderSampleTime as cortiFrameTime } from "./render-clock.js";
let cortiCameraState = null;
let cortiCameraFrame = 0;
let cortiCameraOnRender = false, cortiCameraPending = false, cortiCameraDrawing = false;

function cortiAngleDelta(target, current) {
  return Math.atan2(Math.sin(target - current), Math.cos(target - current));
}

// A separate RAF samples before or after the renderer depending on registration
// order and stops entirely in background capture. Draw only on real frames;
// capture cameras, camera teleports and direct operator control stay immediate.
function installCortiFirstPersonFollow(world) {
  if (!world?.render || cortiCameraOnRender || isPhotoView) return;
  cortiCameraOnRender = true;
  const render = world.render;
  world.render = function (...args) {
    if (cortiCameraPending && world.camera?.userData?.offscreenTerrain !== true && rendererReady && latestPosition) {
      cortiCameraPending = false;
      if (manualControlActive) cortiCameraState = null;
      else {
        cortiCameraDrawing = true;
        try { applyPosition(false, true); }
        finally { cortiCameraDrawing = false; }
      }
    }
    return render.apply(this, args);
  };
}

function cortiCameraPose(packet, instant) {
  const now = cortiCameraDrawing ? cortiFrameTime() : performance.now();
  const target = packet.pos;
  const targetKey = packet.cameraTarget ?? (isFirstPersonView ? "first" : "observer");
  let state = cortiCameraState;
  const track = state?.track;
  const last = track?.samples.at(-1);
  const manual = typeof manualControlActive !== 'undefined' && manualControlActive;
  const snap = !last || instant || manual || packet.teleport || state.targetKey !== targetKey
    || Math.hypot(target.x - last.x, target.y - last.y, target.z - last.z) > 4;
  if (snap) {
    const timeline = new CortiCameraTrack(80, { maxDelayMs: 160, reserveMs: 25 });
    timeline.push(target, now, { instant: true });
    const pose = { pos: target, yaw: packet.yaw, pitch: packet.pitch, settled: true };
    cortiCameraPending = false;
    cortiCameraState = manual ? null : { track: timeline, yaw: packet.yaw, pitch: packet.pitch, rotAt: now, targetKey, pose };
    return pose;
  }
  if (!cortiCameraDrawing) {
    track.push(target, now, { from: state.pose.pos });
    if (cortiCameraOnRender) {
      // Socket events can arrive in the middle of a slow frame. Keep the
      // previous display pose until the actual frame samples the new packet.
      return { ...state.pose, settled: false, defer: true };
    }
  }
  const pos = track.sample(now) ?? target;
  const rotElapsedMs = now - state.rotAt;
  if (rotElapsedMs > 0) {
    const dt = Math.min(0.05, Math.max(0.001, rotElapsedMs / 1000));
    const rotationAlpha = 1 - Math.exp(-dt / 0.085);
    const yawDelta = cortiAngleDelta(packet.yaw, state.yaw);
    const pitchDelta = packet.pitch - state.pitch;
    state.yaw += Math.sign(yawDelta) * Math.min(Math.abs(yawDelta) * rotationAlpha, 6.5 * dt);
    state.pitch += Math.sign(pitchDelta) * Math.min(Math.abs(pitchDelta) * rotationAlpha, 5.0 * dt);
    state.rotAt = now;
  }

  const newest = track.samples.at(-1);
  const posSettled = track.playbackAt >= newest.at - 0.5
    && Math.hypot(target.x - pos.x, target.y - pos.y, target.z - pos.z) < 0.004;
  const rotSettled = Math.abs(cortiAngleDelta(packet.yaw, state.yaw)) < 0.003
    && Math.abs(packet.pitch - state.pitch) < 0.003;
  if (rotSettled) {
    state.yaw = packet.yaw;
    state.pitch = packet.pitch;
  }
  const settled = posSettled && rotSettled;
  state.pose = { pos: new Vec3(pos.x, pos.y, pos.z), yaw: state.yaw, pitch: state.pitch, settled };
  return state.pose;
}

function scheduleCortiCameraFrame() {
  if (cortiCameraOnRender) { cortiCameraPending = true; return; }
  if (cortiCameraFrame) return;
  cortiCameraFrame = requestAnimationFrame(() => {
    cortiCameraFrame = 0;
    if (rendererReady && latestPosition) applyPosition(false, true);
  });
}

function cortiApplyDigProgress(packet) {
  const state = viewer?.playerState?.reactive;
  if (!state || !packet) return;
  if (packet.stage === null) {
    state.diggingBlock = undefined;
    return;
  }
  const { x, y, z, stage, mergedShape } = packet;
  if (![x, y, z, stage].every(Number.isInteger) || stage < 0 || stage > 9) return;
  const shape = mergedShape;
  if (!shape || ![shape.position?.x, shape.position?.y, shape.position?.z,
    shape.width, shape.height, shape.depth].every(Number.isFinite)) return;
  state.diggingBlock = { x, y, z, stage, mergedShape: shape };
}
