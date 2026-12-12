// node tools/benchmark-room-cutaway.mjs [measured steps]
// CPU cutaway work only. No WebGL, server connection or framebuffer involved.
import { Scene } from 'three';
import Chunks from 'prismarine-chunk';
import MinecraftData from 'minecraft-data';
import { RoomCoverCache } from '../src/modern-viewer/room-cover-cache.js';
import { RoomFloorMask } from '../src/modern-viewer/room-floor-mask.js';
import { createRoomCutawayCap } from '../src/modern-viewer/room-cutaway-cap.js';

const version = '1.21.1';
const steps = Math.min(300, Math.max(10, Number(process.argv[2]) || 30));
const Chunk = Chunks(version);
const stone = MinecraftData(version).blocksByName.stone.defaultState;
const texture = { u: .1, v: .2, su: .01, sv: .01 };
const cube = { elements: [{ from: [0,0,0], to: [16,16,16], faces: { up: { texture } } }] };
const provider = { getAllResolvedModels0_1: () => [[cube]] };
const stats = list => {
  list.sort((a,b) => a-b);
  const percentile = p => +list[Math.ceil(p*list.length)-1].toFixed(3);
  return { p50: percentile(.5), p95: percentile(.95) };
};

for (const terrain of ['corridor', 'hall']) {
  const cache = new RoomCoverCache(version);
  // A 5-wide mined passage through solid rock and a large open cave.
  for (let z0 = -112; z0 <= 96; z0 += 16) {
    const chunk = new Chunk();
    for (let x=0; x<16; x++) for (let z=0; z<16; z++) {
      const wall = terrain === 'corridor' && Math.abs(z0 + z) > 2;
      for (let y=63; y<=66; y++) if (wall || y === 63 || y === 66) chunk.setBlockStateId({x,y,z}, stone);
    }
    const raw = chunk.toJson();
    for (let x0 = -112; x0 <= 96; x0 += 16) cache.ingestColumn(x0,z0,raw);
  }
  const world = { scene:new Scene(), material:{map:null}, resourcesManager:{ currentResources:{ worldBlockProvider:provider } } };
  const floor = new RoomFloorMask(cache);
  const cap = createRoomCutawayCap(world, () => cache);
  for (const radius of [16, 48, 96]) {
    const combined = [], mask = [], surface = [];
    for (let i = -10; i < steps; i++) {
      const center = { x: i % 12, y: 64, z: 0 };
      const camera = { x: center.x + 8, y: 74, z: 8 };
      const begin = performance.now();
      const roomMask = floor.update(center,radius);
      const mid = performance.now();
      cap.update({center, camera, roomMask, radius},true);
      const end = performance.now();
      if (i<0) continue;
      combined.push(end - begin); mask.push(mid - begin); surface.push(end - mid);
    }
    console.log(JSON.stringify({terrain, radius, steps, faces:cap.diagnostics.faces, open:floor.current.openCells,
      maskMs:stats(mask), surfaceMs:stats(surface), combinedMs:stats(combined)}));
  }
  cap.dispose();
}
