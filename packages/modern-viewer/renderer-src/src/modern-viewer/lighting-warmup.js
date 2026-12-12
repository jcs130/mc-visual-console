import { Material, MeshDepthMaterial, DoubleSide, FrontSide, BackSide, NormalBlending,
  MeshBasicMaterial, MeshStandardMaterial, BoxGeometry, Mesh, Texture, InstancedMesh, Color } from 'three';

// Never stall or hide the current picture waiting for a new lighting rig.
// Use the programs actually in view as representatives. Preparing the same
// material for every block/entity would scale with the size of the world.
const signature = p => [p.style !== 'native', p.shadows].join(':');

// A new player enters the scene once before their skin decodes, and again
// with the map. Each pass uses two sides and two log-depth variants. Prepare
// only those program keys, without requesting a profile or drawing a dummy.
function arrivalPasses(configureSkin, cutaway) {
  const queue = [], geometry = new BoxGeometry(), map = new Texture();
  for (const texture of [null, map]) {
    const layer = side => new MeshStandardMaterial({ side, map: texture });
    const skin = { layer1Material: layer(FrontSide), layer2Material: layer(DoubleSide),
      layer1MaterialBiased: layer(FrontSide), layer2MaterialBiased: layer(DoubleSide) };
    configureSkin({ skin });
    for (const m of Object.values(skin)) queue.push({object: new Mesh(geometry, m), m});
  }
  if (cutaway) {
    // Local clipping can turn ordinary front/back surfaces transparent long
    // after joining. These passes have no instance attributes.
    for (const texture of [null, map]) for (const side of [FrontSide, BackSide]) {
      const m = new MeshBasicMaterial({map:texture, transparent:true, side});
      if (cutaway(m)) queue.push({object:new Mesh(geometry, m), m});
    }
    const tinted = new MeshBasicMaterial({map, transparent:true, vertexColors:true, alphaTest:.1});
    if (cutaway(tinted)) queue.push({object:new Mesh(geometry, tinted), m:tinted});
    // Coloured instances use a different shader than the regular cube buffer.
    for (const patched of [false, true]) {
      const m = new MeshBasicMaterial({map, transparent:true});
      if (patched && !cutaway(m)) continue;
      const object = new InstancedMesh(geometry, m, 1);
      object.setColorAt(0, new Color(0xffffff));
      queue.push({object, m});
    }
  }
  return queue;
}
function representatives(scene, renderer, shadows) {
  const unique = new Map();
  let caster;
  scene.traverse(object => {
    if (!object.isMesh || object.isBatchedMesh || !object.geometry) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const m of materials) {
      if (!m?.visible || !(m.isMeshBasicMaterial || m.isMeshStandardMaterial || m.isMeshLambertMaterial)
        || (m.onBeforeCompile !== Material.prototype.onBeforeCompile && !m.userData.lanternVisibilityVersion
          && !(m.isMeshStandardMaterial && m.userData.logDepthBiasApplied)) || m.isNodeMaterial) continue;
      const program = renderer.properties.get(m).currentProgram;
      if (!program) continue;
      if (shadows && object.castShadow && !object.customDepthMaterial && !caster) caster = { object, m, depth: true };
      if (m.isMeshBasicMaterial && !m.defines && (m.onBeforeCompile === Material.prototype.onBeforeCompile
          || m.onBeforeCompile.viewerUnlitKey === m.customProgramCacheKey)) continue;
      if (!unique.has(program) && unique.size < 14) unique.set(program, { object, m, program });
    }
  });
  // Stock unlit meshes reuse the current light-independent key. Prioritize
  // the more expensive character passes when new actors arrive mid-switch.
  return [...(caster ? [caster] : []), ...unique.values()];
}

function prepare({ object, m, depth, overlay }, { scene, renderer, camera, directionalLight: sun }, lights, policy) {
  const { fill, rim } = lights;
  const old = [fill.visible, rim.visible, sun.castShadow, renderer.shadowMap.enabled];
  // Built-in variants only. Temporary proxies share geometry & textures but
  // not material state. Never reparent a live mesh or mutate its uniforms.
  // ShaderMaterial.clone() would duplicate atlas textures through uniforms.
  const template = m.isShaderMaterial ? Object.assign(Object.create(m), { uniforms: {}, uniformsGroups: [] }) : m;
  const material = depth ? new MeshDepthMaterial() : template.clone();
  if (!depth && m.isMeshStandardMaterial && m.userData.logDepthBiasApplied) {
    material.onBeforeCompile = m.onBeforeCompile;
    material.customProgramCacheKey = m.customProgramCacheKey;
  }
  if (!depth && m.userData.lanternVisibilityVersion) {
    material.onBeforeCompile = m.onBeforeCompile;
    material.customProgramCacheKey = m.customProgramCacheKey;
    if (m.uniforms) material.uniforms = { ...m.uniforms };
    if (overlay) {
      material.userData.lanternTransparencyPass = 1;
      material.transparent = material.forceSinglePass = true;
      material.blending = NormalBlending;
      if (m.uniforms) material.uniforms.u_lanternTransparencyPass = { value: 1 };
    }
  }
  if (depth) {
    material.side = m.shadowSide ?? (m.side === DoubleSide ? DoubleSide : m.side === FrontSide ? BackSide : FrontSide);
    material.map = m.map;
    material.alphaMap = m.alphaMap;
    material.alphaTest = m.alphaTest;
  }
  const proxy = Object.create(object);
  proxy.material = material;
  // Three traverses this object only. World lights and fog come from targetScene.
  proxy.traverse = visit => visit(proxy);
  proxy.traverseVisible = visit => visit(proxy);
  try {
    fill.visible = rim.visible = policy.style !== 'native';
    sun.castShadow = renderer.shadowMap.enabled = policy.shadows;
    renderer.compile(proxy, camera, scene);
    return { material, programs: [...renderer.properties.get(material).programs.values()] };
  } catch (error) {
    material.dispose();
    throw error;
  } finally {
    [fill.visible, rim.visible, sun.castShadow, renderer.shadowMap.enabled] = old;
  }
}

