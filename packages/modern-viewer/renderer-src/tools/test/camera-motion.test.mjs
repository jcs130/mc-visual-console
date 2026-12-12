import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { EntityPositionTimeline as CortiCameraTrack } from '../../src/modern-viewer/entity-position-timeline.js';
import { renderAtTime, renderSampleTime } from '../../src/modern-viewer/render-clock.js';

// The production build appends this module to the client. Supply its two
// imports explicitly when running just the motion functions in a VM.
const motion = readFileSync(new URL('../minecraft-viewer-motion.js', import.meta.url), 'utf8')
  .replace(/^import .* from "\.\/(?:entity-position-timeline|render-clock)\.js";$/gm, '');

function harness(first = false) {
  let now = 0;
  class Vec3 { constructor(x, y, z) { Object.assign(this, { x, y, z }); } }
  const context = { isFirstPersonView: first, performance: { now: () => now }, Vec3,
    document: { hidden: false }, requestAnimationFrame: () => 1 };
  context.CortiCameraTrack = CortiCameraTrack;
  const sample = runInNewContext(`${motion}\ncortiCameraPose`, context);
  const packet = (x, overrides = {}) => ({ pos: new Vec3(x, 64, 0), yaw: 0, pitch: 0, ...overrides });
  return { sample, packet, tick: ms => { now += ms; } };
}

for (const first of [true, false]) {
  test(`${first ? 'first-person' : 'observer'} camera interpolates 20 Hz walking at display cadence`, () => {
    const { sample, packet, tick } = harness(first);
    sample(packet(0), true);
    const outputs = [];
    for (let frame = 1; frame <= 60; frame += 1) {
      tick(1000 / 60);
      outputs.push(sample(packet(Math.floor(frame / 3) * 0.2), false).pos.x);
    }
    const steps = outputs.slice(1).map((x, i) => x - outputs[i]);
    assert.ok(steps.every(step => step >= 0 && step < 0.13));
    assert.ok(steps.filter(step => step > 0.001).length > 50, 'motion continues between network samples');
    assert.ok(outputs.at(-1) > 3.4);
  });

  test(`${first ? 'first-person' : 'observer'} camera keeps constant velocity under jittered 20 Hz updates`, () => {
    const { sample, packet, tick } = harness(first);
    sample(packet(0), true);
    const packets = Array.from({ length: 41 }, (_, i) => ({
      at: i === 0 ? 0 : i * 50 + (i % 2 ? 20 : 0),
      x: i * 0.2,
    }));
    let latest = packets.shift();
    const values = [];
    for (let t = 5; t <= 2000; t += 1000 / 60) {
      tick(1000 / 60);
      while (packets.length && packets[0].at <= t) latest = packets.shift();
      const pose = sample(packet(latest.x), false);
      if (t >= 200 && t <= 1850) values.push(pose.pos.x);
    }
    const steps = values.slice(1).map((x, i) => x - values[i]);
    assert.ok(steps.every(s => s > 0.02 && s < 0.14), `jittered steps stay smooth: ${Math.min(...steps)}..${Math.max(...steps)}`);
  });
}

test('observer focus changes and teleports snap instead of sweeping across the map', () => {
  const { sample, packet, tick } = harness();
  sample(packet(0, { cameraTarget: 'self' }), true);
  tick(16);
  assert.equal(sample(packet(4, { cameraTarget: 'npc:8' }), false).pos.x, 4);
  tick(16);
  assert.equal(sample(packet(6, { cameraTarget: 'npc:8', teleport: true }), false).pos.x, 6);
});

test('first-person rotation takes the short path across the yaw boundary', () => {
  const { sample, packet, tick } = harness(true);
  sample(packet(0, { yaw: Math.PI - 0.02 }), true);
  tick(16);
  const next = sample(packet(0, { yaw: -Math.PI + 0.02 }), false);
  assert.ok(next.yaw > Math.PI - 0.02 && next.yaw < Math.PI + 0.02);
});

