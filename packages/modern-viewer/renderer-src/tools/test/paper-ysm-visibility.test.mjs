import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import * as THREE from 'three';
import { PaperYsmPlayers, createPaperYsmActor, installPaperYsmRenderGuard } from '../../src/modern-viewer/paper-ysm.js';

const require = createRequire(import.meta.url);
const native = readFileSync(require.resolve('minecraft-renderer/dist/minecraft-renderer.js'), 'utf8');
const match = native.match(/for\(let (\w+) of (\w+)\.children\?\?\[\]\)\1\.name!=="nametag"&&\(\1\.visible=!(\w+)\);/);
assert.ok(match, 'pinned native body visibility contract changed');
const nativeVisibility = runInNewContext(`(function(${match[2]},${match[3]}){${match[0]}})`);

async function fixture() {
  const uuid = '00000000-0000-3000-8000-000000000001';
  const entity = { id: 3, uuid, equipment: [] };
  const rendered = new THREE.Group(), wrapper = new THREE.Group(), vanilla = new THREE.Group(), tag = new THREE.Group();
  wrapper.name = 'mesh'; tag.name = 'nametag'; wrapper.add(vanilla, tag); rendered.add(wrapper);
  const encode = value => ({ base64: Buffer.from(JSON.stringify(value)).toString('base64') });
  const bundle = { schemaVersion: 1, format: 'ysm-bedrock-original', modelId: 'visibility-fixture', assetSha256: 'fixture',
    model: 'm', animation: 'a', textures: { main: 't' }, files: {
      'ysm.json': encode({ spec: 2, properties: { free: true } }),
      m: encode({ format_version: '1.12.0', 'minecraft:geometry': [{ description: { texture_width: 16, texture_height: 16 },
        bones: [{ name: 'Head', pivot: [0, 24, 0], cubes: [{ origin: [-4, 20, -4], size: [8, 8, 8], uv: [0, 0] }] }] }] }),
      a: encode({ format_version: '1.8.0', animations: { idle: { loop: true, bones: {} } } }), t: { base64: '' },
    } };
  const players = new PaperYsmPlayers({ entity: () => entity, rendered: () => rendered,
    createActor: (bundle, texture, opts) => createPaperYsmActor(bundle, texture, { ...opts, loadTexture: async () => new THREE.Texture() }) });
  players.asset(bundle);
  players.state({ schemaVersion: 1, source: 'freesia_worker', playerUuid: uuid, entityId: 3, epoch: 1,
    modelId: bundle.modelId, assetSha256: bundle.assetSha256, texture: 'main', available: true, renderAvailable: true });
  players.tick(0); await new Promise(resolve => setImmediate(resolve)); players.tick(1);
  assert.equal(players.stats().rendered, 1);
  const render = function () { nativeVisibility(wrapper, false); return 17; };
  const world = { entities: { render } };
  return { players, world, render, entity, rendered, vanilla, tag };
}

test('native updates after the animation tick reveal the old body; the render guard suppresses it before drawing', async () => {
  const f = await fixture();
  let guard;
  try {
    assert.equal(f.vanilla.visible, false);
    f.world.entities.render();
    assert.equal(f.vanilla.visible, true, 'reproduce the actual native visibility reset between animation and draw');
    guard = installPaperYsmRenderGuard(f.world, f.players);
    for (let i = 0; i < 120; i++) {
      assert.equal(f.world.entities.render(), 17);
      assert.equal(f.vanilla.visible, false, `draw ${i}`);
      assert.equal(f.tag.visible, true);
      assert.equal(f.rendered.getObjectByName('paper-ysm-player').visible, true);
    }
    f.players.clear();
    f.world.entities.render();
    assert.equal(f.vanilla.visible, true, 'removing the custom model restores the native body');
  } finally { guard?.dispose(); f.players.clear(); }
  assert.equal(f.world.entities.render, f.render);
});

test('a reused entity ID cannot suppress a different player body', async () => {
  const f = await fixture(), guard = installPaperYsmRenderGuard(f.world, f.players);
  try {
    f.entity.uuid = '00000000-0000-3000-8000-000000000002';
    f.world.entities.render();
    assert.equal(f.vanilla.visible, true);
  } finally { guard.dispose(); f.players.clear(); }
});

