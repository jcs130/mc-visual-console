import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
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
