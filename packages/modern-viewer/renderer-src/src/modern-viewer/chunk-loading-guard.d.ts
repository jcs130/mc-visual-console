export function pendingChunkOrigins(
  center: { x: number; z: number } | null,
  distance: number,
  finishedChunks: Record<string, boolean> | null,
): Array<{ x: number; z: number }>

export function missingLoadedChunkOrigins(
  center: { x: number; z: number } | null,
  distance: number,
  loadedChunks: Record<string, boolean> | null,
  maxCount?: number,
): Array<{ x: number; z: number }>
