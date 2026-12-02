export function pendingChunkOrigins(
  center: { x: number; z: number } | null,
  distance: number,
  finishedChunks: Record<string, boolean> | null,
): Array<{ x: number; z: number }>

export function unrenderedGuardChunkOrigins(
  center: { x: number; z: number } | null,
  distance: number,
  loadedChunks: Record<string, boolean> | null,
  finishedChunks: Record<string, boolean> | null,
  sectionObjects: Record<string, unknown> | null,
): Array<{ x: number; z: number }>

export function missingLoadedChunkOrigins(
  center: { x: number; z: number } | null,
  distance: number,
  loadedChunks: Record<string, boolean> | null,
  maxCount?: number,
): Array<{ x: number; z: number }>

export function stuckLoadedChunkOrigins(
  center: { x: number; z: number } | null,
  distance: number,
  loadedChunks: Record<string, boolean> | null,
  finishedChunks: Record<string, boolean> | null,
  sectionsWaiting: ReadonlyMap<string, number> | null,
  loadedAt: ReadonlyMap<string, number> | null,
  nowMs: number,
  minAgeMs?: number,
  maxCount?: number,
): Array<{ x: number; z: number }>
