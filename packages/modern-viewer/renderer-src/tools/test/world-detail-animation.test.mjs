import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { createBatRig, poseBat } from '../../src/modern-viewer/bat-motion.js';
import { nearbyTorches, torchTip } from '../../src/modern-viewer/torch-effects.js';
import { AtlasAnimationClock } from '../../src/modern-viewer/resource-packs/atlas-animation.js';
import { resolveAtlasTarget } from '../../src/modern-viewer/resource-packs/atlas-gpu.js';
import { unrenderedGuardChunkOrigins } from '../../src/modern-viewer/chunk-loading-guard.js';
import { JAVA_26_2_BLOCK_MODEL_ALIASES, withJava26_2CompatibleBlockModels } from '../viewer-java26-2-models.mjs';

test('bat alternates independent wing tips then hangs without carrying flight offsets into rest', () => {
  const rig = createBatRig(new THREE.MeshBasicMaterial());
  const right = rig.bones.get('right_wing'), tip = rig.bones.get('right_wing_tip');
  assert.equal(tip.parent, right);
  poseBat(rig, false, .125);
  assert.ok(right.rotation.y < -.9);
  poseBat(rig, false, .25);
  assert.ok(right.rotation.y > .8);
  poseBat(rig, true, 2);
  const rest = right.rotation.y;
  assert.equal(rig.bones.get('head').rotation.x, Math.PI);
  poseBat(rig, true, 2.25);
  assert.equal(right.rotation.y, rest);
  poseBat(rig, false, 3);
  assert.equal(rig.bones.get('head').rotation.x, 0);
  assert.equal(rig.bones.get('right_wing').position.z, 0);
});

test('negative chunk coordinates, wall tip and a redstone torch switching off', () => {
  const state = { lit: true, facing: 'east' };
  const column = { getBlockStateId: p => p.x === 15 && p.y === 1 && p.z === 0 ? 7 : 0,
    getBlock: () => ({ getProperties: () => state }) };
  const grid = { columns: new Map([['-16,0', column]]), minY: 0, maxY: 4 };
  const registry = { blocksByStateId: { 7: { name: 'redstone_wall_torch' } } };
  assert.deepEqual(nearbyTorches(grid, registry, -1, 1, 0), [{ type: 'redstone_torch', x: -.77, y: 1.92, z: .5 }]);
  state.lit = false;
  assert.deepEqual(nearbyTorches(grid, registry, -1, 1, 0), []);
  assert.equal(torchTip('soul_torch', {}, 0, 5, 0).y, 5.7);
  grid.columns.clear();
  assert.deepEqual(nearbyTorches(grid, registry, -1, 1, 0), []);
});

test('shipped Java 1.21.11 animation manifest updates both water tiles without writing block frames into inventory icons', async () => {
  const manifest = JSON.parse(await readFile(new URL('../../../asset-packs/java-1.21.11/public/atlas-animations.json', import.meta.url)));
  assert.equal(manifest.minecraftVersion, '1.21.11');
  const clock = new AtlasAnimationClock(manifest.sprites);
  const water = new Map();
  for (let i=0;i<64;i++) clock.tick(i, ({row,target,frame}) => {
    if (row.id.startsWith('minecraft:block/')) assert.equal(target.atlas,'blocks');
    if (row.id.includes('block/water_')) {
      if (!water.has(row.id)) water.set(row.id,new Set());
      water.get(row.id).add(frame.index);
    }
  });
  for (const id of ['water_still','water_flow']) assert.ok(water.get('minecraft:block/'+id).size >= 16);
});

