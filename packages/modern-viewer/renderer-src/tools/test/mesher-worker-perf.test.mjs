import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import { patchMesherWorker } from '../mesher-worker-patch.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mesherPath = path.resolve(__dirname, '../../node_modules/minecraft-renderer/src/mesher-legacy/mesher.ts');

test('patchMesherWorker applies time slicing, viewer priority, empty open visibility, and full transferables', () => {
  const source = fs.readFileSync(mesherPath, 'utf8');
  const patched = patchMesherWorker(source);

  assert.equal(patched.includes('const batchMessagesLimit = 16'), true);
  assert.equal(patched.includes("case 'viewerPos':"), true);
  assert.equal(patched.includes('visibilitySet: 68719476735'), true);
  assert.equal(patched.includes('function drainDirtySections()'), true);
  assert.equal(patched.includes('SLICE_BUDGET_MS = 24'), true);
  assert.equal(patched.includes('geometry.indices?.buffer'), true);
  assert.equal(patched.includes('geometry.blend?.positions?.buffer'), true);
  assert.equal(patched.includes('setInterval(() => {'), false);
});

test('patchMesherWorker fails fast if worker source anchors change', () => {
  assert.throws(() => patchMesherWorker('unrelated source'), /MESHER_WORKER_STATE_FIELDS_ANCHOR_CHANGED/);
});

test('mesher resolves each dirty coordinate once per slice and follows the latest viewer with stable ties', () => {
  const source = patchMesherWorker(fs.readFileSync(mesherPath, 'utf8'));
  const priority = source.slice(source.indexOf('function sectionPriority('), source.indexOf('function drainDirtySections()'));
  const dirtySections = new Map(['16,0,0', '-16,0,0', '0,16,0', '0,0,0', '0,0,32'].map(k => [k, 2]));
  const viewerPos = { x: 8, y: 8, z: 8 };
  let parses = 0;
  const sort = vm.runInNewContext(transformSync(priority, {loader:'ts'}).code + '\nsortedDirtySections', {
    dirtySections, viewerPos, parseInt: (v, radix) => { parses++; return parseInt(v, radix); }
  });
  const first = sort();
  assert.deepEqual(Array.from(first, r => r.key), ['0,0,0', '0,16,0', '16,0,0', '-16,0,0', '0,0,32']);
  assert.equal(parses, 3 * dirtySections.size);
  assert.deepEqual({...first[3]}, {key:'-16,0,0', x:-16, y:0, z:0, distance:256});
  dirtySections.delete(first[0].key);
  viewerPos.z = 40;
  assert.equal(sort()[0].key, '0,0,32');
  assert.equal(parses, 3 * (5 + 4));
  assert.equal(dirtySections.get('16,0,0'), 2, 'sorting never consumes pending section acknowledgments');
});