test('seated YSM head follows native relative look without turning the hull or accumulating yaw',async()=>{
  const f=await fixture();
  try {
    Object.assign(f.entity,{riding:true,vehicleType:'spruce_boat',vehicleId:8});
    Object.assign(f.rendered.userData,{_passengerVehicleId:'8',_remoteBoatRotationApplied:true});
    const hull=new THREE.Group();
    f.players.rendered=id=>id===8?hull:f.rendered;
    f.rendered.playerObject={skin:{head:{rotation:{y:0}}}};
    const head=f.rendered.getObjectByName('Head');
    const direction=()=>new THREE.Vector3(0,0,-1).transformDirection(head.matrixWorld);
    let clock=100;
    for(const body of [0,Math.PI/2,Math.PI,-Math.PI/2,Math.PI-.02])for(const delta of [-.6,.6,0]){
      hull.rotation.y=f.rendered.rotation.y=body;
      f.rendered.userData._networkHeadYaw=body+delta-2*Math.PI;
      for(let j=0;j<3;j++)f.players.tick(clock+=20);
      f.rendered.updateMatrixWorld(true);
      assert.ok(direction().distanceTo(new THREE.Vector3(-Math.sin(body+delta),0,-Math.cos(body+delta)))<1e-8);
      assert.equal(f.rendered.rotation.y,body);
    }
    f.rendered.userData._networkHeadYaw=hull.rotation.y+2.8;
    f.players.tick(clock+=20);
    assert.ok(Math.abs(head.rotation.y+105*Math.PI/180)<1e-8);
    f.entity.vehicleId=9;f.players.tick(clock+=20);
    assert.equal(Math.abs(head.rotation.y),0,'stale seat belongs to a different mount');
    f.entity.vehicleId=null;f.entity.riding=false;f.players.tick(clock+=20);
    assert.equal(Math.abs(head.rotation.y),0,'release the seat on dismount');
  }finally{f.players.clear();}
});

test('brief tracking loss detaches, holds armor only for the same returning UUID and rebinds without recreating', async () => {
  const {players,rendered,entity,vanilla,tag} = await fixture();
  const row = [...players.states.values()][0], uuid = row.playerUuid;
  const actor = players.actors.get(uuid).actor;
  const armor = new THREE.Group(); armor.name = 'geometry_armor_head'; rendered.add(armor);
  players.leaveView({...row, epoch:2});
  assert.equal(players.actors.size,1);
  players.leaveView(row);
  assert.equal(actor.root.parent,null);
  assert.equal(players.actors.size,0);
  players.syncNativeVisibility();
  assert.equal(armor.visible,false);
  assert.equal(tag.visible,true);
  assert.equal(vanilla.visible,false);
  players.waiting.get(uuid).until = 0;
  players.syncNativeVisibility();
  assert.equal(armor.visible,true,'bounded vanilla fallback');
  players.state(row); players.tick(500); players.syncNativeVisibility();
  assert.equal(players.actors.get(uuid).actor,actor);
  assert.equal(armor.visible,false);
  assert.equal(players.stats().resumes,1);
  players.leaveView(row);
  entity.uuid = 'someone-else';
  players.syncNativeVisibility();
  assert.equal(armor.visible,true);
  assert.equal(vanilla.visible,true);
  assert.equal(players.parked.size,0);
  players.clear();
  assert.equal(armor.visible,true);
});

test('native group swaps in one draw, reset, timeout and different epoch cannot resurrect a cached actor', async () => {
  const {players,rendered} = await fixture();
  const row = [...players.states.values()][0], uuid = row.playerUuid;
  const actor = players.actors.get(uuid).actor;
  const replacement = new THREE.Group();
  players.rendered = () => replacement;
  players.syncNativeVisibility();
  assert.equal(actor.root.parent,replacement);
  assert(!rendered.children.includes(actor.root));
  players.leaveView(row);
  players.state({...row,epoch:2});
  players.syncNativeVisibility();
  assert.equal(actor.root.parent,null);
  assert.equal(players.parked.size,0);
  players.clear();
});
