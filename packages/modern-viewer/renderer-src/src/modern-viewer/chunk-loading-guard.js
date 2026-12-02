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

export function missingLoadedChunkOrigins(center, distance, loadedChunks, maxCount = 12) {
  if (!center || !Number.isFinite(center.x) || !Number.isFinite(center.z)) return [];
  const radius = Math.max(0, Math.floor(Number(distance) || 0));
  const limit = Math.max(1, Math.floor(Number(maxCount) || 12));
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
