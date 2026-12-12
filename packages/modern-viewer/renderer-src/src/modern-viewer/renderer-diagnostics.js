// minecraft-renderer updates the debug canvases and submits a GPU query
// even with the panels hidden. Only sample complete, visible frames.
const installed = new WeakSet();
export function gateRendererDiagnostics(renderer) {
  const stats = renderer?.stats;
  if (!stats || installed.has(stats) ||
      ![stats.markStart, stats.markEnd, stats.setVisibility].every(f => typeof f === 'function')) return false;
  const { markStart, markEnd, setVisibility } = stats;
  let level, sampling = false;
  stats.setVisibility = function (next) {
    if (level === next) return;
    level = next;
    setVisibility.call(this, next);
  };
  stats.markStart = function () {
    sampling = (renderer.config?.statsVisible ?? level ?? 0) > 0;
    if (sampling) markStart.call(this);
  };
  stats.markEnd = function () {
    if (!sampling) return;
    sampling = false;
    markEnd.call(this);
  };
  installed.add(stats);
  return true;
}
