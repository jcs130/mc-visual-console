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
  // r184 basic.glsl has no lighting/shadow consumer. Three still includes
  // light counts in its key, recompiling e.g. signs and chunk placeholders
  // under each rig. Only stock unlit and its known cutaway wrapper qualify.
  replaceOnce('return parameters;', `
    if (renderer.keepViewerPrograms && shaderID === 'basic'
        && material.constructor === MeshBasicMaterial && !material.defines
        && ((material.onBeforeCompile === MeshBasicMaterial.prototype.onBeforeCompile
            && material.customProgramCacheKey === MeshBasicMaterial.prototype.customProgramCacheKey)
          || material.onBeforeCompile.viewerUnlitKey === material.customProgramCacheKey)) {
      parameters.numDirLights = parameters.numPointLights = parameters.numSpotLights = 0;
      parameters.numSpotLightMaps = parameters.numRectAreaLights = parameters.numHemiLights = 0;
      parameters.numDirLightShadows = parameters.numPointLightShadows = parameters.numSpotLightShadows = 0;
      parameters.numSpotLightShadowsWithMaps = parameters.numLightProbes = parameters.numLightProbeGrids = 0;
      parameters.shadowMapEnabled = false;
    }
    return parameters;`);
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
      // One light switch can release ~15 variants, plus the pending-chunk
      // and entity passes. Keep two adjacent rigs and a small turnover margin.
      if (recentViewerPrograms.size > 40) {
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
