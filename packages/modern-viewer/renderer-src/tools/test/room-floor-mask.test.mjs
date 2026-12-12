import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import { RoomFloorMask } from '../../src/modern-viewer/room-floor-mask.js';
import { createCutawayUniforms, cutawayMask, setRoomFloorMask } from '../../src/modern-viewer/room-visibility.js';
import { inUpperCutawayRegion } from '../../src/modern-viewer/self-avatar-camera-visibility.js';
import { RoomCoverCache } from '../../src/modern-viewer/room-cover-cache.js';
import Chunks from 'prismarine-chunk';
import MinecraftData from 'minecraft-data';

const avatar = { x: 0.3, y: 64.3, z: 0.3 };
test('tower walls bound the connected floor, including its roof and one wall cell', () => {
  const cache = { revision: 1, isSolidBlock: (x, y, z) => y === 63 || y === 65 && (Math.abs(x) === 12 || Math.abs(z) === 12) };
  const controller = new RoomFloorMask(cache);
  const mask = controller.update(avatar, 32);
  assert.equal(mask.contains({ x: 10, z: 10 }), true, 'the floor extends beyond the old six-block circle');
  assert.equal(mask.contains({ x: 12, z: 0 }), true, 'upper wall rim is removed');
  assert.equal(mask.isOpen({ x: 12, z: 0 }), false, 'wall boundaries differ from open room columns');
  assert.equal(mask.isOpen({ x: 10, z: 0 }), true);
  assert.equal(mask.contains({ x: 14, z: 0 }), false, 'separate room behind the wall stays intact');
  assert.equal(controller.update(avatar, 32), mask, 'unchanged frames reuse the mask');
  cache.revision++;
  assert.notEqual(controller.update(avatar, 32), mask, 'changed chunks invalidate the floor region');
});

test('floor props inside the room survive foreground wall removal', () => {
  const mask = new RoomFloorMask({ revision: 1, isSolidBlock: (x,y,z) => y === 63 }).update(avatar, 16);
  const settings = { camera: {x:0,y:75,z:10},target:{x:0,y:65,z:0},footY:64.05,cutoffY:65.95,covered:true,roomRadius:16,floorMask:mask };
  assert.equal(cutawayMask({x:2,y:65,z:2},settings),0,'chest height stays visible');
  assert.equal(cutawayMask({x:2,y:70,z:2},settings),1,'roof is removed');
});

test('cliff columns remain opaque even when their height falls inside a wide indoor reveal', () => {
  const cache = { revision: 1, isSolidBlock: (x, y, z) => y === 63 || x >= 4 && x <= 20 && Math.abs(z) <= 10 && y === 65 };
  const mask = new RoomFloorMask(cache).update(avatar, 32);
  assert.equal(mask.contains({ x: 3, z: 0 }), true);
  assert.equal(mask.contains({ x: 4, z: 0 }), false, 'the cliff face is retained with the rock behind it');
  assert.equal(mask.contains({ x: 10, z: 0 }), false, 'mountain interior is excluded');
  const settings = { camera: new Vector3(0, 80, 16), target: new Vector3(0, 65, 0),
    right: new Vector3(1, 0, 0), up: new Vector3(0, 1, 0), forward: new Vector3(0, -1, -1).normalize(),
    footY: 64.05, cutoffY: 65.95, roomRadius: 32, covered: true, floorMask: mask };
  assert.equal(cutawayMask(new Vector3(10, 80, 0), settings), 0);
  assert.equal(cutawayMask(new Vector3(2, 72, 0), settings), 1);
  const region = { center: avatar, camera: { x: 0, z: 16 }, radius: 32, corridorRadius: 0, hitAlong: 1, halfSpan: 0, roomMask: mask };
  assert.equal(inUpperCutawayRegion({ x: 10, z: 0 }, region), false, 'uphill entities follow the same floor boundary');
});

test('an overhang beyond a ledge is excluded when there is no floor to reveal', () => {
  const cache = { revision: 1, isSolidBlock: (x, y, z) => y === 63 && Math.abs(x) < 3 && Math.abs(z) < 3 };
  const mask = new RoomFloorMask(cache).update(avatar, 32);
  assert.equal(mask.contains({ x: 2, z: 2 }), true);
  assert.equal(mask.contains({ x: 10, z: 0 }), false);
});

test('a cave floor follows reachable steps without flooding through rock or into the upper storey', () => {
  const cache = { revision: 1, isSolidBlock(x, y, z) {
    if (Math.abs(z) > 2 || x < -2 || x > 12) return true;
    const floor = 63 + Math.max(0, Math.min(4, Math.floor(x / 2)));
    return y <= floor || y >= floor + 3;
  } };
  const mask = new RoomFloorMask(cache).update(avatar, 16);
  for (const [x, floorY] of [[0, 64], [2, 65], [4, 66], [8, 68]]) {
    assert.equal(mask.contains({ x, z: 0 }), true, `reachable step at ${x}`);
    assert.equal(mask.floorYAt({ x, z: 0 }), floorY);
  }
  assert.equal(mask.contains({ x: 0, z: 3 }), false, 'solid cave walls remain outside the floor');
  assert.equal(mask.floorYAt({ x: 0, z: 3 }), null);
  const camera = new Vector3(0, 80, 16), target = new Vector3(0, 65, 0);
  const settings = { camera, target, right: new Vector3(1, 0, 0), up: new Vector3(0, 1, 0),
    forward: target.clone().sub(camera).normalize(), footY: 64.05, cutoffY: 65.95,
    roomRadius: 16, covered: true, floorMask: mask };
  assert.equal(cutawayMask(new Vector3(4.5, 66, 0.5), settings), 0, 'raised step surface is never cut');
  assert.equal(cutawayMask(new Vector3(4.5, 69, 0.5), settings), 1, 'roof above that step is cut');
});

