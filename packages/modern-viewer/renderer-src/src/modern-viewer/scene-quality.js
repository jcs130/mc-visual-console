/** Display policy for the pinned minecraft-renderer 0.1.96. No gameplay writes. */
export const SCENE_SETTINGS_KEY = 'minecraft.viewer.scene.v1';
const choice = (value, values, fallback) => values.includes(value) ? value : fallback;
export function normalizeSceneSettings(value) {
  const v = value?.version === 1 ? value : {};
  return { version: 1, quality: choice(v.quality, ['auto', 'high', 'balanced', 'performance'], 'auto'),
    style: choice(v.style, ['native', 'soft', 'cinematic'], 'native'),
    avatarSampling: choice(v.avatarSampling, ['auto', 'original', 'smooth'], 'auto'),
    occlusion: v.occlusion !== false,
    particles: v.particles !== false, effectCues: v.effectCues !== false,
    weather: v.weather !== false, shadows: v.shadows !== false };
}
export function loadSceneSettings(storage, overrides = {}) {
  let saved; try { saved = JSON.parse(storage?.getItem(SCENE_SETTINGS_KEY)); } catch {}
  const settings = normalizeSceneSettings(saved);
  for (const key of ['quality', 'style', 'avatarSampling']) if (overrides[key] != null) settings[key] = overrides[key];
  return normalizeSceneSettings(settings);
}
export function resolveSceneQuality(settings, { mode = 'balanced', view = 'first', gameMode = null, overlay = false, sectionReady = false, observerCullReady = false } = {}) {
  const s = normalizeSceneSettings(settings);
  const tier = choice(mode, ['high', 'balanced', 'performance'], 'balanced');
  // Observer views need the camera + revealed-room seed adapter before culling.
  const reason = overlay ? 'overlay' : !s.occlusion ? 'disabled' : view !== 'first' && !observerCullReady ? 'observer'
    : view === 'first' && !['survival', 'adventure'].includes(gameMode) ? (gameMode === 'spectator' ? 'spectator' : 'unconfirmed-mode')
    : !sectionReady ? 'loading-section' : null;
  return { mode: tier, style: s.style,
    smartCull: reason === null, cullingReason: reason,
    shadows: s.shadows && !overlay && s.style === 'cinematic' && tier === 'high',
    avatarSampling: s.avatarSampling === 'auto' ? 'original' : s.avatarSampling,
    anisotropy: tier === 'high' ? 8 : tier === 'balanced' ? 4 : 1 };
}
/** Presentation only: retain the actual weather in the connection state. */
export function applySceneWeather(backend, settings, weather, firstPersonScene) {
  const enabled = settings?.weather !== false && weather?.raining === true;
  backend?.setRain?.(enabled);
  if (enabled && firstPersonScene) softenFirstPersonRain(firstPersonScene.getObjectByName?.('rain-particles'));
  return enabled;
}

const softenedRain = new WeakSet();
// The upstream rain module uses camera-relative instanced boxes, with no near
// exclusion. Fade their footprint on the GPU, never touch the particle loop.
export function softenFirstPersonRain(mesh) {
  const material = mesh?.material;
  if (!mesh?.isInstancedMesh || !material?.isMeshBasicMaterial || softenedRain.has(material)) return;
  softenedRain.add(material);
  material.depthWrite = false;
  const compile = material.onBeforeCompile;
  const programKey = material.customProgramCacheKey();
  material.customProgramCacheKey = () => programKey + ':rain-fp-v1';
  material.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer);
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      #ifdef USE_INSTANCING
        float rainDistance = length(instanceMatrix[3].xyz);
        float rainScale = smoothstep(1.5, 4.0, rainDistance) * (1.0 - smoothstep(12.0, 21.0, rainDistance));
        transformed *= vec3(0.50, 0.40, 0.50) * rainScale;
      #endif`);
  };
  material.needsUpdate = true;
}
export function applySceneQuality(world, policy) {
  if (!world || !policy) return;
  // Both gates are required: upstream's debug smartCull defaults to false.
  if (world.worldRendererConfig && world.worldRendererConfig.smartCull !== policy.smartCull) world.worldRendererConfig.smartCull = policy.smartCull;
  if (world.reactiveDebugParams && world.reactiveDebugParams.smartCull !== policy.smartCull) world.reactiveDebugParams.smartCull = policy.smartCull;
  if (world.renderer?.shadowMap && world.renderer.shadowMap.enabled !== policy.shadows) {
    world.renderer.shadowMap.enabled = policy.shadows;
    world.renderer.shadowMap.needsUpdate = true;
  }
}
const shadowBudgetScenes = new WeakSet();

/**
 * The pinned renderer clones the sun into two disposable first-person scenes
 * after drawing the world. A shadow-casting clone would allocate another depth
 * target per hand, per frame. Only the real world owns the sunlight shadow.
 */
export function installSunShadowBudget(world, clock = () => performance.now()) {
  const scene = world?.scene, sun = world?.directionalLight;
  if (!scene || !sun?.shadow || shadowBudgetScenes.has(scene)) return;
  shadowBudgetScenes.add(scene);
  const before = scene.onBeforeRender, after = scene.onAfterRender;
  const shadow = sun.shadow;
  sun.castShadow = false;
  shadow.autoUpdate = false;
  // Upstream places the sun only one unit from the local origin, clipping
  // nearby casters on the sunward side. Keep the direction, centre the depth range.
  sun.position.setLength((shadow.camera.near + shadow.camera.far) / 2);
  let last = -Infinity, x, y, z;
  scene.onBeforeRender = function (renderer, scene, camera, target) {
    before?.call(this, renderer, scene, camera, target);
    sun.castShadow = renderer.shadowMap?.enabled === true;
    if (!sun.castShadow) return;
    const now = clock();
    const origin = world.sceneOrigin ?? world.cameraWorldPos;
    const moved = x !== origin?.x || y !== origin?.y || z !== origin?.z;
    // Rebasing shifts every caster; never reuse a map at the old coordinates.
    // At rest keep animation shadows near 30 Hz, and let subviews reuse them.
    if (!shadow.map || moved || shadow.needsUpdate || renderer.shadowMap.needsUpdate ||
        now < last || (camera?.userData?.offscreenTerrain !== true && now - last >= 1000 / 30 - 1)) {
      shadow.needsUpdate = true;
      last = now;
      x = origin?.x; y = origin?.y; z = origin?.z;
    }
  };
  scene.onAfterRender = function (renderer, scene, camera) {
    sun.castShadow = false;
    after?.call(this, renderer, scene, camera);
  };
}

/** One existing compositor pass; style stays independent of the frame budget. */
export function sceneColourFilter(profile, policy, rain = 1) {
  if (!policy || policy.style === 'native') return 'none';
  const cinema=policy.style==='cinematic',strength=cinema ? 1 : .55;
  const mix = (value, fallback = 1) => fallback + ((Number.isFinite(value) ? value : fallback) - fallback) * strength;
  return `saturate(${(mix(profile.saturation) * rain * (cinema ? .90 : 1.08)).toFixed(3)}) contrast(${(mix(profile.contrast)*(cinema ? 1.15 : .96)).toFixed(3)}) brightness(${(mix(profile.brightness)*(cinema ? .98 : 1.04)).toFixed(3)}) sepia(${(mix(profile.warmth,0)+(cinema ? .06 : .02)).toFixed(3)})`;
}
