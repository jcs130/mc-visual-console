import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectSite } from '../../src/modern-viewer/blueprint-panel.js';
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
