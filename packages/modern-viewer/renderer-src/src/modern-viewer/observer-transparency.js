import { EqualDepth, NormalBlending, Mesh, InstancedMesh } from 'three';
import { CUTAWAY_MATERIAL_VERSION } from './room-visibility.js';

// Reuse the renderer's uploaded geometry and visible multi-draw spans. Only
// occluding fragments participate. A colourless nearest-surface pass avoids
// opacity accumulating through unsorted rock layers; the colour pass blends
// that original surface over the already-rendered room/actor. No remeshing.
export function createObserverTransparency(world, uniforms) {
  const records = new Map();
  let updates = 0;
  const diagnostics = { mode: 'alpha-blend', opacity: uniforms.u_lanternObstructionOpacity.value, surfaces: 0, updates: 0 };
  function release(record) {
    for (const mesh of [record.depth, record.colour]) {
      mesh.removeFromParent();
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose();
    }
    // Geometry, textures and native GPU buffers belong to the original mesh.
  }
  function clonePass(source, depthOnly) {
    // InstancedMesh.copy duplicates large instance buffers and Object3D.copy
    // serializes native position metadata before we would replace both. These
    // read-only passes borrow the original buffers from their owner instead.
    const mesh = source.isInstancedMesh ? new InstancedMesh(source.geometry, source.material, 0) : new Mesh(source.geometry, source.material);
    mesh.count = source.count;
    mesh.layers.mask = source.layers.mask;
    mesh.morphTargetInfluences = source.morphTargetInfluences;
    mesh.morphTargetDictionary = source.morphTargetDictionary;
    const clone = material => {
      const result = material.clone();
      result.onBeforeCompile = material.onBeforeCompile;
      result.customProgramCacheKey = material.customProgramCacheKey;
      if (material.uniforms) result.uniforms = { ...material.uniforms, u_lanternTransparencyPass: { value: 1 } };
      result.userData.lanternTransparencyPass = 1;
      result.transparent = true;
      result.blending = NormalBlending;
      result.depthTest = true;
      result.depthWrite = depthOnly;
      result.colorWrite = !depthOnly;
      if (!depthOnly) result.depthFunc = EqualDepth;
      result.forceSinglePass = true;
      return result;
    };
    mesh.material = Array.isArray(source.material) ? source.material.map(clone) : clone(source.material);
    mesh.name = `observer-obstruction-${depthOnly ? 'depth' : 'colour'}`;
    mesh.userData.lanternTransparencyOverlay = true;
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = source.frustumCulled;
    mesh.renderOrder = depthOnly ? 1000 : 1001;
    // Global buffer callbacks retain the original span lists, upload epochs
    // and Tier A/B/C draw implementations. Do not copy their geometry arrays.
    mesh.onAfterRender = source.onAfterRender;
    mesh.onBeforeRender = source.onBeforeRender;
    if (source.isInstancedMesh) {
      mesh.instanceMatrix = source.instanceMatrix;
      mesh.instanceColor = source.instanceColor;
      mesh.morphTexture = source.morphTexture;
    }
    world.scene.add(mesh);
    return mesh;
  }
  function sync(record) {
    const { source } = record;
    for (const mesh of [record.depth, record.colour]) {
      mesh.geometry = source.geometry;
      if (source.isInstancedMesh) {
        mesh.count = source.count;
        mesh.instanceMatrix = source.instanceMatrix;
        mesh.instanceColor = source.instanceColor;
        mesh.morphTexture = source.morphTexture;
        mesh.boundingBox = source.boundingBox;
        mesh.boundingSphere = source.boundingSphere;
      }
      mesh.matrix.copy(source.matrixWorld);
      mesh.matrixWorld.copy(source.matrixWorld);
      mesh.matrixWorldNeedsUpdate = false;
      let visible = source.visible;
      let parent = source.parent;
      for (; parent && parent !== world.scene; parent = parent.parent) visible &&= parent.visible;
      visible &&= parent === world.scene;
      mesh.visible = visible && uniforms.u_lanternReveal.value > 0;
    }
  }
  let overlaysHidden = true, pendingScan = false;
  function hideAll() {
    if (overlaysHidden) return;
    overlaysHidden = true;
    for (const record of records.values()) {
      // Drop stale instance attributes on the transition, not on every hidden frame.
      if (record.source.isInstancedMesh) sync(record);
      record.depth.visible = false;
      record.colour.visible = false;
    }
  }
  function collectTerrainNodes() {
    const manager = world?.chunkMeshManager;
    if (!manager) return null;
    const roots = [];
    for (const buffer of [manager.globalLegacyBuffer, manager.globalLegacyBlendBuffer, manager.globalBlockBuffer]) {
      if (buffer?.mesh) roots.push(buffer.mesh);
    }
    const sections = manager.sectionObjects;
    if (sections && typeof sections === 'object') {
      for (const key in sections) {
        const sec = sections[key];
        if (!sec) continue;
        if (sec.mesh) roots.push(sec.mesh);
        if (sec.shaderMesh) roots.push(sec.shaderMesh);
        if (sec.blendMesh) roots.push(sec.blendMesh);
        if (sec.isMesh) roots.push(sec);
      }
    }
    return roots;
  }
  return {
    diagnostics,
    withOpaqueTerrain(draw) {
      const reveal=uniforms.u_lanternReveal.value,enabled=uniforms.u_lanternCutawayEnabled.value;
      try {
        uniforms.u_lanternReveal.value=0;uniforms.u_lanternCutawayEnabled.value=0;
        hideAll();
        return draw();
      } finally {
        uniforms.u_lanternReveal.value=reveal;uniforms.u_lanternCutawayEnabled.value=enabled;
        if (reveal > 0.001) {
          overlaysHidden = false;
          for(const record of records.values())sync(record);
        }
      }
    },
    update() {
      // Outdoors (reveal <= 0): never clone overlay meshes/materials or traverse 3,000+ entity bone nodes!
      // Eliminates ~200ms Three.js initMaterial/getProgramInfoLog shader-compile stalls during normal outdoor play.
      if (!(uniforms.u_lanternReveal.value > 0.001)) {
        hideAll();
        // A hidden overlay still owns its pass materials and references the
        // source GPU buffers. Prune unloaded surfaces without walking the scene.
        for (const [source, record] of records) {
          let parent = source.parent;
          while (parent && parent !== world.scene) parent = parent.parent;
          if (!parent || record.material !== source.material) {
            release(record);
            records.delete(source);
          }
        }
        diagnostics.surfaces = records.size;
        pendingScan = true;
        return;
      }
      pendingScan = false;
      overlaysHidden = false;
      const active = new Set();
      function checkMesh(node) {
        if (!node || node.userData?.lanternTransparencyOverlay || node.userData?.lanternCutawayCap) return;
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        if (node.isMesh && !node.isSkinnedMesh && materials.length && materials.every(m => m?.userData?.lanternVisibilityVersion === CUTAWAY_MATERIAL_VERSION)) {
          active.add(node);
          let record = records.get(node);
          if (record && record.material !== node.material) { release(record); records.delete(node); record = null; }
          if (!record) records.set(node, record = { source: node, material: node.material, depth: clonePass(node, true), colour: clonePass(node, false) });
          sync(record);
        }
      }
      const terrainNodes = collectTerrainNodes();
      if (terrainNodes && terrainNodes.length > 0) {
        for (let i = 0; i < terrainNodes.length; i++) checkMesh(terrainNodes[i]);
      } else {
        function visit(node) {
          if (node.userData?.lanternTransparencyOverlay || node.userData?.lanternCutawayCap) return;
          checkMesh(node);
          const children = node.children;
          for (let i = 0, len = children.length; i < len; i++) visit(children[i]);
        }
        visit(world.scene);
      }
      for (const [source, record] of records) if (!active.has(source)) { release(record); records.delete(source); }
      diagnostics.surfaces = records.size;
      diagnostics.updates = ++updates;
    },
    sync() {
      // A snapshot can be staged outdoors, then first revealed without a
      // new snapshot. Discover its meshes exactly once on that first frame.
      if (pendingScan && uniforms.u_lanternReveal.value > 0.001) return this.update();
      if (records.size === 0) return;
      if (!(uniforms.u_lanternReveal.value > 0.001)) {
        hideAll();
        return;
      }
      overlaysHidden = false;
      for (const record of records.values()) sync(record);
    },
    dispose() { for (const record of records.values()) release(record); records.clear(); diagnostics.surfaces = 0; overlaysHidden = true; pendingScan = false; },
  };
}
