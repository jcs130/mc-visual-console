const OPEN_VISIBILITY_SET = 68719476735;

const replaceOnce = (source, anchor, replacement, label) => {
  const count = source.split(anchor).length - 1;
  if (count !== 1) {
    throw Error(`MESHER_WORKER_${label}_ANCHOR_CHANGED (matches=${count})`);
  }
  return source.replace(anchor, replacement);
};

export function patchMesherWorker(source) {
  let out = source.replaceAll('\r\n', '\n');

  out = replaceOnce(
    out,
    'let workerIndex = 0\nlet world: World\nlet dirtySections = new Map<string, number>()\nlet allDataReady = false',
    'let workerIndex = 0\nlet world: World\nlet dirtySections = new Map<string, number>()\nlet allDataReady = false\nlet viewerPos = { x: 0, y: 64, z: 0 }\nlet drainTimer: ReturnType<typeof setTimeout> | null = null\nconst SLICE_BUDGET_MS = 24',
    'STATE_FIELDS',
  );

  out = replaceOnce(
    out,
    'const batchMessagesLimit = 100',
    'const batchMessagesLimit = 16',
    'BATCH_LIMIT',
  );

  out = replaceOnce(
    out,
    `  const chunk = world.getColumn(x, z)
  if (chunk?.getSection(pos)) {
    dirtySections.set(key, (dirtySections.get(key) || 0) + 1)
  } else {
    postMessage({ type: 'sectionFinished', key, workerIndex })
  }`,
    `  const chunk = world?.getColumn(x, z)
  if (chunk?.getSection(pos)) {
    dirtySections.set(key, (dirtySections.get(key) || 0) + 1)
    scheduleDrain()
  } else {
    if (chunk) {
      postMessage({
        type: 'geometry',
        key,
        geometry: {
          positions: new Float32Array(0),
          normals: new Float32Array(0),
          colors: new Float32Array(0),
          skyLights: new Float32Array(0),
          blockLights: new Float32Array(0),
          uvs: new Float32Array(0),
          indices: new Uint16Array(0),
          sx: x + 8,
          sy: y + 8,
          sz: z + 8,
          blocksCount: 0,
          signs: {},
          heads: {},
          banners: {},
          visibilitySet: ${OPEN_VISIBILITY_SET}
        },
        workerIndex
      })
    }
    postMessage({ type: 'sectionFinished', key, workerIndex })
  }`,
    'SET_SECTION_DIRTY_EMPTY',
  );

  out = replaceOnce(
    out,
    `    case 'mesherData': {
      setMesherData(data.blockstatesModels, data.blocksAtlas, data.config.outputFormat === 'webgpu')
      allDataReady = true
      workerIndex = data.workerIndex

      break
    }`,
    `    case 'mesherData': {
      setMesherData(data.blockstatesModels, data.blocksAtlas, data.config.outputFormat === 'webgpu')
      allDataReady = true
      workerIndex = data.workerIndex
      scheduleDrain()

      break
    }
    case 'viewerPos': {
      if (Number.isFinite(data.x) && Number.isFinite(data.y) && Number.isFinite(data.z)) {
        viewerPos = { x: data.x, y: data.y, z: data.z }
      }
      break
    }`,
    'MESHER_DATA_AND_VIEWER_POS',
  );

  out = replaceOnce(
    out,
    `    case 'reset': {
      world = undefined as any
      // blocksStates = null
      dirtySections = new Map()`,
    `    case 'reset': {
      world = undefined as any
      if (drainTimer !== null) {
        clearTimeout(drainTimer)
        drainTimer = null
      }
      // blocksStates = null
      dirtySections = new Map()`,
    'RESET_TIMER',
  );

  out = replaceOnce(
    out,
    `setInterval(() => {
  if (world === null || !allDataReady) return

  if (dirtySections.size === 0) return
  // console.log(sections.length + ' dirty sections')

  // const start = performance.now()
  for (const key of dirtySections.keys()) {
    const [x, y, z] = key.split(',').map(v => parseInt(v, 10))
    const chunk = world.getColumn(x, z)
    let processTime = 0
    if (chunk?.getSection(new Vec3(x, y, z))) {
      const start = performance.now()
      const geometry = getSectionGeometry(x, y, z, world)
      if (geometry.positions.length > 0 && geometry.indices.length > 0 && world.config.computeWireframeEdges) {
        const wireframeF32 = computeWireframeEdgesJS(geometry.positions as number[], geometry.indices as number[])
        if (wireframeF32.length > 0) {
          geometry.wireframePositions = wireframeF32
        }
      }
      const transferable = [geometry.positions?.buffer, geometry.normals?.buffer, geometry.colors?.buffer, geometry.uvs?.buffer].filter(Boolean)
      if (geometry.wireframePositions) {
        transferable.push(geometry.wireframePositions.buffer)
      }
      //@ts-expect-error
      postMessage({ type: 'geometry', key, geometry, workerIndex }, transferable)
      processTime = performance.now() - start
    } else {
      // console.info('[mesher] Missing section', x, y, z)
    }
    const dirtyTimes = dirtySections.get(key)
    if (!dirtyTimes) throw new Error('dirtySections.get(key) is falsy')
    for (let i = 0; i < dirtyTimes; i++) {
      postMessage({ type: 'sectionFinished', key, workerIndex, processTime })
      processTime = 0
    }
    dirtySections.delete(key)
  }

  // Send new block state model info if any
  if (world.blockStateModelInfo.size > 0) {
    const newBlockStateInfo: Record<string, BlockStateModelInfo> = {}
    for (const [cacheKey, info] of world.blockStateModelInfo) {
      if (!world.sentBlockStateModels.has(cacheKey)) {
        newBlockStateInfo[cacheKey] = info
        world.sentBlockStateModels.add(cacheKey)
      }
    }
    if (Object.keys(newBlockStateInfo).length > 0) {
      postMessage({ type: 'blockStateModelInfo', info: newBlockStateInfo })
    }
  }

  // const time = performance.now() - start
  // console.log(\`Processed \${sections.length} sections in \${time} ms (\${time / sections.length} ms/section)\`)
}, 50)`,
    `function scheduleDrain() {
  if (drainTimer !== null || !world || !allDataReady || dirtySections.size === 0) return
  drainTimer = setTimeout(drainDirtySections, 0)
}

function sectionPriority(key: string) {
  const [x, y, z] = key.split(',').map(v => parseInt(v, 10))
  const dx = x + 8 - viewerPos.x
  const dy = y + 8 - viewerPos.y
  const dz = z + 8 - viewerPos.z
  return { key, x, y, z, distance: dx * dx + dz * dz + dy * dy * 0.25 }
}

function sortedDirtySections() {
  // Parse each key once per slice. Recompute with the current camera so a
  // turn can reprioritize unfinished sections without invalidating geometry.
  return Array.from(dirtySections.keys(), sectionPriority).sort((a, b) => a.distance - b.distance)
}

function drainDirtySections() {
  drainTimer = null
  if (!world || !allDataReady || dirtySections.size === 0) return

  const sliceStart = performance.now()
  const sections = sortedDirtySections()
  let processed = 0

  for (const {key, x, y, z} of sections) {
    if (processed > 0 && performance.now() - sliceStart >= SLICE_BUDGET_MS) break
    processed++
    const chunk = world.getColumn(x, z)
    let processTime = 0
    if (chunk?.getSection(new Vec3(x, y, z))) {
      const start = performance.now()
      const geometry = getSectionGeometry(x, y, z, world)
      if (geometry.positions.length > 0 && geometry.indices.length > 0 && world.config.computeWireframeEdges) {
        const wireframeF32 = computeWireframeEdgesJS(geometry.positions as number[], geometry.indices as number[])
        if (wireframeF32.length > 0) {
          geometry.wireframePositions = wireframeF32
        }
      }
      const transferable = Array.from(new Set([
        geometry.positions?.buffer,
        geometry.normals?.buffer,
        geometry.colors?.buffer,
        geometry.skyLights?.buffer,
        geometry.blockLights?.buffer,
        geometry.uvs?.buffer,
        geometry.indices?.buffer,
        geometry.blend?.positions?.buffer,
        geometry.blend?.normals?.buffer,
        geometry.blend?.colors?.buffer,
        geometry.blend?.skyLights?.buffer,
        geometry.blend?.blockLights?.buffer,
        geometry.blend?.uvs?.buffer,
        geometry.blend?.indices?.buffer,
        geometry.wireframePositions?.buffer,
      ].filter(Boolean)))
      //@ts-expect-error
      postMessage({ type: 'geometry', key, geometry, workerIndex }, transferable)
      processTime = performance.now() - start
    } else if (chunk) {
      postMessage({
        type: 'geometry',
        key,
        geometry: {
          positions: new Float32Array(0),
          normals: new Float32Array(0),
          colors: new Float32Array(0),
          skyLights: new Float32Array(0),
          blockLights: new Float32Array(0),
          uvs: new Float32Array(0),
          indices: new Uint16Array(0),
          sx: x + 8,
          sy: y + 8,
          sz: z + 8,
          blocksCount: 0,
          signs: {},
          heads: {},
          banners: {},
          visibilitySet: ${OPEN_VISIBILITY_SET}
        },
        workerIndex
      })
    }
    const dirtyTimes = dirtySections.get(key)
    if (!dirtyTimes) continue
    for (let i = 0; i < dirtyTimes; i++) {
      postMessage({ type: 'sectionFinished', key, workerIndex, processTime })
      processTime = 0
    }
    dirtySections.delete(key)
  }

  // Send new block state model info if any
  if (world.blockStateModelInfo.size > 0) {
    const newBlockStateInfo: Record<string, BlockStateModelInfo> = {}
    for (const [cacheKey, info] of world.blockStateModelInfo) {
      if (!world.sentBlockStateModels.has(cacheKey)) {
        newBlockStateInfo[cacheKey] = info
        world.sentBlockStateModels.add(cacheKey)
      }
    }
    if (Object.keys(newBlockStateInfo).length > 0) {
      postMessage({ type: 'blockStateModelInfo', info: newBlockStateInfo })
    }
  }

  if (dirtySections.size > 0) scheduleDrain()
}`,
    'TIME_SLICED_DRAIN_LOOP',
  );

  return out;
}