export function createLightingWarmup(world, lights, invalidate, {
  frame = fn => requestAnimationFrame(fn), cancel = id => cancelAnimationFrame(id),
  clock = () => performance.now(),
} = {}) {
  const { scene, renderer } = world;
  let current, job;
  let arrivalKey;
  let warmedTerrain = new WeakSet();
  function clear() {
    if (!job) return;
    const prev = job;
    job = undefined;
    if (prev.frame != null) cancel(prev.frame);
    for (const entry of prev.pending) entry.material.dispose();
    prev.pending.length = 0;
  }
  function finish(next) {
    clear();
    current = next;
    invalidate();
  }
  function tick(next) {
    if (job !== next) return;
    next.frame = null;
    try {
      if (world.scene !== scene || world.renderer !== renderer || renderer.getContext().isContextLost()) {
        clear(); current = undefined; return;
      }
      const start = clock();
      if (start - next.start > 1450) return finish(next.policy);
      if (!renderer.getRenderTarget()) {
        // Never call getUniforms until KHR says link is complete. Include
        // *both* sides of transparent materials, not just currentProgram.
        let budget = 2;
        for (const entry of next.pending) {
          for (const program of entry.programs) {
            if (budget && !next.ready.has(program) && program.isReady()) {
              program.getUniforms();
              next.ready.add(program);
              budget--;
            }
          }
          if (clock() - start >= 1.8) break;
        }
        if (next.queue.length && clock() - start < 1.8) {
          next.pending.push(prepare(next.queue.shift(), world, lights, next.policy));
        }
        if (!next.queue.length && next.pending.every(e => e.programs.every(p => next.ready.has(p)))) {
          // Texture decoding and entity tracking continue while the first
          // programs link. Pick up late character and held-item variants once.
          if (next.seen) {
            const seen = next.seen;
            next.seen = null;
            next.queue = representatives(scene, renderer, false)
              .filter(e => !seen.has(e.program) && (e.m.isMeshStandardMaterial || e.m.isMeshLambertMaterial))
              .slice(0, 6);
            if (next.queue.length) {
              next.frame = frame(() => tick(next));
              return;
            }
          }
          return finish(next.policy);
        }
      }
      next.frame = frame(() => tick(next));
    } catch {
      // Drivers without usable parallel compilation retain the normal draw path.
      finish(next.policy);
    }
  }
  function select(desired) {
    const key = signature(desired);
    if (job && signature(job.policy) !== key) clear();
    if (!current || signature(current) === key || !renderer.keepViewerPrograms ||
        !renderer.extensions?.has?.('KHR_parallel_shader_compile') || !world.directionalLight || !world.camera) {
      current = desired;
      return desired;
    }
    if (!job) {
      const queue = representatives(scene, renderer, desired.shadows);
      // Include normally hidden terrain passes when changing the light count.
      // Warm until the per-renderer cache limit, never a second full scene.
      for (const pass of terrainPasses(world.chunkMeshManager, new WeakSet())) {
        if (queue.length >= 15) break;
        if (pass.overlay || !queue.some(x => !x.depth && x.m === pass.m)) queue.push(pass);
      }
      if (!queue.length) { current = desired; return desired; }
      const next = job = { queue, policy: desired, start: clock(), pending: [], ready: new Set(),
        seen: new Set(queue.map(e => e.program)) };
      next.frame = frame(() => tick(next));
    }
    return { ...desired, style: current.style, shadows: current.shadows };
  }
  // Prime only the real, patched terrain buffers, including the transparency
  // variant that normally first appears mid-motion at a doorway. Never create
  // sections, camera passes, or copies of the atlas or instance buffers.
  function terrainPasses(manager, seen) {
    const queue = [];
    if (!manager) return queue;
    for (const buffer of [manager.globalLegacyBuffer, manager.globalLegacyBlendBuffer, manager.globalBlockBuffer]) {
      const object = buffer?.mesh;
      if (!object?.isMesh || !object.geometry) continue;
      for (const m of Array.isArray(object.material) ? object.material : [object.material]) {
        if (!m?.userData?.lanternVisibilityVersion || seen.has(m) || queue.length >= 6) continue;
        seen.add(m);
        queue.push({object, m}, {object, m, overlay: true});
      }
    }
    return queue;
  }
  function terrain(manager) {
    if (!current || job || !manager || !renderer.keepViewerPrograms || !world.camera ||
        !world.directionalLight || !renderer.extensions?.has?.('KHR_parallel_shader_compile')) return;
    const queue = terrainPasses(manager, warmedTerrain);
    if (!queue.length) return;
    const next = job = { queue, policy: current, start: clock(), pending: [], ready: new Set() };
    next.frame = frame(() => tick(next));
  }
  function primeArrival(configureSkin, cutaway) {
    if (!current || job || !renderer.keepViewerPrograms || !world.camera || !world.directionalLight ||
        !scene.fog || !renderer.extensions?.has?.('KHR_parallel_shader_compile')) return;
    const key = signature(current);
    if (arrivalKey === key) return;
    arrivalKey = key;
    const next = job = { queue: arrivalPasses(configureSkin, cutaway), policy: current, start: clock(), pending: [], ready: new Set() };
    next.frame = frame(() => tick(next));
  }
  function dispose() { clear(); current = undefined; arrivalKey = undefined; warmedTerrain = new WeakSet(); }
  return { select, terrain, primeArrival, dispose, get pending() { return !!job; } };
}
