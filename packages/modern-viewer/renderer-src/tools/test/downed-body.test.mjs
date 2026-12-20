import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { PlayerObject } from 'skinview3d/libs/model.js';
import { motionPoseIdentity, PoseDrivenPlayerAnimation } from '../../src/modern-viewer/avatar-motion.js';
import { PaperYsmPlayers } from '../../src/modern-viewer/paper-ysm.js';
import { createPaperSkinActor } from '../../src/modern-viewer/paper-skin.js';
import { ModernViewerMaids } from '../../src/modern-viewer/paper-maids.js';
import { createTrustedAvatarInstance } from '../../src/modern-viewer/trusted-avatar-assets.js';
import { AvatarRigRegistry } from '../../src/modern-viewer/avatar-rig-registry.js';

const down = {source:'server',pose:'downed',canAct:false};
const up = {source:'server',pose:'standing',canAct:true};
const uuid = '00000000-0000-3000-8000-000000000003';
const frame = {seq:4,capturedAt:1200,onGround:true};
function assertGrounded(root, floor=0) {
  root.updateWorldMatrix(true,true);
  const bounds = new THREE.Box3();
  root.traverseVisible(node => {
    if (node.isMesh) bounds.expandByObject(node);
  });
  assert.ok(Math.abs(bounds.min.y-floor)<.01, `floor ${floor}, mesh bottom ${bounds.min.y}`);
  return bounds;
}

test('same-frame vanilla down and recovery reach the skin rig, in model pixels',()=>{
  const player = new PlayerObject(), parent = new THREE.Group();
  player.position.y=16;
  player.backEquipment=null;
  player.ears.visible=false;
  parent.scale.setScalar(1/16);
  parent.rotation.y=Math.PI;
  parent.add(player);
  const rig = new PoseDrivenPlayerAnimation({now:()=>1200});
  const draw = bodyState => {
    rig.setMotion({...frame,bodyState});
    rig.update(player,.05);
  };
  assert.notEqual(motionPoseIdentity({...frame,bodyState:up}),motionPoseIdentity({...frame,bodyState:down}));
  draw(up);
  draw(down);
  draw(down);
  assert.equal(rig.graph.duplicateSampleCount,1);
  assert.equal(player.rotation.x,Math.PI/2);
  assert.ok(assertGrounded(parent).max.y<.6);
  assert.equal(player._cortiDownedOffset,1-player.position.y/16);
  draw(up);
  assert.equal(player.rotation.x,0);
  assert.equal(player.position.y,16);
  assert.equal(player._cortiDownedOffset,0);
});

test('uploaded skin lies at floor level despite a stale passenger and head pitch, then stands',async()=>{
  const actor=await createPaperSkinActor({skin:{model:'slim'}},'slim',{loadTexture:async()=>new THREE.Texture()});
  try {
    actor.animate({pitch:.8,motion:{riding:true,bodyState:down,horizontalSpeed:4}},50);
    assert.equal(actor.animationState.base,'downed');
    assert.ok(assertGrounded(actor.root).max.y<.6);
    actor.animate({motion:{bodyState:up}},100);
    assert.equal(actor.animationState.base,'idle');
    assert.ok(new THREE.Box3().setFromObject(actor.root).max.y>1.5);
  } finally {actor.dispose();}
});

test('switching appearance while down does not bake the old rotation into the vanilla bind pose',()=>{
  const player=new PlayerObject(), registry=new AvatarRigRegistry();
  player.position.y=16;
  const draw=bodyState=>{
    registry.ensure('local',player).setMotion({...frame,bodyState});
    player.animation.update(player,.05);
  };
  draw(down);
  registry.remove('local');
  draw(up);
  assert.equal(player.rotation.x,0);
  assert.equal(player.position.y,16);
  registry.remove('local');
});

