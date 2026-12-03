import { describe, expect, it } from 'vitest'
import {
  missingLoadedChunkOrigins,
  pendingChunkOrigins,
  stuckLoadedChunkOrigins,
  unrenderedGuardChunkOrigins,
} from '../packages/modern-viewer/renderer-src/src/modern-viewer/chunk-loading-guard.js'

describe('pendingChunkOrigins', () => {
  it('keeps unfinished neighboring columns covered across negative chunk boundaries', () => {
    const finished = { '-16,-16': true, '0,-16': true }
    expect(pendingChunkOrigins({ x: -0.1, z: -0.1 }, 1, finished)).toEqual([
      { x: -32, z: -32 }, { x: -32, z: -16 }, { x: -32, z: 0 },
      { x: -16, z: -32 }, { x: -16, z: 0 },
      { x: 0, z: -32 }, { x: 0, z: 0 },
    ])
  })

  it('removes every guard once all columns are meshed', () => {
    expect(pendingChunkOrigins({ x: 5, z: 5 }, 0, { '0,0': true })).toEqual([])
  })
})

describe('missingLoadedChunkOrigins', () => {
  it('orders missing chunk columns nearest-first across negative boundaries and caps results', () => {
    const loaded = { '-16,-16': true, '0,-16': true }
    expect(missingLoadedChunkOrigins({ x: -0.1, z: -0.1 }, 1, loaded, 4)).toEqual([
      { x: -32, z: -16 },
      { x: -16, z: -32 },
      { x: -16, z: 0 },
      { x: -32, z: -32 },
    ])
  })

  it('limits repair to the protocol cap and ignores a non-finite window', () => {
    const center = { x: 2, z: 2 };
    expect(missingLoadedChunkOrigins(center, 60, {}, 60)).toHaveLength(16);
    expect(missingLoadedChunkOrigins(center, Infinity, {})).toEqual([]);
    expect(missingLoadedChunkOrigins(center, 2, {}, 0)).toEqual([]);
  })
})

describe('unrenderedGuardChunkOrigins', () => {
  it('hides guard boxes for unfinished columns that already rendered section geometry', () => {
    const center = { x: 8, z: 8 }
    const loaded = { '0,0': true, '16,0': true }
    const finished = {}
    const sectionObjects = { '0,64,0': {} }
    expect(unrenderedGuardChunkOrigins(center, 1, loaded, finished, sectionObjects)).toEqual([
      { x: -16, z: -16 }, { x: -16, z: 0 }, { x: -16, z: 16 },
      { x: 0, z: -16 }, { x: 0, z: 16 },
      { x: 16, z: -16 }, { x: 16, z: 0 }, { x: 16, z: 16 },
    ])
  })
})

describe('stuckLoadedChunkOrigins', () => {
  it('selects old loaded unfinished columns that have no sections waiting in the worker queue', () => {
    const loaded = { '0,0': true, '16,0': true, '-16,0': true, '0,16': true }
    const finished = { '0,0': true }
    const sectionsWaiting = new Map([['16,64,0', 1]])
    const loadedAt = new Map([
      ['0,0', 100],
      ['16,0', 100],
      ['-16,0', 100],
      ['0,16', 4500],
    ])
    expect(stuckLoadedChunkOrigins({ x: 8, z: 8 }, 2, loaded, finished, sectionsWaiting, loadedAt, 5000, 2000, 8)).toEqual([
      { x: -16, z: 0 },
    ])
  })
})
