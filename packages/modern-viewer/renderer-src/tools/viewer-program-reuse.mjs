// three r184 drops the linked shader when the last matching material goes
// away. A projection exiting tracking range or a chunk swap can destroy and
// re-link the same program a few frames apart. Keep a tiny per-renderer LRU
// of detached programs, never geometries, VAOs, material or texture objects.
// Anchor the patch to the pinned upstream version and fail closed on drift.
export function patchViewerProgramReuse(source) {
  const replaceOnce = (needle, replacement) => {
    if (source.split(needle).length !== 2) throw Error('Three.js WebGL program lifecycle changed: ' + needle);
    source = source.replace(needle, () => replacement);
  };
  replaceOnce('const programsMap = new Map();', `
    const programsMap = new Map();
    const recentViewerPrograms = new Map();
    let viewerCacheDisposed = false;`);
  replaceOnce('program = new WebGLProgram( renderer, cacheKey, parameters, bindingStates );', `
    program = recentViewerPrograms.get(cacheKey);
    if (program) {
      recentViewerPrograms.delete(cacheKey);
      program.usedTimes = 1;
    } else {
      program = new WebGLProgram(renderer, cacheKey, parameters, bindingStates);
    }`);
  replaceOnce('programsMap.delete( program.cacheKey );', `
    programsMap.delete(program.cacheKey);
    if (renderer.keepViewerPrograms && !viewerCacheDisposed) {
      bindingStates.releaseStatesOfProgram(program);
      recentViewerPrograms.set(program.cacheKey, program);
      if (recentViewerPrograms.size > 16) {
        const oldest = recentViewerPrograms.keys().next().value;
        recentViewerPrograms.get(oldest).destroy();
        recentViewerPrograms.delete(oldest);
      }
      return;
    }`);
  replaceOnce('_customShaders.dispose();', `
    viewerCacheDisposed = true;
    for (const dormant of recentViewerPrograms.values()) dormant.destroy();
    recentViewerPrograms.clear();
    _customShaders.dispose();`);
  return source;
}