test('alternate GLB body rests on the ground without rotating its contact shadow',()=>{
  const root=new THREE.Group();
  const boneNodes=Object.fromEntries(['hips','head','leftArm','rightArm','leftLeg','rightLeg'].map(name=>[name,new THREE.Group()]));
  root.add(...Object.values(boneNodes),new THREE.Mesh(new THREE.BoxGeometry(.5,2,.4),new THREE.MeshBasicMaterial()));
  const instance=createTrustedAvatarInstance({id:'demo',format:'glb',targetHeight:1.8,rotationY:0},{root,boneNodes},{...frame,bodyState:down});
  try {
    assert.equal(instance.controller.play('swing'),false);
    assert.ok(assertGrounded(root).max.y<.5);
    assert.equal(instance.root.getObjectByName('__lantern_avatar_contact_shadow').rotation.x,-Math.PI/2);
    instance.controller.updateEntity({...frame,bodyState:up});
    assert.equal(instance.controller.play('swing'),true);
    root.updateWorldMatrix(true,true);
    assert.ok(new THREE.Box3().setFromObject(root).max.y>1.5);
  } finally {instance.controller.dispose();}
});

test('remote YSM entity state works without avatarState and outlives velocity packets, but not UUID or epoch changes',()=>{
  const entity={id:7,uuid,bodyState:down,riding:true};
  const players=new PaperYsmPlayers({entity:()=>entity});
  const row={schemaVersion:1,source:'freesia_worker',playerUuid:uuid,entityId:7,epoch:'a',available:true};
  players.state(row);
  players.action({id:7,animation:'oneSwing'},0);
  const sample=players.motionFor(uuid,entity,1);
  assert.equal(sample.bodyState.pose,'downed');
  assert.equal(sample.riding,false);
  assert.equal(sample.swing,undefined);
  delete entity.bodyState;
  assert.equal(players.motionFor(uuid,entity,120000).bodyState.pose,'downed');
  assert.equal(players.motionFor(uuid,{...entity,uuid:'unrelated'},120001).bodyState,undefined);
  players.motion({...row,source:'same_connection_java_protocol',horizontalSpeed:3,sequence:4,swing:{ageSeconds:0}},120002);
  entity.bodyState=up;
  const restored=players.motionFor(uuid,entity,120003);
  assert.equal(restored.bodyState.pose,'standing');
  assert.equal(restored.swing,undefined);
  entity.bodyState=down;
  players.motionFor(uuid,entity,120004);
  delete entity.bodyState;
  players.state({...row,epoch:'b'});
  assert.equal(players.motionFor(uuid,entity,120005).bodyState,undefined);
});

test('YSM companion applies down before the first draw, ignores riding, and recovers without moving',async t=>{
  const encode=x=>({base64:Buffer.from(JSON.stringify(x)).toString('base64')});
  const bytes=Buffer.from(JSON.stringify({model:'m',animation:'a',textures:{main:'t'},files:{
    'ysm.json':encode({spec:2,properties:{free:true}}),
    m:encode({format_version:'1.12.0','minecraft:geometry':[{description:{texture_width:16,texture_height:16},bones:[
      {name:'Head',pivot:[0,24,0],cubes:[{origin:[-4,20,-4],size:[8,8,8],uv:[0,0]}]},
    ]}]}),
    a:encode({format_version:'1.8.0',animations:{idle:{loop:true,bones:{}}}}),t:{base64:''},
  }}));
  const bundleSha256=createHash('sha256').update(bytes).digest('hex');
  const row={uuid,entityId:7,schemaVersion:1,epoch:'a',asset:{format:'ysm-bedrock-original',texture:'main',available:true,bundleSha256}};
  const entity={id:7,uuid,name:'allay',bodyState:down,riding:true,vehicleType:'oak_boat'};
  const parent=new THREE.Group();
  parent.position.set(9,72,-4);
  parent.rotation.y=1.4;
  t.mock.method(THREE.TextureLoader.prototype,'loadAsync',async()=>new THREE.Texture());
  const viewer=new ModernViewerMaids({entity:()=>entity,rendered:()=>parent,fetcher:async()=>({ok:true,arrayBuffer:async()=>bytes})});
  viewer.state(row);
  const actor=await viewer.createYsmMaidActor(row);
  viewer.attach(uuid,actor,parent);
  try {
    const inner=actor.root.children[0];
    assert.equal(inner.rotation.x,Math.PI/2);
    assertGrounded(inner,72);
    entity.riding=false;
    entity.bodyState=up;
    viewer.tick(1000);
    assert.equal(inner.rotation.x,0);
    assert.deepEqual(inner.position.toArray(),[0,0,0]);
  } finally {viewer.clear();}
});