test('camera-facing rock is cut when it conceals connected cave floor outside its own column', () => {
  const cache = { revision: 1, isSolidBlock: (x, y, z) => y === 63 || z >= 3 && y >= 64 };
  const mask = new RoomFloorMask(cache).update(avatar, 16);
  const camera = new Vector3(0, 80, 16), target = new Vector3(0, 65, 0);
  const settings = { camera, target, right: new Vector3(1, 0, 0), up: new Vector3(0, 1, 0),
    forward: target.clone().sub(camera).normalize(), footY: 64.05, cutoffY: 65.95,
    roomRadius: 16, covered: true, floorMask: mask };
  const floor = new Vector3(5, 64.05, 0);
  const rock = camera.clone().lerp(floor, 0.6);
  assert.equal(mask.contains(rock), false, 'thick rock is not walkable');
  assert.equal(cutawayMask(rock, settings), 1, 'its projected floor is visible');
  assert.equal(cutawayMask(floor, settings), 0, 'the actual floor remains solid');
  assert.equal(cutawayMask(new Vector3(18, 72, 6), settings), 0, 'unrelated mountain stays whole');
  const region = { center: avatar, camera, radius: 16, corridorRadius: 0, hitAlong: 1, halfSpan: 0, roomMask: mask };
  assert.equal(inUpperCutawayRegion(rock, region), true, 'upper entities in the same foreground occluder follow terrain');
  const shift = new Vector3(-4096, -64, 1024);
  const shiftedMask = {
    contains: p => mask.contains(new Vector3(p.x,p.y,p.z).sub(shift)),
    floorYAt: p => { const y=mask.floorYAt(new Vector3(p.x,p.y,p.z).sub(shift)); return y==null?null:y+shift.y; },
  };
  assert.equal(cutawayMask(rock.clone().add(shift), { ...settings, camera: camera.clone().add(shift),
    target: target.clone().add(shift), footY: settings.footY + shift.y, cutoffY: settings.cutoffY + shift.y,
    floorMask: shiftedMask }), 1, 'projected cave cut follows a floating-origin shift');
});

test('room texture reuses its allocation and shares bytes with CPU entity visibility', () => {
  const controller = new RoomFloorMask({ revision: 1, isSolidBlock: (_x,y) => y===63 });
  const uniforms = createCutawayUniforms();
  const first = controller.update(avatar, 16);
  setRoomFloorMask(uniforms, first);
  const texture = uniforms.u_lanternRoomMask.value;
  const moved = controller.update({ ...avatar, x: -128.2, z: -256.7 }, 16);
  setRoomFloorMask(uniforms, moved);
  assert.equal(uniforms.u_lanternRoomMask.value, texture);
  assert.equal(texture.image.data, moved.data);
  assert.equal(moved.contains({ x: -128.2, z: -256.7 }), true);
  assert.equal(moved.contains({ x: 0, z: 0 }), false);
  assert.equal(uniforms.u_lanternRoomMaskEnabled.value, 1);
});

test('unsupported or unloaded space never seeds a reveal; temporary jumps keep the real floor', () => {
  const unknown = new RoomFloorMask({revision:1,isSolidBlock:()=>false}).update(avatar,16);
  assert.equal(unknown.openCells,0); assert.equal(unknown.contains(avatar),false);
  const room=new RoomFloorMask({revision:1,isSolidBlock:(_x,y)=>y===63});
  const first=room.update(avatar,16),bytes=first.data;
  const jump=room.update({...avatar,y:65.4},16);
  assert.equal(jump.floorYAt(avatar),64);assert.equal(jump.data,bytes,'scratch allocation reused while moving');
  assert.equal(room.update({...avatar,y:80},16).openCells,0,'no imaginary floor while flying');
});

test('local floor revision includes wall thickness and floor support, while ignoring distant terrain', () => {
  const version = '1.21.1';
  const {stone,air} = MinecraftData(version).blocksByName;
  const cache = new RoomCoverCache(version);
  const Chunk = Chunks(version);
  cache.ingestColumn(0,0,new Chunk().toJson());
  const room = new RoomFloorMask(cache);
  const center = {x:0, y:64, z:0};
  cache.setBlockStateId(0,63,0,stone.defaultState);
  cache.setBlockStateId(1,65,0,stone.defaultState);
  cache.setBlockStateId(2,65,0,stone.defaultState);
  const first = room.update(center,1);
  assert.equal(first.contains({x:1,z:0}),true);
  cache.setBlockStateId(10,65,0,stone.defaultState);
  cache.setBlockStateId(0,95,0,stone.defaultState);
  assert.equal(room.update(center,1),first);
  cache.setBlockStateId(3,65,0,stone.defaultState);
  assert.equal(room.update(center,1).contains({x:1,z:0}),false);
  cache.setBlockStateId(0,63,0,air.defaultState);
  assert.equal(room.update(center,1).openCells,0);
});