test('first-person camera follows real draw frames in the background and leaves offscreen/manual poses untouched', () => {
  let now = 0, frame = 0;
  class Vec3 { constructor(x, y, z) { Object.assign(this, { x, y, z }); } }
  const shown = [], world = { camera:{userData:{}}, render() { shown.push(pose?.pos.x); } };
  const packet = x => ({ pos: new Vec3(x, 64, 0), yaw: 0, pitch: 0 });
  let pose;
  const context = { world, Vec3, CortiCameraTrack, isFirstPersonView:true, isPhotoView:false,
    rendererReady:true, latestPosition:packet(0), manualControlActive:false, document:{hidden:true},
    requestAnimationFrame(){ throw Error('must not schedule another RAF'); },
    performance:{now:()=>now}, cortiFrameTime:()=>frame,
    applyPosition(_instant,animatedFrame) {
      if (animatedFrame) assert.equal(world.camera.userData.offscreenTerrain,false);
      pose=update();
    } };
  const update = runInNewContext(`${motion}
    installCortiFirstPersonFollow(world);
    () => {
      const pose = cortiCameraPose(latestPosition,false);
      if(!pose.settled) scheduleCortiCameraFrame();
      return pose;
    }`, context);
  pose=update();
  now=50; context.latestPosition=packet(.2); pose=update();
  assert.equal(pose.defer,true, 'defer routine socket updates to the renderer');
  world.camera.userData.offscreenTerrain=true;
  frame=92;now=184;world.render();
  assert.equal(shown.at(-1),0);
  world.camera.userData.offscreenTerrain=false;
  frame=100;world.render();
  assert.ok(Math.abs(shown.at(-1)-.08)<1e-8,'sample at draw time 100 and not the later CPU time 184');
  frame=120;world.render();
  assert.ok(Math.abs(shown.at(-1)-.16)<1e-8);
  frame=140;world.render();
  assert.equal(shown.at(-1),.2);
  context.latestPosition={...packet(2),teleport:true};pose=update();world.render();
  assert.equal(shown.at(-1),2,'a small authoritative teleport snaps immediately');
  context.latestPosition=packet(2.5);context.manualControlActive=true;pose=update();world.render();
  assert.equal(shown.at(-1),2.5,'no smoothing during operator takeover');
});

