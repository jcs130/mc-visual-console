import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4 } from 'three';
import { inspectSite, createSiteOverlay, attachSiteOverlay } from '../../src/modern-viewer/blueprint-panel.js';
const site = {key:'hut', name:'Hut', size:[2,3,2], anchor:[-11,72,100], matched:3, total:6, layers:['++..','+~-?','.!x.']};
test('the lowest actionable layer wins, unobserved cells and unplanned furniture are not errors', () => {
  const {counts, first} = inspectSite(site);
  assert.equal(first, 1);
  assert.deepEqual(counts, {'+':3,'-':1,'!':1,'~':1,'?':1,x:1,'.':4});
  assert.equal(inspectSite({...site,layers:['++..','+~.?','.!x.']}).first,2);
});
test('stale, malformed or oversized frames cannot draw', () => {
  for (const invalid of [null, {}, {...site, size:[2,2,2]}, {...site, matched:7},
    {...site, layers:['++++','....','a!!!']}, {...site, anchor:[NaN,0,0]}]) assert.equal(inspectSite(invalid),null);
});

test('one instanced overlay covers all stories, separates errors, and leaves optional cells alone', () => {
  const mesh = createSiteOverlay(site);
  assert.equal(mesh.count, 6);
  assert.equal(mesh.material.depthTest, true);
  assert.equal(mesh.material.depthWrite, false);
  assert.equal(mesh.castShadow, false);
  const m = new Matrix4();
  mesh.getMatrixAt(5, m);
  assert.deepEqual(m.elements.slice(12,15), [.5, 2.5, 1.5]);
  const diff = createSiteOverlay(site, 'diff');
  assert.equal(diff.count, 3);
  assert.equal(createSiteOverlay(site, 'off'), null);
  assert.equal(createSiteOverlay({...site,layers:['++++','????','~~~~']}, 'diff'), null);
});

test('scene origin receives absolute world coords exactly once and removal releases GPU buffers', () => {
  let added, removed, disposed = 0;
  const cleanup = attachSiteOverlay({
    addAndTrack(obj) { added = obj; },
    removeAndUntrack(obj) { removed = obj; }
  },site,'all');
  assert.deepEqual(added.position.toArray(),site.anchor);
  for(const obj of [added,added.geometry,added.material]) obj.addEventListener('dispose',()=>disposed++);
  cleanup();
  assert.equal(removed, added);
  assert.equal(disposed,3);
});
