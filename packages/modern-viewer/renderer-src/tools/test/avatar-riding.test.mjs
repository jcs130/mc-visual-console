import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {PlayerObject} from 'skinview3d';
import {PoseDrivenPlayerAnimation} from '../../src/modern-viewer/avatar-motion.js';
import {PaperYsmAnimation} from '../../src/modern-viewer/paper-ysm-animation.js';
import {createPaperYsmActor,PaperYsmPlayers} from '../../src/modern-viewer/paper-ysm.js';
import {createPaperSkinActor} from '../../src/modern-viewer/paper-skin.js';

test('uploaded Slim PNG rides instead of running in a moving boat and resets on dismount',async()=>{
  const actor=await createPaperSkinActor({skin:{model:'slim'}},'slim',{loadTexture:async()=>new THREE.Texture()});
  try {
    actor.animate({motion:{riding:true,horizontalSpeed:6}},1000);
    assert.equal(actor.animationState.base,'ride');
    assert.ok(actor.playerObject.skin.leftLeg.rotation.x < -1.3);
    actor.animate({motion:{riding:false,horizontalSpeed:0}},1100);
    assert.equal(actor.animationState.base,'idle');
    assert.ok(Math.abs(actor.playerObject.skin.leftLeg.rotation.x)<1e-6);
  } finally { actor.dispose(); }
});

test('vanilla passenger changes pose without another position sample and clears on explicit dismount',()=>{
  const player=new PlayerObject(), animation=new PoseDrivenPlayerAnimation({now:()=>1000});
  const frame={seq:7,onGround:true,pos:{x:0,y:64,z:0}};
  const render=vehicle=>{
    animation.setMotion({...frame,vehicle});
    for(let i=0;i<20;i++)animation.update(player,.05);
    player.updateMatrixWorld(true);
  };
  render(null);
  render({id:0});
  for(const leg of [player.skin.leftLeg,player.skin.rightLeg]) {
    const toe=new THREE.Vector3(0,-1,0).transformDirection(leg.matrixWorld);
    assert.ok(toe.z>.85 && Math.abs(toe.y)<.3,JSON.stringify(toe));
  }
  render(null);
  assert.ok(Math.abs(player.skin.leftLeg.rotation.x)<.01);
});

function rig(extra={}) {
  const bones=new Map(['Root','LeftLeg','RightLeg','Head'].map(name=>[name,new THREE.Group()]));
  const initial=new Map([...bones].map(([name,bone])=>[name,bone.clone()]));
  const model={bones,initial,reset(){for(const [name,bone]of bones)bone.copy(initial.get(name));}};
  const clip=x=>({loop:true,bones:{LeftLeg:{rotation:[x,0,0]},RightLeg:{rotation:[x,0,0]}}});
  const animation=new PaperYsmAnimation(model,{format_version:'1.8.0',animations:{
    idle:clip(0),walk:clip(16),swim:clip(60),sleep:clip(5),wave:clip(32),...extra
  }});
  return {animation,bones};
}

test('a scaled YSM boat clip lowering the pelvis stays at vanilla seat height and clears on exit',async()=>{
  const file=value=>({base64:Buffer.from(JSON.stringify(value)).toString('base64')});
  const actor=await createPaperYsmActor({model:'geo',animation:'anim',textures:{main:'png'},files:{
    'ysm.json':file({spec:2,properties:{free:true,width_scale:.8,height_scale:.8}}),
    geo:file({format_version:'1.12.0','minecraft:geometry':[{description:{texture_width:16,texture_height:16},bones:[
      {name:'Root',pivot:[0,0,0]}, {name:'LeftLeg',parent:'Root',pivot:[2,12,0]},
      {name:'RightLeg',parent:'Root',pivot:[-2,12,0]},
    ]}]}),
    anim:file({format_version:'1.8.0',animations:{idle:{bones:{}},boat:{bones:{Root:{position:[0,-6,0]}}}}}),
    png:{base64:''},
  }},'main',{loadTexture:async()=>new THREE.Texture({width:16,height:16})});
  const entity=new THREE.Group();
  entity.position.set(18,-22,37);entity.scale.setScalar(1.2);entity.rotation.y=.7;entity.add(actor.root);
  try {
    const motion={riding:true,vehicleType:'minecraft:oak_boat'};
    for(const now of [0,100,500]){
      actor.animate({motion},now);
      const hip=actor.model.bones.get('LeftLeg').getWorldPosition(new THREE.Vector3());
      assert.ok(Math.abs(entity.worldToLocal(hip).y-.75)<1e-6);
      assert.ok(actor.animationState.presentation.seat.lift>.3);
    }
    actor.animate({motion:{...motion,riding:false}},600);
    assert.equal(actor.root.position.y,0);
    assert.equal(actor.animationState.presentation.seat,undefined);
  }finally{actor.dispose();}
});

test('Paper YSM mount survives motion expiry and dismount wins over stale passenger data',()=>{
  const players=new PaperYsmPlayers(),uuid='one';
  const entity={id:7,riding:true,vehicleType:'minecraft:bamboo_chest_raft'};
  assert.equal(players.motionFor(uuid,entity,4000).vehicleType,entity.vehicleType);
  players.motions.set(uuid,{row:{riding:true,vehicleType:entity.vehicleType},at:4000});
  entity.riding=false;
  const motion=players.motionFor(uuid,entity,4010);
  assert.equal(motion.riding,false);
  assert.equal(motion.vehicleType,null);
});

test('authored boat clip wins over ride, water, gait and leg overlays while the head can still look',()=>{
  const {animation,bones}=rig({
    boat:{bones:{LeftLeg:{rotation:[-65,0,0]},RightLeg:{rotation:[-65,0,0]}}},
    ride:{bones:{LeftLeg:{rotation:[-40,0,0]}}},
  });
  const motion={riding:true,vehicleType:'minecraft:spruce_chest_boat',horizontalSpeed:5,inWater:true,onGround:false,headPitchDegrees:12};
  const result=animation.apply({motion,animation:'wave'},0);
  assert.deepEqual(result.errors,[]);
  assert.equal(result.base,'boat');
  assert.ok(Math.abs(bones.get('LeftLeg').rotation.x+65*Math.PI/180)<1e-6);
  assert.ok(Math.abs(bones.get('Head').rotation.x-12*Math.PI/180)<1e-6);
  assert.equal(animation.apply({motion:{...motion,pose:'sleeping'}},1000).base,'sleep');
});

test('YSM without a riding clip seats both legs facing forward and restores walking on dismount',()=>{
  const {animation,bones}=rig();
  const motion={riding:true,vehicleType:'minecraft:bamboo_raft',horizontalSpeed:6,onGround:true};
  const result=animation.apply({motion},0);
  assert.deepEqual(result.errors,[]);
  assert.equal(result.base,'ride');
  for(const name of ['LeftLeg','RightLeg']) {
    const direction=new THREE.Vector3(0,1,0).applyQuaternion(bones.get(name).quaternion);
    assert.ok(direction.z<-.85,JSON.stringify(direction));
  }
  motion.riding=false;
  animation.apply({motion},500);
  assert.equal(animation.apply({motion},800).base,'walk');
  assert.ok(Math.abs(bones.get('LeftLeg').rotation.x-16*Math.PI/180)<1e-6);
});