function builtClient() {
  const clientSource = readFileSync(new URL('../../src/modern-viewer/client.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const builder = readFileSync(new URL('../build-minecraft-viewer-client.mjs', import.meta.url), 'utf8');
  const adaptation = builder.slice(builder.indexOf('const adaptedClient ='), builder.indexOf('const changedClient ='));
  const potionRenderAnchor = '  worldView.emit(isMove ? "entityMoved" : "entity",\n    isMove ? normalized : rendererEntityEquipment(normalized, globalThis.mcData?.itemsByName));';
  const adapted = runInNewContext(`${adaptation}\nadaptedClient`, { clientSource, potionRenderAnchor, version: '1.21.1' });
  const start = adapted.indexOf('function applyPosition(');
  const end = adapted.indexOf('\nfunction focusEntityById(', start);
  return { adapted, applySource: adapted.slice(start,end) };
}

test('built first-person camera coalesces packets into one draw but immediately updates authoritative chunks and hands',()=>{
  const {adapted,applySource}=builtClient();
  const start=adapted.indexOf('    if (usesWorldAvatar) {\n      installRenderedCameraFollow(');
  const end=adapted.indexOf('    if (dungeonRoomCoverCache) installCameraWater(', start);
  assert.ok(start>=0 && end>start);
  class Vec3 { constructor(x,y,z){Object.assign(this,{x,y,z});} }
  const cameras=[],chunks=[],hands=[];
  let now=0;
  const world={camera:{userData:{}},render(){}};
  const frameRenderer={frameRender(){world.render();}};
  const packet=(x,teleport=false)=>({pos:new Vec3(x,64,0),yaw:0,pitch:0,teleport});
  const context={world, Vec3, CortiCameraTrack,cortiFrameTime:renderSampleTime,
    performance:{now:()=>now},document:{hidden:true},rendererReady:true,usesWorldAvatar:false,
    isFirstPersonView:true,isPhotoView:false,isObsOverlay:false,manualControlActive:false,
    viewer:{updateCamera:(pos,yaw,pitch,opts)=>cameras.push({x:pos.x,instant:opts.instant})},
    pendingPlayerEntity:{},latestPosition:packet(0),
    worldView:{emit:(_,data)=>chunks.push(data.pos.x)},
    requestAnimationFrame(){throw Error('second RAF')},publishCameraDataset(){},scheduleNpcPanelRender(){},
    refreshChunkLoadingGuards(){},publishFirstPersonEntity(){hands.push(context.pendingPlayerEntity.pos.x);} };
  const apply=runInNewContext(`${motion}\n${applySource}\n${adapted.slice(start,end)}\napplyPosition`,context);
  apply(true);
  for(const x of [.2,.4]){
    now+=50;
    context.latestPosition=packet(x);
    apply();
  }
  assert.deepEqual(chunks,[0,.2,.4]);
  assert.deepEqual(hands,chunks);
  assert.equal(cameras.length,1,'only the initial pose is immediate');
  now=162;
  renderAtTime(frameRenderer,false,120);
  assert.equal(cameras.length,2);
  assert.ok(Math.abs(cameras[1].x-.16)<1e-9,'the camera uses the shared RAF timestamp');
  renderAtTime(frameRenderer,false,180);
  renderAtTime(frameRenderer,false,200);
  assert.equal(cameras.length,3,'no extra write on a settled frame');
  assert.equal(cameras.at(-1).x,.4);
  assert.equal(hands.length,3);
  assert.equal(chunks.length,3);
  now=201;context.latestPosition=packet(1,true);apply();
  assert.equal(cameras.at(-1).x,1);
  assert.ok(cameras.every(x=>x.instant));
});

test('built observer follows the displayed root without a second smoother or re-streaming chunks', () => {
  const {applySource}=builtClient();
  let now = 0, displayedX=0;
  const camera = [], chunks = [], callbacks = [];
  let guardChecks = 0, panels = 0;
  class Vec3 { constructor(x, y, z) { Object.assign(this, { x, y, z }); } }
  const context = {
    Vec3, performance: { now: () => now }, document: { hidden: false },
    rendererReady: true, latestPosition: { pos: new Vec3(0, 64, 0), yaw: 0, pitch: 0 },
    usesWorldAvatar: true, isFirstPersonView: false, isDungeonView: true, isObsOverlay: false,
    observerFollowReady: true, isFreeOrbitView: false, isGodView: false,
    orbitInitialized: true, orbitYaw: 2.35, orbitPitch: -0.82, orbitDistance: 16,
    focusedCharacterId: null, pendingPlayerEntity: null,
    viewer: { updateCamera: (pos, yaw, pitch, options) => camera.push({ x: pos.x, yaw, pitch, options }) },
    worldView: { emit: (event, data) => chunks.push({ event, data }) },
    resolveObserverTargetPosition: rendered => { assert.equal(rendered,true);return {position:new Vec3(displayedX,64,0)}; },
    applyOrbitCameraOffset() {}, scheduleDungeonOcclusionCheck() {}, publishCameraDataset() {},
    refreshChunkLoadingGuards: () => { guardChecks += 1; },
    scheduleNpcPanelRender: () => { panels += 1; },
    requestAnimationFrame: callback => { callbacks.push(callback); return callbacks.length; },
  };
  context.CortiCameraTrack = CortiCameraTrack;
  const apply = runInNewContext(`${motion}\n${applySource}\napplyPosition`, context);
  apply(true);
  now = 50;
  context.latestPosition = { pos: new Vec3(1, 64, 0), yaw: 0, pitch: 0 };
  apply(false);
  now += 16; displayedX=.2;apply(false,true);
  now += 16; displayedX=.4;apply(false,true);
  assert.deepEqual(camera.map(c=>c.x),[0,.2,.4], 'network arrivals must not write a second camera pose');
  assert.equal(callbacks.length,0,'observer cadence belongs to the renderer frame');
  assert.ok(camera.every(frame => frame.yaw === 2.35 && frame.options.instant === true));
  assert.equal(chunks.length, 2);
  assert.equal(chunks[1].data.pos.x, 1, 'chunk streaming uses the authoritative position');
  assert.equal(context.latestPosition.pos.x, 1);
  assert.equal(guardChecks, 2);
  assert.equal(panels, 2);
});
