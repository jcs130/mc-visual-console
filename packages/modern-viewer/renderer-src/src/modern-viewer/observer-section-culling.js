import { Vector3 } from 'three';

const BOUNDARY_SEED_MARGIN = 1.75;
const displayCameraPosition = new Vector3();
/** The renderer anchor can differ from the rendered eye during interpolation. */
export function displayCameraWorldPosition(world, camera = world?.camera) {
  const origin = world?.sceneOrigin;
  if (!camera?.getWorldPosition || !origin?.toWorldX || !origin?.toWorldY || !origin?.toWorldZ) return null;
  camera.parent?.updateMatrixWorld?.(true);
  camera.updateMatrixWorld?.(true);
  camera.getWorldPosition(displayCameraPosition);
  return { x: origin.toWorldX(displayCameraPosition.x), y: origin.toWorldY(displayCameraPosition.y), z: origin.toWorldZ(displayCameraPosition.z) };
}

// Reuse the pinned renderer's section-connectivity graph from the *display*
// camera. While a roof is cut, retain the observed room as a second seed.
// Keep completely air-only sections registered so they pass visibility through
// instead of blocking like solid rock, and add nearby non-opaque boundary seeds
// so eyes close to a section border do not drop adjacent tunnel visibility.
// This only removes draw spans; it never changes the world or Agent perception.
export function installObserverSectionCulling(manager, getRoomSeed) {
  const cull = manager?.sectionOcclusionCull;
  if (!cull?.update || !cull.hasRegisteredSection) return null;
  const originals = new Map();
  const sectionVisibility = new Map();
  const emptySectionsByColumn = new Map();
  let revision = 0, signature = '', visible = null, lastSeed = '';
  let lastCameraSignature = '';
  let smartCullWasEnabled = false;
  const diagnostics = { mode: 'camera', rebuilds: 0, visibleSections: 0 };
  const key = (p, h = 16) => `${Math.floor(p.x / 16) * 16},${Math.floor(p.y / h) * h},${Math.floor(p.z / 16) * 16}`;
  const columnKeyOf = (sectionKey) => {
    const parts = typeof sectionKey === 'string' ? sectionKey.split(',') : [];
    return parts.length === 3 ? `${parts[0]},${parts[2]}` : '';
  };
  const dropEmptySection = (sectionKey) => {
    const colKey = columnKeyOf(sectionKey);
    const set = colKey ? emptySectionsByColumn.get(colKey) : null;
    if (!set?.delete(sectionKey)) return false;
    if (set.size === 0) emptySectionsByColumn.delete(colKey);
    return true;
  };
  const trackEmptySection = (sectionKey) => {
    const colKey = columnKeyOf(sectionKey);
    if (!colKey) return;
    let set = emptySectionsByColumn.get(colKey);
    if (!set) { set = new Set(); emptySectionsByColumn.set(colKey, set); }
    set.add(sectionKey);
  };
  const isFinitePoint = (p) => Boolean(p && [p.x, p.y, p.z].every(Number.isFinite));
  const readRoomSeeds = () => {
    const raw = getRoomSeed?.();
    if (!raw) return { primary: null, extra: [] };
    if (Array.isArray(raw)) {
      const pts = raw.filter(isFinitePoint);
      return { primary: pts[0] ?? null, extra: pts.slice(1) };
    }
    if (isFinitePoint(raw)) return { primary: raw, extra: [] };
    const primary = isFinitePoint(raw.primary) ? raw.primary : null;
    const extra = Array.isArray(raw.extra) ? raw.extra.filter(isFinitePoint) : [];
    return { primary, extra };
  };
  function displayPosition(camera = manager.worldRenderer?.camera) {
    return displayCameraWorldPosition(manager.worldRenderer, camera);
  }
  function boundaryNeighborSeeds(pos, h, params, excludeKey) {
    const ox = pos.x - Math.floor(pos.x / 16) * 16;
    const oy = pos.y - Math.floor(pos.y / h) * h;
    const oz = pos.z - Math.floor(pos.z / 16) * 16;
    const dx = ox <= BOUNDARY_SEED_MARGIN ? -BOUNDARY_SEED_MARGIN - 0.1
      : ox >= 16 - BOUNDARY_SEED_MARGIN ? BOUNDARY_SEED_MARGIN + 0.1 : 0;
    const dy = oy <= BOUNDARY_SEED_MARGIN ? -BOUNDARY_SEED_MARGIN - 0.1
      : oy >= h - BOUNDARY_SEED_MARGIN ? BOUNDARY_SEED_MARGIN + 0.1 : 0;
    const dz = oz <= BOUNDARY_SEED_MARGIN ? -BOUNDARY_SEED_MARGIN - 0.1
      : oz >= 16 - BOUNDARY_SEED_MARGIN ? BOUNDARY_SEED_MARGIN + 0.1 : 0;
    const candidates = [];
    if (dx) candidates.push({ x: pos.x + dx, y: pos.y, z: pos.z });
    if (dy) candidates.push({ x: pos.x, y: pos.y + dy, z: pos.z });
    if (dz) candidates.push({ x: pos.x, y: pos.y, z: pos.z + dz });
    if (dx && dz) candidates.push({ x: pos.x + dx, y: pos.y, z: pos.z + dz });
    if (dx && dy) candidates.push({ x: pos.x + dx, y: pos.y + dy, z: pos.z });
    if (dz && dy) candidates.push({ x: pos.x, y: pos.y + dy, z: pos.z + dz });
    if (dx && dy && dz) candidates.push({ x: pos.x + dx, y: pos.y + dy, z: pos.z + dz });
    const minY = Number.isFinite(params?.worldMinY) ? params.worldMinY : -Infinity;
    const maxY = Number.isFinite(params?.worldMaxY) ? params.worldMaxY : Infinity;
    const out = [];
    for (const posCandidate of candidates) {
      if (posCandidate.y < minY || posCandidate.y >= maxY) continue;
      const k = key(posCandidate, h);
      if (k === excludeKey || !cull.hasRegisteredSection(k)) continue;
      if (sectionVisibility.get(k) === 0) continue;
      out.push({ key: k, pos: posCandidate });
    }
    return out;
  }
  const wrap = (object, name, factory) => {
    if (typeof object[name] !== 'function') return;
    const original = object[name], wrapped = factory(original);
    originals.set(name, { object, original, wrapped }); object[name] = wrapped;
  };
  wrap(cull, 'registerSection', original => function (sectionKey, visibilitySet, worldX, worldY, worldZ) {
    sectionVisibility.set(sectionKey, visibilitySet === undefined ? 1 : visibilitySet);
    revision++; signature = ''; visible = null;
    return original.call(this, sectionKey, visibilitySet, worldX, worldY, worldZ);
  });
  wrap(cull, 'unregisterSection', original => function (sectionKey) {
    sectionVisibility.delete(sectionKey);
    dropEmptySection(sectionKey);
    revision++; signature = ''; visible = null;
    return original.call(this, sectionKey);
  });
  const origInvalidate = typeof cull.invalidate === 'function' ? cull.invalidate : null;
  wrap(cull, 'invalidate', original => function (...args) {
    revision++; signature = ''; visible = null;
    return original.apply(this, args);
  });
  wrap(manager, 'updateSection', original => function (sectionKey, geometryData) {
    const result = original.call(this, sectionKey, geometryData);
    if (result !== null) {
      dropEmptySection(sectionKey);
      return result;
    }
    const colKey = columnKeyOf(sectionKey);
    const columnActive = !colKey || !this.worldRenderer?.loadedChunks || Boolean(this.worldRenderer.loadedChunks[colKey]);
    // A missing mask cannot establish that an empty mesh is traversable.
    if (columnActive && Number.isFinite(geometryData?.visibilitySet) &&
        Number.isFinite(geometryData.sx) && Number.isFinite(geometryData.sy) && Number.isFinite(geometryData.sz)) {
      cull.registerSection(sectionKey, geometryData.visibilitySet, geometryData.sx, geometryData.sy, geometryData.sz);
      trackEmptySection(sectionKey);
      this.markCullDirty?.();
    } else if (dropEmptySection(sectionKey)) {
      // The upstream release path unregisters only sections with a mesh object.
      cull.unregisterSection(sectionKey);
      this.markCullDirty?.();
    }
    return result;
  });
  wrap(manager, 'onChunkRemovedFromGate', original => function (chunkKey) {
    const empties = emptySectionsByColumn.get(chunkKey);
    if (empties) {
      for (const sectionKey of empties) cull.unregisterSection(sectionKey);
      this.markCullDirty?.();
    }
    return original.call(this, chunkKey);
  });
  wrap(manager, 'updateCullDirtyFromCamera', original => function (...args) {
    const h = manager.worldRenderer?.getSectionHeight?.() ?? 16;
    const { primary, extra } = readRoomSeeds();
    const allRoomSeeds = primary ? [primary, ...extra] : extra;
    const next = allRoomSeeds.map(s => key(s, h)).join('|');
    if (next !== lastSeed) { lastSeed = next; manager.markCullDirty(); }
    const camera = args[0], display = displayPosition(camera);
    if (display) {
      const pose = [display.x, display.y, display.z, ...(camera.projectionMatrix?.elements ?? [])].join(',');
      if (pose !== lastCameraSignature) { lastCameraSignature = pose; manager.markCullDirty(); }
    }
    return original.apply(this, args);
  });
  wrap(cull, 'update', original => function (params) {
    // These arguments are the renderer's floating shader origin, not the
    // offset observer. Change the graph seed only; the frustum's section boxes
    // and GPU position uniforms must retain their original coordinate frame.
    if (params.smartCull && !smartCullWasEnabled) this.invalidate();
    smartCullWasEnabled = Boolean(params.smartCull);
    const display = displayPosition();
    if (display) params = { ...params, cameraWorldX: display.x, cameraWorldY: display.y, cameraWorldZ: display.z };
    const cameraPos = { x: params.cameraWorldX, y: params.cameraWorldY, z: params.cameraWorldZ };
    const { primary: p, extra: roomExtras } = readRoomSeeds(), h = params.sectionHeight;
    const cameraKey = key(cameraPos, h);
    diagnostics.cameraSection = cameraKey;
    if (display && !this.hasRegisteredSection(cameraKey)) {
      visible = null; signature = ''; diagnostics.mode = 'unreceived-observer';
      const result = original.call(this, { ...params, smartCull: false });
      diagnostics.visibleSections = result.size;
      // Upstream's disabled path replaces its set without invalidating the BFS.
      // Re-entering received terrain must rebuild rather than reuse that set.
      this.invalidate();
      return result;
    }
    const roomKey = p ? key(p, h) : '';
    const extraSeeds = [];
    const seenSeedKeys = new Set([cameraKey]);
    let hasRoomSeed = false;
    const addRoomSeedCandidate = (pt, allowZeroMask = false) => {
      if (!pt) return;
      const k = key(pt, h);
      if (seenSeedKeys.has(k) || !this.hasRegisteredSection(k)) return;
      if (!allowZeroMask && sectionVisibility.get(k) === 0) return;
      seenSeedKeys.add(k);
      extraSeeds.push({ key: k, pos: pt });
      hasRoomSeed = true;
    };
    if (p) {
      addRoomSeedCandidate(p, true);
      if (params.smartCull) {
        for (const neighbor of boundaryNeighborSeeds(p, h, params, roomKey)) {
          if (seenSeedKeys.has(neighbor.key)) continue;
          seenSeedKeys.add(neighbor.key);
          extraSeeds.push(neighbor);
          hasRoomSeed = true;
        }
      }
    }
    if (params.smartCull && roomExtras.length > 0) {
      for (const extraPt of roomExtras) addRoomSeedCandidate(extraPt, false);
    }
    if (display && p && roomKey !== cameraKey && !this.hasRegisteredSection(roomKey) && !hasRoomSeed) {
      visible = null; signature = ''; diagnostics.mode = 'unreceived-room';
      const result = original.call(this, { ...params, smartCull: false });
      diagnostics.visibleSections = result.size;
      this.invalidate();
      return result;
    }
    if (params.smartCull && this.hasRegisteredSection(cameraKey)) {
      for (const neighbor of boundaryNeighborSeeds(cameraPos, h, params, cameraKey)) {
        if (seenSeedKeys.has(neighbor.key)) continue;
        seenSeedKeys.add(neighbor.key);
        extraSeeds.push(neighbor);
      }
    }
    if (!params.smartCull || (!this.hasRegisteredSection(cameraKey) && !hasRoomSeed) || extraSeeds.length === 0) {
      if (visible !== null) origInvalidate?.call(this);
      visible = null; signature = ''; diagnostics.mode = 'camera';
      const result = original.call(this, params); diagnostics.visibleSections = result.size;
      return result;
    }
    const next = [revision, cameraKey, ...extraSeeds.map(s => s.key).sort(), params.viewDistance, h, params.worldMinY, params.worldMaxY].join('|');
    if (next !== signature) {
      // Snapshot and reset upstream lastCameraKey before each extra seed pass so
      // upstream SectionOcclusionGraph never skips runFullUpdate on a cached key.
      origInvalidate?.call(this);
      const merged = new Set(original.call(this, params));
      for (const extra of extraSeeds) {
        origInvalidate?.call(this);
        for (const sectionKey of original.call(this, { ...params, cameraWorldX: extra.pos.x, cameraWorldY: extra.pos.y, cameraWorldZ: extra.pos.z })) {
          merged.add(sectionKey);
        }
      }
      origInvalidate?.call(this);
      visible = merged; signature = next;
      diagnostics.rebuilds++;
    }
    diagnostics.mode = hasRoomSeed ? 'camera-and-room' : 'camera-boundary';
    diagnostics.visibleSections = visible.size;
    return visible;
  });
  wrap(cull, 'isSectionVisible', original => function (section) {
    return visible ? !this.hasRegisteredSection(section) || visible.has(section) : original.call(this, section);
  });
  wrap(cull, 'getVisibleKeys', original => function () { return visible ?? original.call(this); });
  return { diagnostics, dispose() {
    for (const empties of emptySectionsByColumn.values()) {
      for (const sectionKey of empties) cull.unregisterSection(sectionKey);
    }
    emptySectionsByColumn.clear();
    sectionVisibility.clear();
    for (const [name, { object, original, wrapped }] of originals) if (object[name] === wrapped) object[name] = original;
    manager.markCullDirty?.(); cull.invalidate?.();
  } };
}
