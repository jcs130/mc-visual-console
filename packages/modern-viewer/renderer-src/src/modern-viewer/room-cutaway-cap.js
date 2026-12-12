import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, MeshBasicMaterial, Sphere, Vector3 } from 'three';

const MAX_RADIUS = 96;
const offsetX = [0, 0, 1, 0, 1, 1];
const offsetZ = [0, 1, 1, 0, 1, 0];

// A voxel mesher emits exposed faces only. An observer inside rock therefore
// sees through the solid interior even when no fragment is discarded. Close
// the local cut with measured full cubes and their original resolved top UV.
// This is observer geometry only: it is never added to the agent's world data.
export function originalCubeTop(provider, block) {
  let parts;
  try { parts = provider?.getAllResolvedModels0_1({ name: block.name, properties: block.getProperties() }, false); }
  catch { return null; }
  if (parts?.length !== 1) return null;
  const model = parts[0]?.find(m => !m.x && !m.y && !m.z);
  if (model?.elements?.length !== 1) return null;
  const element = model.elements[0];
  if (element.rotation || element.from?.length !== 3 || element.to?.length !== 3
    || !element.from.every(v => v === 0) || !element.to.every(v => v === 16)) return null;
  const face = element.faces?.up, t = face?.texture;
  return !face?.rotation && t && [t.u, t.v, t.su, t.sv].every(Number.isFinite) ? t : null;
}

export function buildRoomCap({ cache, provider, center, radius = 32 }, buffers) {
  const textures = new Map();
  const x0 = Math.floor(center.x), z0 = Math.floor(center.z), floor = Math.floor(center.y);
  const plane = center.y + .06, sampleY = Math.floor(plane);
  const localY = buffers ? 0 : plane - floor;
  const direct = typeof cache.opaqueStateId === 'function';
  let positions, uvs, p = 0, u = 0, unavailable = 0;
  for (let z = z0 - radius; z <= z0 + radius; z++) for (let x = x0 - radius; x <= x0 + radius; x++) {
    // The shader never fades terrain below the actor's feet. Close that same
    // plane, including solid columns whose connected walkable floor is higher
    // or lower. A roof-height cap can leave the entire rock interior open.
    // Only materialize a prismarine Block when resolving a new visible UV.
    let state, block;
    if (direct) state = cache.opaqueStateId(x, sampleY, z);
    else if (cache.isOpaqueFullBlock(x, sampleY, z)) {
      block = cache.blockAt(x, sampleY, z);
      state = block?.stateId;
    }
    if (state == null) continue;
    let t = textures.get(state);
    if (t === undefined) {
      block ??= cache.blockAt(x, sampleY, z);
      t = block ? originalCubeTop(provider, block) : null;
      textures.set(state, t);
    }
    if (!t) { unavailable++; continue; }
    if (!positions) ({ positions, uvs } = buffers ? buffers(radius) : { positions: [], uvs: [] });
    for (let i = 0; i < 6; i++) {
      positions[p++] = x - x0 + offsetX[i];
      positions[p++] = localY;
      positions[p++] = z - z0 + offsetZ[i];
      uvs[u++] = t.u + offsetX[i] * t.su;
      uvs[u++] = t.v + offsetZ[i] * t.sv;
    }
  }
  return { positions: positions ?? [], uvs: uvs ?? [], origin: { x: x0, y: buffers ? plane : floor, z: z0 }, faces: p / 18, unavailable };
}

export function createRoomCutawayCap(world, getCache) {
  const material = new MeshBasicMaterial({ map: world.material?.map, color: 0xcccccc });
  const mesh = new Mesh(new BufferGeometry(), material);
  mesh.name = 'observer-solid-cut-surface';
  mesh.userData.lanternCutawayCap = true;
  mesh.visible = false;
  world.scene.add(mesh);
  let signature = null, origin = null, lastCache = null, lastProvider = null, rebuilds = 0, faces = 0, unavailable = 0;
  let revision, capacity = 0;
  function buffers(radius) {
    const required = (2 * radius + 1) ** 2;
    if (capacity < required) {
      capacity = Math.min((2 * MAX_RADIUS + 1) ** 2, Math.max(required, capacity * 2));
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new BufferAttribute(new Float32Array(capacity * 18), 3).setUsage(DynamicDrawUsage));
      geometry.setAttribute('uv', new BufferAttribute(new Float32Array(capacity * 12), 2).setUsage(DynamicDrawUsage));
      geometry.boundingSphere = new Sphere(new Vector3(.5, 0, .5), 0);
      mesh.geometry.dispose();
      mesh.geometry = geometry;
    }
    return { positions: mesh.geometry.attributes.position.array, uvs: mesh.geometry.attributes.uv.array };
  }
  function updateOrigin() {
    if (!origin) return;
    const o = world.sceneOrigin;
    mesh.position.set(o?.toSceneX?.(origin.x) ?? origin.x, o?.toSceneY?.(origin.y) ?? origin.y, o?.toSceneZ?.(origin.z) ?? origin.z);
  }
  return {
    update(region, active) {
      const cache = getCache(), resources = world.resourcesManager?.currentResources;
      mesh.visible = !!(active && region?.roomMask?.contains(region.center) && cache && resources?.worldBlockProvider);
      if (!mesh.visible) return;
      const { center, camera } = region;
      const radius = Math.max(1, Math.min(MAX_RADIUS, Math.ceil(Math.max(region.radius ?? 32,
        Math.hypot(camera.x - center.x, camera.z - center.z) + 2))));
      const x = Math.floor(center.x), z = Math.floor(center.z), y = Math.floor(center.y + .06);
      const key = [x, y, z, radius].join(',');
      const changed = cache.changedSince?.(revision, x, z, radius, y, y) ?? revision !== cache.revision;
      revision = cache.revision;
      if (signature !== key || changed || lastCache !== cache || lastProvider !== resources.worldBlockProvider) {
        const data = buildRoomCap({ cache, provider: resources.worldBlockProvider, center, radius }, buffers);
        origin = data.origin; faces = data.faces; unavailable = data.unavailable; rebuilds++;
        mesh.geometry.setDrawRange(0, faces * 6);
        if (faces) {
          // Attribute capacity can exceed the draw range. Never include stale
          // vertices in culling bounds or re-upload the unused buffer tail.
          mesh.geometry.boundingSphere.radius = Math.SQRT2 * (radius + .5);
          for (const attribute of [mesh.geometry.attributes.position, mesh.geometry.attributes.uv]) {
            attribute.clearUpdateRanges();
            attribute.addUpdateRange(0, faces * 6 * attribute.itemSize);
            attribute.needsUpdate = true;
          }
        }
        signature = key;
        lastCache = cache; lastProvider = resources.worldBlockProvider;
      }
      mesh.visible = faces > 0;
      origin.y = center.y + .06;
      if (material.map !== world.material?.map) { material.map = world.material?.map; material.needsUpdate = true; }
      updateOrigin();
    },
    updateOrigin,
    hide() { mesh.visible = false; },
    dispose() { mesh.removeFromParent(); mesh.geometry.dispose(); material.dispose(); },
    get diagnostics() { return { visible: mesh.visible, faces, rebuilds, unavailable }; },
  };
}
