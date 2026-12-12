// The terrain graph culls 16-wide sections, not individual pixels. A mob's
// feet can be in a hidden section while its head or shoulder is in view.
// Only invoked when the normal section failed and the original distance /
// loaded-column check passed. Leave the GPU depth test and removal path alone.
export function visibleMobBodySection(renderer, entity, position, feetKey) {
  const source = entity.originalEntity;
  if (!source || (source.type !== 'hostile' && source.type !== 'mob' && source.type !== 'monster')
    || source.name === 'player' || source.isSelf || entity.playerObject
    || source.delete || source.removed || source.dead || source.health === 0 || source.invisible) return false;

  const cull = renderer.chunkMeshManager?.sectionOcclusionCull;
  if (!cull?.hasRegisteredSection) return false;
  const { x, y, z } = position;
  const { width, height } = source;
  const h = renderer.getSectionHeight();
  // At most two sections per axis. Reject malformed bounds rather than
  // expanding the search beyond the entity or iterating untrusted extents.
  if (!Number.isFinite(width) || width <= 0 || width > 16
    || !Number.isFinite(height) || height <= 0 || height > h || !Number.isFinite(h)
    || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return false;
  const radius = width / 2;
  const x0 = Math.floor((x - radius) / 16), x1 = Math.ceil((x + radius) / 16);
  const y0 = Math.floor(y / h), y1 = Math.ceil((y + height) / h);
  const z0 = Math.floor((z - radius) / 16), z1 = Math.ceil((z + radius) / 16);
  if (x1 - x0 === 1 && y1 - y0 === 1 && z1 - z0 === 1) return false;
  for (let dx = 0; dx < 2 && x0 + dx < x1; dx++) {
    for (let dz = 0; dz < 2 && z0 + dz < z1; dz++) {
      for (let dy = 0; dy < 2 && y0 + dy < y1; dy++) {
        const key = renderer.entitySectionKey((x0 + dx) * 16, (y0 + dy) * h, (z0 + dz) * 16);
        // isSectionOcclusionVisible alone returns true for unknown sections.
        if (key !== feetKey && cull.hasRegisteredSection(key) && renderer.isSectionOcclusionVisible(key)) return true;
      }
    }
  }
  return false;
}
