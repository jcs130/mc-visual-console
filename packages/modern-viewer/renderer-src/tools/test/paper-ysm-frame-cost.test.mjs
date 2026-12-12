import test from 'node:test';
import assert from 'node:assert/strict';
import {Group} from 'three';
import {PaperYsmAnimation,samplePaperYsmClip} from '../../src/modern-viewer/paper-ysm-animation.js';

function model(){
  const bone=new Group();
  return {bones:new Map([['Root',bone]]),initial:new Map([['Root',{position:bone.position.clone(),rotation:bone.rotation.clone()}]]),
    reset(){bone.position.set(0,0,0);bone.rotation.set(0,0,0);bone.scale.setScalar(1);}};
}

const definition={format_version:'1.8.0',animations:{idle:{
  animation_length:1, timeline:{0:'v.cycle=v.cycle+1'},
  bones:{Root:{
    rotation:{0:[0,0,0],0.25:[16,0,-1],0.75:{lerp_mode:'catmullrom',pre:[-8,12,0],post:[16,24,0]},1:[4,3,2]},
    position:{0:['v.x=v.cycle','v.x+1',0],1:['v.x+2','v.x+3','query.health']},
    scale:'1+query.anim_time',
  }},
}}};

test('live YSM layers reuse their private vectors while public and adapted samples stay independent',()=>{
  const receives=[];
  const live=new PaperYsmAnimation(model(),definition);
  const adapted=new PaperYsmAnimation(model(),definition,{adaptMainPose:pose=>receives.push(pose.get('Root'))});
  const clip=live.clip(definition,'idle');
  const outputs=new Set();
  for(const key of Object.keys(clip.tracks[0][1])){
    const sample=clip.tracks[0][1][key];
    clip.tracks[0][1][key]=(...args)=>{const v=sample(...args);outputs.add(v);return v;};
  }
  for(let i=0;i<180;i++){
    const now=i*1000/60, state={health:10+i/20};
    assert.deepEqual(live.apply(state,now),adapted.apply(state,now));
    const actual=live.model.bones.get('Root'),expected=adapted.model.bones.get('Root');
    for(const key of ['position','quaternion','scale'])assert.deepEqual(actual[key].toArray(),expected[key].toArray());
  }
  assert.equal(outputs.size,3,'only one output vector per live channel, not three new arrays per frame');
  assert.equal(live.variables['variable.cycle'],3);
  assert.equal(new Set(receives.map(p=>p.position)).size,180);
  assert.deepEqual(receives[0].position,[1,2,0]);
  const context={queries:{'query.health':10},variables:{}};
  const first=samplePaperYsmClip(clip,0,context).get('Root');
  const next=samplePaperYsmClip(clip,.25,context).get('Root');
  assert.notEqual(first.rotation,next.rotation);
  assert.deepEqual(first.rotation,[0,0,0]);
  assert.deepEqual(next.rotation,[16,0,-1]);
});

test('a missing Molang input invalidates only its own channel and cannot replay a stale vector',()=>{
  const live=new PaperYsmAnimation(model(),definition),root=live.model.bones.get('Root');
  live.apply({health:20},0);
  assert.deepEqual(root.position.toArray(),[1/16,-2/16,0]);
  const report=live.apply({},250);
  assert.deepEqual(report.errors,['YSM_MOLANG_INPUT_UNAVAILABLE:query.health']);
  assert.deepEqual(root.position.toArray(),[0,0,0]);
  assert.equal(root.scale.x,1.25);
  assert.equal(root.rotation.x,16*Math.PI/180);
  assert.deepEqual(live.apply({health:10},500).errors,[]);
  assert.deepEqual(root.position.toArray(),[2/16,-3/16,5/16]);
});
