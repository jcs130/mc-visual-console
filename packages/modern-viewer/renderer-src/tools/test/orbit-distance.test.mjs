import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OrbitDistanceFilter } from '../../src/modern-viewer/orbit-distance.js';

const origin = {x:0,y:62,z:1};
test('a wall immediately limits third person, clears smoothly and never overruns a closer hit', () => {
  const camera = new OrbitDistanceFilter();
  const sample = (t, max) => camera.limit(max, camera.sample(4,t,origin,null));
  assert.equal(sample(0,4),4);
  assert.equal(sample(17,.7),.7);
  const next = sample(34,4);
  assert.ok(next>.7 && next<1.1);
  assert.equal(sample(50,.4),.4);
  assert.equal(sample(49,4),.4);
  for (let i=1;i<120;i++) assert.ok(sample(50+i*17,4)<=4);
  assert.equal(sample(2100,4),4);
});

test('2.5D zoom eases in real time and resets on focus changes, jumps and suspension', () => {
  const camera = new OrbitDistanceFilter();
  assert.equal(camera.sample(16,0,origin,2),16);
  const near = camera.sample(8,16,origin,2);
  assert.ok(near<16 && near>14);
  const slower = new OrbitDistanceFilter();
  slower.sample(16,0,origin,2);
  assert.ok(Math.abs(camera.sample(8,32,origin,2)-slower.sample(8,32,origin,2))<1e-6);
  assert.equal(camera.sample(8,48,origin,3),8);
  assert.equal(camera.sample(15,64,{...origin,x:16},3),15);
  assert.equal(camera.sample(24,1064,{...origin,x:16},3),24);
});
