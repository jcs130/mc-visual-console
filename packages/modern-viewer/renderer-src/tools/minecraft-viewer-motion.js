/** Smooth remote camera samples in every view without changing game state. */
let cortiCameraState = null;
let cortiCameraFrame = 0;

function cortiAngleDelta(target, current) {
  return Math.atan2(Math.sin(target - current), Math.cos(target - current));
}

function cortiCameraResetTimeline(state, anchor, target, now) {
  state.samples = [
    { x: anchor.x, y: anchor.y, z: anchor.z, at: now - state.delayMs },
    { x: target.x, y: target.y, z: target.z, at: now },
  ];
  state.playbackAt = now - state.delayMs;
  state.frameAt = now;
}

function cortiCameraSampleTimeline(state, now) {
  const rows = state.samples;
  if (!rows.length || !Number.isFinite(now)) return null;
  const desired = now - state.delayMs;
  if (state.frameAt === null) state.playbackAt = desired;
  else {
    const dt = Math.max(0, now - state.frameAt);
    if (dt > 0) {
      const error = desired - (state.playbackAt + dt);
      state.playbackAt += dt * (1 + Math.max(-0.2, Math.min(0.1, error / 250)));
    }
  }
  state.frameAt = now;
  const time = state.playbackAt = Math.min(state.playbackAt, rows[rows.length - 1].at);
  while (rows.length > 2 && rows[1].at <= time) rows.shift();
  const a = rows[0], b = rows[1] ?? a;
  const t = b.at > a.at ? Math.max(0, Math.min(1, (time - a.at) / (b.at - a.at))) : 1;
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

function cortiCameraPose(packet, instant) {
  const now = performance.now();
  const target = packet.pos;
  const targetKey = packet.cameraTarget ?? (isFirstPersonView ? "first" : "observer");
  let state = cortiCameraState;
  const lastSample = state?.samples?.[state.samples.length - 1];
  const distance = lastSample ? Math.hypot(target.x - lastSample.x, target.y - lastSample.y, target.z - lastSample.z) : 0;
  if (!state || instant || packet.teleport || state.targetKey !== targetKey || distance > 4) {
    const delayMs = state && state.targetKey === targetKey ? state.delayMs : 80;
    state = {
      minDelayMs: 80,
      maxDelayMs: 160,
      delayMs,
      samples: [],
      arrivalGaps: state && state.targetKey === targetKey ? state.arrivalGaps : [],
      playbackAt: null,
      frameAt: null,
      yaw: packet.yaw,
      pitch: packet.pitch,
      rotAt: now,
      targetKey,
    };
    cortiCameraResetTimeline(state, target, target, now);
    cortiCameraState = state;
    return { pos: target, yaw: packet.yaw, pitch: packet.pitch, settled: true };
  }

  const changedPos = target.x !== lastSample.x || target.y !== lastSample.y || target.z !== lastSample.z;
  if (changedPos) {
    const gap = now - lastSample.at;
    if (gap > 0 && gap <= 500) {
      state.arrivalGaps.push(gap);
      if (state.arrivalGaps.length > 24) state.arrivalGaps.shift();
      const sorted = [...state.arrivalGaps].sort((a, b) => a - b);
      const p90 = sorted[Math.floor((sorted.length - 1) * 0.9)] ?? 50;
      state.delayMs = Math.max(state.minDelayMs, Math.min(state.maxDelayMs, p90 + 25));
    }
    if (gap > Math.max(500, state.delayMs * 3)) {
      const displayed = cortiCameraSampleTimeline(state, now) ?? lastSample;
      cortiCameraResetTimeline(state, displayed, target, now);
    } else {
      if (lastSample.at === now) state.samples.pop();
      state.samples.push({ x: target.x, y: target.y, z: target.z, at: now });
      if (state.samples.length > 32) state.samples.splice(0, state.samples.length - 32);
    }
  }

  const pos = cortiCameraSampleTimeline(state, now) ?? target;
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

  const newest = state.samples[state.samples.length - 1];
  const posSettled = state.playbackAt >= newest.at - 0.5
    && Math.hypot(target.x - pos.x, target.y - pos.y, target.z - pos.z) < 0.004;
  const rotSettled = Math.abs(cortiAngleDelta(packet.yaw, state.yaw)) < 0.003
    && Math.abs(packet.pitch - state.pitch) < 0.003;
  if (rotSettled) {
    state.yaw = packet.yaw;
    state.pitch = packet.pitch;
  }
  const settled = posSettled && rotSettled;
  return { pos: new Vec3(pos.x, pos.y, pos.z), yaw: state.yaw, pitch: state.pitch, settled };
}

function scheduleCortiCameraFrame() {
  if (cortiCameraFrame || document.hidden) return;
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
