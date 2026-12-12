import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoomCap, originalCubeTop, createRoomCutawayCap } from '../../src/modern-viewer/room-cutaway-cap.js';
import { Scene } from 'three';
const texture = { u: .1, v: .2, su: .01, sv: .01 };
const cube = { elements: [{ from: [0,0,0], to: [16,16,16], faces: { up: { texture } } }] };
const provider = { getAllResolvedModels0_1: () => [[cube]] };
const block = { name: 'stone', stateId: 1, getProperties: () => ({}) };
test('solid cut surfaces use exact full-cube model UV and reject unavailable/partial models', () => {
  assert.equal(originalCubeTop(provider, block), texture);
  assert.equal(originalCubeTop({getAllResolvedModels0_1:()=>[]},block),null);
  assert.equal(originalCubeTop({getAllResolvedModels0_1:()=>[[{elements:[{...cube.elements[0],to:[16,8,16]}]}]]},block),null);
  assert.equal(originalCubeTop({getAllResolvedModels0_1:()=>[[{...cube,x:90}]]},block),null);
});
test('negative-coordinate solid interiors close, air and unmeasured space remain open', () => {
  const cap = buildRoomCap({cache:{isOpaqueFullBlock:(x,y,z)=>x===-3&&y===64&&z===-4,blockAt:()=>block},provider,
    center:{x:-2.5,y:64,z:-3.5},camera:{x:-3,y:70,z:3},radius:2});
  assert.equal(cap.faces,1);
  assert.equal(cap.positions.length,18);
  assert.equal(cap.positions[0],0);
  assert.ok(Math.abs(cap.positions[1]-.06)<1e-10);
  assert.deepEqual(cap.origin,{x:-3,y:64,z:-4});
  assert.deepEqual(cap.uvs.slice(0,2),[texture.u,texture.v]);
});

test('a floating roof cannot create an invented foot-level floor',()=>{
  const cap=buildRoomCap({cache:{isOpaqueFullBlock:(_x,y)=>y===65,blockAt:()=>block},provider,
    center:{x:0,y:64,z:0},radius:2});
  assert.equal(cap.faces,0,'air below the ceiling remains actual air');
});

test('a projected foreground cut closes the measured foot-level stone even when the head-level cell is air',()=>{
  const mask={contains:()=>true,floorYAt:()=>64};
  const cap=buildRoomCap({cache:{isOpaqueFullBlock:(x,y,z)=>x===-3&&y===64&&z===-4,blockAt:()=>block},provider,
    center:{x:-2.5,y:64,z:-3.5},camera:{x:-3,y:80,z:12},floorMask:mask,radius:2});
  assert.equal(cap.faces,1,'select the final projected cut height before checking the intersected block');
  assert.ok(Math.abs(cap.positions[1]-.06)<1e-10);
});

test('lower connected steps cannot move the solid closing surface below the globally protected foot plane',()=>{
  const mask={contains:()=>true,floorYAt:()=>60};
  const cap=buildRoomCap({cache:{isOpaqueFullBlock:(x,y,z)=>x===-3&&y===64&&z===-4,blockAt:()=>block},provider,
    center:{x:-2.5,y:64,z:-3.5},camera:{x:-3,y:80,z:12},floorMask:mask,radius:2});
  assert.equal(cap.faces,1);
  assert.ok(Math.abs(cap.positions[1]-.06)<1e-10,'match the shader foot plane instead of exposing the lower interior');
});

test('a moving cut resolves one Block per opaque state, reuses typed storage and drops stale faces', () => {
  let blocks = 0;
  const cache = {
    revision:0,
    opaqueStateId(x,y,z) { return y===64 && x===-2 && (z===0 || (this.revision===0 && z===1)) ? 1 : null; },
    blockAt() { blocks++; return block; },
  };
  const world = { scene:new Scene(), material:{map:null}, resourcesManager:{currentResources:{worldBlockProvider:provider}} };
  const cap = createRoomCutawayCap(world,()=>cache);
  const region = {center:{x:-1.5,y:64,z:.5},camera:{x:-2,z:0},radius:5,roomMask:{contains:()=>true}};
  const mesh = world.scene.children[0];
  cap.update(region,true);
  assert.equal(blocks,1,'air and repeated states never instantiate more blocks');
  assert.equal(cap.diagnostics.faces,2);
  const geometry = mesh.geometry;
  assert.equal(geometry.drawRange.count,12);
  const expected = buildRoomCap({cache:{...cache,isOpaqueFullBlock:(x,y,z)=>cache.opaqueStateId(x,y,z)!==null},provider,center:region.center,radius:5});
  assert.deepEqual(geometry.attributes.uv.array.slice(0,24), Float32Array.from(expected.uvs));
  const worldVertices = expected.positions.map((v,i)=>i%3===1 ? 0 : v);
  assert.deepEqual(geometry.attributes.position.array.slice(0,36),Float32Array.from(worldVertices));
  region.center.y = 64.25;
  cap.update(region,true);
  assert.equal(cap.diagnostics.rebuilds,1,'sub-block changes translate existing geometry');
  assert.equal(mesh.position.y,64.31);
  cache.revision++;
  cap.update(region,true);
  assert.equal(mesh.geometry,geometry);
  assert.equal(geometry.drawRange.count,6);
  assert.deepEqual(geometry.attributes.position.updateRanges,[{start:0,count:18}]);
  region.center.y = 64.97;
  cap.update(region,true);
  assert.equal(mesh.visible,false,'plane crossed the next sampled layer');
  assert.equal(geometry.drawRange.count,0);
  region.center.y = 64;
  region.radius = 18;
  cap.update(region,true);
  assert.notEqual(mesh.geometry,geometry);
  assert.equal(mesh.visible,true);
  assert.equal(cap.diagnostics.faces,1);
  world.sceneOrigin = { toSceneX:x=>x-32, toSceneY:y=>y-16 };
  cap.updateOrigin();
  assert.equal(mesh.position.x,-34);
  assert.ok(Math.abs(mesh.position.y-48.06)<1e-9);
  cap.dispose();
  assert.equal(world.scene.children.length,0);
});