test('resolveAtlasTarget remaps manifest coordinates to live repacked blocksAtlasJson and skips missing tiles', () => {
  const dstImage = { width: 4096, height: 4096 };
  const resources = {
    blocksAtlasJson: {
      width: 4096,
      height: 4096,
      suSv: 16 / 4096,
      textures: {
        water_still: { u: 4016 / 4096, v: 16 / 4096, su: 16 / 4096, sv: 16 / 4096 },
        water_flow: { u: 2368 / 4096, v: 3744 / 4096, su: 32 / 4096, sv: 32 / 4096 },
        'gui/sprites/hud/locator_bar_arrow_up': { u: 128 / 4096, v: 256 / 4096, su: 7 / 4096, sv: 5 / 4096 },
        tiny_slot: { u: 64 / 4096, v: 64 / 4096, su: 8 / 4096, sv: 8 / 4096 },
      },
    },
  };
  assert.deepEqual(
    resolveAtlasTarget('minecraft:block/water_still', { atlas: 'blocks', x: 2736, y: 3200, width: 16, height: 16 }, resources, dstImage),
    { atlas: 'blocks', x: 4016, y: 16, width: 16, height: 16 },
  );
  assert.deepEqual(
    resolveAtlasTarget('minecraft:block/water_flow', { atlas: 'blocks', x: 416, y: 2992, width: 32, height: 32 }, resources, dstImage),
    { atlas: 'blocks', x: 2368, y: 3744, width: 32, height: 32 },
  );
  assert.deepEqual(
    resolveAtlasTarget('minecraft:gui/sprites/hud/locator_bar_arrow_up', { atlas: 'blocks', x: 1520, y: 3248, width: 7, height: 5 }, resources, dstImage),
    { atlas: 'blocks', x: 128, y: 256, width: 7, height: 5 },
  );
  // Missing tile or undersized slot must return null so unrelated atlas tiles are never overwritten.
  assert.equal(resolveAtlasTarget('minecraft:block/missing_sprite', { atlas: 'blocks', x: 16, y: 16, width: 16, height: 16 }, resources, dstImage), null);
  assert.equal(resolveAtlasTarget('minecraft:block/tiny_slot', { atlas: 'blocks', x: 16, y: 16, width: 16, height: 16 }, resources, dstImage), null);
  // Without runtime repacked metadata, fall back to static manifest coordinates.
  const staticTarget = { atlas: 'blocks', x: 2736, y: 3200, width: 16, height: 16 };
  assert.equal(resolveAtlasTarget('minecraft:block/water_still', staticTarget, null, dstImage), staticTarget);
});

test('unrenderedGuardChunkOrigins drops guards for columns rendered in global-buffer legacyCullSections', () => {
  const loaded = { '0,0': true, '16,0': true };
  const finished = {};
  const legacyCullSections = new Map([['0,64,0', { visible: true }]]);
  const origins = unrenderedGuardChunkOrigins({ x: 8, z: 8 }, 1, loaded, finished, {}, legacyCullSections);
  const keys = origins.map(({ x, z }) => `${x},${z}`);
  assert.ok(!keys.includes('0,0'), 'rendered global-buffer column should drop its loading guard');
  assert.ok(keys.includes('16,0'), 'loaded column with no rendered section stays guarded');
});

test('withJava26_2CompatibleBlockModels aliases all 30 Java 26.2 blocks onto shipped 1.21.11 states without overwriting native entries', async () => {
  const bsm = JSON.parse(await readFile(new URL('../../../asset-packs/java-1.21.11/render-assets/blockStatesModels.json', import.meta.url)));
  assert.equal(withJava26_2CompatibleBlockModels(bsm, '1.21.1'), bsm);
  const patched = withJava26_2CompatibleBlockModels(bsm, '1.21.11');
  const aliasEntries = Object.entries(JAVA_26_2_BLOCK_MODEL_ALIASES);
  assert.equal(aliasEntries.length, 30);
  for (const [blockName, fallbackName] of aliasEntries) {
    assert.ok(bsm.blockstates.latest[fallbackName], `fallback ${fallbackName} must exist in 1.21.11`);
    assert.deepEqual(patched.blockstates.latest[blockName], bsm.blockstates.latest[fallbackName]);
  }
  const nativeMarker = { variants: { '': { model: 'block/native_sulfur' } } };
  const withNative = withJava26_2CompatibleBlockModels({
    ...bsm,
    blockstates: { ...bsm.blockstates, latest: { ...bsm.blockstates.latest, sulfur: nativeMarker } },
  }, '1.21.11');
  assert.equal(withNative.blockstates.latest.sulfur, nativeMarker);
});
