/** Advance a frame deadline using the RAF timestamp, not the callback's CPU
 * start time. Small vsync quantization must not discard a full display frame. */
export function nextRenderClock(now,previous,limit) {
  if(!Number.isFinite(now))return null;
  if(!Number.isFinite(previous))return now;
  if(!(limit>0))return now;
  const interval=1000/limit,elapsed=now-previous,tolerance=Math.min(.75,interval*.05);
  if(elapsed<interval-tolerance)return null;
  return previous+Math.max(1,Math.floor((elapsed+tolerance)/interval))*interval;
}

// One presentation time for the entire draw. A slow update earlier in the
// frame must not move later entities (or the camera) further down the track.
let frameAt;
export function renderSampleTime() {
  return frameAt ?? performance.now();
}
export function renderAtTime(renderer, resized, at) {
  const previous = frameAt;
  frameAt = Number.isFinite(at) ? at : performance.now();
  try {
    return renderer.frameRender(resized);
  } finally {
    frameAt = previous;
  }
}
