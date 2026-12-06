import test from 'node:test';
import assert from 'node:assert/strict';
import { renderedEntityPosition, installRenderedCameraFollow } from '../../src/modern-viewer/rendered-camera-follow.js';
import { EntityPositionTimeline } from '../../src/modern-viewer/entity-position-timeline.js';

test('camera and avatar share the same rendered sample before culling, with scene-origin offsets',()=>{
  const timeline=new EntityPositionTimeline(),root={position:{x:0,y:0,z:0}},origin={x:1000,y:64,z:-300};
  const draws=[],world={entities:{entities:{42:root}},sceneOrigin:{getWorldPosition:r=>({x:r.position.x+origin.x,y:r.position.y+origin.y,z:r.position.z+origin.z})},
    render(){draws.push({actor:renderedEntityPosition(this,42),camera:{...this.camera}});return 'drawn';}};
  const restore=installRenderedCameraFollow(world,()=>{world.camera=renderedEntityPosition(world,42);});
  for(let t=0;t<2000;t+=10){
    if(t%100===0)timeline.push({x:1000+t/250,y:64,z:-300},t);
    const p=timeline.sample(t);for(const k of ['x','y','z'])root.position[k]=p[k]-origin[k];
    assert.equal(world.render(),'drawn');
  }
  for(const d of draws)assert.deepEqual(d.actor,d.camera);
  assert.equal(renderedEntityPosition(world,999),null);
  root.position.x=NaN;assert.equal(renderedEntityPosition(world,42),null);
  restore();world.camera=null;world.render();assert.equal(world.camera,null);
});

test('follow resolves the current interpolated seat before drawing, without re-driving free cameras',()=>{
  const rider={position:{x:0,y:64,z:0},userData:{_passengerVehicleId:'12'}};
  let hullX=0,angle=0,passes=0,followed=null;
  const world={camera:{userData:{}},sceneOrigin:{getWorldPosition:r=>({...r.position})},
    entities:{entities:{7:rider},updateVehiclePassengerPositions(){
      passes++;rider.position.x=hullX-Math.sin(angle)*.2;rider.position.z=-Math.cos(angle)*.2;
    }},render(){this.entities.updateVehiclePassengerPositions();}};
  let target=7;
  const restore=installRenderedCameraFollow(world,()=>{followed=renderedEntityPosition(world,target)},()=>target);
  for(let frame=0;frame<60;frame++){
    hullX+=.1;angle+=.1;world.render();
    assert.deepEqual(followed,rider.position);
  }
  const n=passes;target=8;world.render();assert.equal(passes,n+1);
  target=7;world.camera.userData.offscreenTerrain=true;world.render();assert.equal(passes,n+2);
  world.camera.userData.offscreenTerrain=false;delete rider.userData._passengerVehicleId;
  world.render();assert.equal(passes,n+3);restore();
});
