export function pendingChunkOrigins(center, distance, finishedChunks) {
  if (!center || !Number.isFinite(center.x) || !Number.isFinite(center.z)) return [];
  const cx = Math.floor(center.x / 16);
  const cz = Math.floor(center.z / 16);
  const result = [];
  for (let dx = -distance; dx <= distance; dx++) {
    for (let dz = -distance; dz <= distance; dz++) {
      const x = (cx + dx) * 16;
      const z = (cz + dz) * 16;
      if (!finishedChunks?.[`${x},${z}`]) result.push({ x, z });
    }
  }
  return result;
}

function addSectionKeys(rendered, source) {
  if (!source || typeof source !== 'object') return;
  const keys = typeof source.keys === 'function' ? source.keys() : Object.keys(source);
  for (const sectionKey of keys) {
    if (typeof sectionKey !== 'string') continue;
    const first = sectionKey.indexOf(',');
    const last = sectionKey.lastIndexOf(',');
    if (first > 0 && last > first) {
      rendered.add(`${sectionKey.slice(0, first)},${sectionKey.slice(last + 1)}`);
    }
  }
}

function collectRenderedColumns(sectionObjects, extraRenderedSections = null) {
  const rendered = new Set();
  addSectionKeys(rendered, sectionObjects);
  addSectionKeys(rendered, extraRenderedSections);
  return rendered;
}

export function unrenderedGuardChunkOrigins(center, distance, loadedChunks, finishedChunks, sectionObjects, extraRenderedSections = null) {
  if (!center || !Number.isFinite(center.x) || !Number.isFinite(center.z) || !Number.isFinite(distance) || distance < 0) return [];
  const radius = Math.min(MAX_REPAIR_RADIUS, Math.floor(distance));
  const cx = Math.floor(center.x / 16);
  const cz = Math.floor(center.z / 16);
  const renderedColumns = collectRenderedColumns(sectionObjects, extraRenderedSections);
  const result = [];
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      const x = (cx + dx) * 16;
      const z = (cz + dz) * 16;
      const key = `${x},${z}`;
      if (finishedChunks?.[key]) continue;
      if (loadedChunks?.[key] && renderedColumns.has(key)) continue;
      result.push({ x, z });
    }
  }
  return result;
}

const MAX_REPAIR_COLUMNS = 16;
const MAX_REPAIR_RADIUS = 12;

export function missingLoadedChunkOrigins(center, distance, loadedChunks, maxCount = MAX_REPAIR_COLUMNS) {
  if (!center || !Number.isFinite(center.x) || !Number.isFinite(center.z) ||
      !Number.isFinite(distance) || distance < 0 || !Number.isFinite(maxCount) || maxCount < 1) return [];
  const radius = Math.min(MAX_REPAIR_RADIUS, Math.floor(distance));
  const limit = Math.min(MAX_REPAIR_COLUMNS, Math.floor(maxCount));
  const cx = Math.floor(center.x / 16);
  const cz = Math.floor(center.z / 16);
  const missing = [];
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      const x = (cx + dx) * 16;
      const z = (cz + dz) * 16;
      if (!loadedChunks?.[`${x},${z}`]) missing.push({ x, z, distSq: dx * dx + dz * dz });
    }
  }
  missing.sort((a, b) => a.distSq - b.distSq || a.x - b.x || a.z - b.z);
  return missing.slice(0, limit).map(({ x, z }) => ({ x, z }));
}

export function stuckLoadedChunkOrigins(
  center,
  distance,
  loadedChunks,
  finishedChunks,
  sectionsWaiting,
  loadedAt,
  nowMs,
  minAgeMs = 2000,
  maxCount = 8,
) {
  if (!center || !Number.isFinite(center.x) || !Number.isFinite(center.z) ||
      !Number.isFinite(distance) || distance < 0 || !Number.isFinite(maxCount) || maxCount < 1) return [];
  const radius = Math.min(MAX_REPAIR_RADIUS, Math.floor(distance));
  const limit = Math.min(MAX_REPAIR_COLUMNS, Math.floor(maxCount));
  const cx = Math.floor(center.x / 16);
  const cz = Math.floor(center.z / 16);
  const waitingColumns = new Set();
  if (sectionsWaiting && typeof sectionsWaiting.keys === 'function') {
    for (const sectionKey of sectionsWaiting.keys()) {
      const first = sectionKey.indexOf(',');
      const last = sectionKey.lastIndexOf(',');
      if (first > 0 && last > first) {
        waitingColumns.add(`${sectionKey.slice(0, first)},${sectionKey.slice(last + 1)}`);
      }
    }
  }
  const stuck = [];
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      const x = (cx + dx) * 16;
      const z = (cz + dz) * 16;
      const key = `${x},${z}`;
      if (!loadedChunks?.[key] || finishedChunks?.[key] || waitingColumns.has(key)) continue;
      const since = loadedAt?.get?.(key);
      if (!Number.isFinite(since) || nowMs - since < minAgeMs) continue;
      stuck.push({ x, z, distSq: dx * dx + dz * dz });
    }
  }
  stuck.sort((a, b) => a.distSq - b.distSq || a.x - b.x || a.z - b.z);
  return stuck.slice(0, limit).map(({ x, z }) => ({ x, z }));
}
