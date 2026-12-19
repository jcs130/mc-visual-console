import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { installObserverSectionCulling } from '../../src/modern-viewer/observer-section-culling.js';
import { PerspectiveCamera } from 'three';
const require = createRequire(import.meta.url);
const compiled = await build({entryPoints:[require.resolve('minecraft-renderer/src/three/occlusion/sectionOcclusionCull.ts')],bundle:true,write:false,platform:'node',format:'esm'});
const { SectionOcclusionCull } = await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const open = 2**36-1;
function fixture() {
  const cull = new SectionOcclusionCull();
  let room = {x:33,y:2,z:1}, dirty=0;
  const manager={sectionOcclusionCull:cull,markCullDirty(){dirty++},updateCullDirtyFromCamera(){}};
  const controller=installObserverSectionCulling(manager,()=>room);
  for(const [x,mask] of [[0,open],[16,0],[32,open],[48,0],[64,open]])cull.registerSection(`${x},0,0`,mask,x,0,0);
  const params={smartCull:true,cameraWorldX:1,cameraWorldY:2,cameraWorldZ:1,viewDistance:6,sectionHeight:16,worldMinY:0,worldMaxY:256};
  return {cull,manager,controller,params,setRoom:p=>room=p,getDirty:()=>dirty};
}
test('observer camera and revealed room survive, further sealed terrain does not draw',()=>{
  const {cull,params,controller}=fixture();
  const visible=cull.update(params);
  assert.deepEqual([...visible].sort(),['0,0,0','16,0,0','32,0,0','48,0,0']);
  assert.equal(cull.isSectionVisible('64,0,0'),false);
  assert.equal(cull.isSectionVisible('32,0,0'),true);
  assert.equal(cull.isSectionVisible('unknown'),true,'unmeshed is not proof of occlusion');
  for(let i=0;i<60;i++)assert.equal(cull.update({...params,cameraWorldX:1+i/100}),visible);
  assert.equal(controller.diagnostics.rebuilds,1,'no second BFS per rendered frame');
});
test('opening a wall, moving the observed room and disabling culling restore matching draw spans',()=>{
  const {cull,manager,params,setRoom,getDirty}=fixture();
  cull.update(params);
  cull.registerSection('48,0,0',open,48,0,0);
  assert.equal(cull.update(params).has('64,0,0'),true);
  cull.registerSection('48,0,0',0,48,0,0);
  assert.equal(cull.update(params).has('64,0,0'),false);
  setRoom(null);manager.updateCullDirtyFromCamera();
  assert.equal(cull.update(params).has('32,0,0'),false);
  assert.equal(cull.update({...params,smartCull:false}).has('64,0,0'),true,'minimap and overview own their complete pass');
  setRoom({x:65,y:2,z:1});manager.updateCullDirtyFromCamera();
  assert.ok(getDirty()>0); assert.equal(cull.update(params).has('64,0,0'),true);
});
test('removing an observed section, changing distance and disposal invalidate cached room visibility',()=>{
  const {cull,params,controller}=fixture();
  cull.update(params);cull.update({...params,viewDistance:7});assert.equal(controller.diagnostics.rebuilds,2);
  cull.unregisterSection('32,0,0');assert.equal(cull.update(params).has('32,0,0'),false);
  controller.dispose();assert.equal(cull.update(params).has('64,0,0'),false);
});

test('the display camera seeds occlusion while the anchor remains the terrain shader origin',()=>{
  const {cull,manager,params,setRoom,controller}=fixture();
  const camera=new PerspectiveCamera(48,16/9,.1,1000);
  camera.position.set(65,2,1);camera.updateMatrixWorld(true);
  manager.worldRenderer={camera,sceneOrigin:{toWorldX:x=>x,toWorldY:y=>y,toWorldZ:z=>z}};
  setRoom(null);
  assert.equal(cull.update(params).has('64,0,0'),true,'the visible exterior is seeded from the actual observer');
  assert.equal(cull.isSectionVisible('0,0,0'),false,'the sealed anchor is not mistaken for the observer');
  assert.deepEqual(params,{smartCull:true,cameraWorldX:1,cameraWorldY:2,cameraWorldZ:1,viewDistance:6,sectionHeight:16,worldMinY:0,worldMaxY:256},'shader/frustum anchor arguments are unchanged');
  controller.dispose();
});

test('zoom and projection changes dirty observer spans even when the actor and camera rotation stay fixed',()=>{
  const {manager,getDirty}=fixture();
  const camera=new PerspectiveCamera(48,16/9,.1,1000);
  manager.worldRenderer={camera,sceneOrigin:{toWorldX:x=>x-1024,toWorldY:y=>y+64,toWorldZ:z=>z-2048}};
  manager.updateCullDirtyFromCamera(camera,-1024,64,-2048);
  const initial=getDirty();
  manager.updateCullDirtyFromCamera(camera,-1024,64,-2048);
  assert.equal(getDirty(),initial,'unchanged frames reuse draw spans');
  camera.position.z=32;camera.updateMatrixWorld(true);
  manager.updateCullDirtyFromCamera(camera,-1024,64,-2048);
  assert.equal(getDirty(),initial+1,'observer dolly invalidates the frustum');
  camera.aspect=.6;camera.updateProjectionMatrix();
  manager.updateCullDirtyFromCamera(camera,-1024,64,-2048);
  assert.equal(getDirty(),initial+2,'resize invalidates the frustum');
});

test('unreceived observer sections cannot prove that received terrain is hidden',()=>{
  const {cull,manager,params,setRoom}=fixture();
  const camera=new PerspectiveCamera();camera.position.set(300,100,300);camera.updateMatrixWorld(true);
  manager.worldRenderer={camera,sceneOrigin:{toWorldX:x=>x,toWorldY:y=>y,toWorldZ:z=>z}};
  setRoom(null);
  assert.equal(cull.update(params).size,5,'retain received sections for the normal frustum pass');
});

test('first-person eye entering an unmeshed cave section retains walls without waiting for the quality sampler',()=>{
  const {cull,manager,params,setRoom,controller}=fixture();
  const camera=new PerspectiveCamera(75,16/9,.05,1000);
  manager.worldRenderer={camera,sceneOrigin:{toWorldX:x=>x,toWorldY:y=>y,toWorldZ:z=>z}};
  setRoom(null);
  camera.position.set(1,15.9,1);camera.updateMatrixWorld(true);
  cull.update(params);
  camera.position.y=16.1;camera.updateMatrixWorld(true);
  assert.equal(cull.update(params).size,5,'unknown eye section is not evidence of an occluding roof');
  assert.equal(controller.diagnostics.mode,'unreceived-observer');
  camera.position.y=15.9;camera.updateMatrixWorld(true);
  const restored=cull.update(params);
  assert.equal(restored.has('0,0,0'),true);
  assert.equal(restored.has('64,0,0'),false,'received eye section rebuilds actual connectivity');
  controller.dispose();
});

test('empty-mesh all-air sections keep open visibility for BFS and solid zero-mask empty sections still occlude',()=>{
  const cull = new SectionOcclusionCull();
  let dirty = 0;
  const loadedChunks = { '0,0': true, '16,0': true, '32,0': true };
  const manager = {
    sectionOcclusionCull: cull,
    worldRenderer: { loadedChunks },
    meshes: new Set(),
    markCullDirty() { dirty++; },
    updateCullDirtyFromCamera() {},
    updateSection(sectionKey, geometryData) {
      if (geometryData.blocksCount === 0) {
        // The real manager releases a cull registration only when a mesh object exists.
        if (this.meshes.delete(sectionKey)) cull.unregisterSection(sectionKey);
        return null;
      }
      this.meshes.add(sectionKey);
      cull.registerSection(sectionKey, geometryData.visibilitySet, geometryData.sx, geometryData.sy, geometryData.sz);
      return { sectionKey };
    },
    onChunkRemovedFromGate(chunkKey) { loadedChunks[chunkKey] = false; },
  };
  const controller = installObserverSectionCulling(manager, () => null);
  manager.updateSection('0,0,0', { blocksCount: 4, visibilitySet: open, sx: 8, sy: 8, sz: 8 });
  manager.updateSection('16,0,0', { blocksCount: 0, visibilitySet: open, sx: 24, sy: 8, sz: 8 });
  manager.updateSection('32,0,0', { blocksCount: 4, visibilitySet: open, sx: 40, sy: 8, sz: 8 });
  const params = { smartCull: true, cameraWorldX: 8, cameraWorldY: 8, cameraWorldZ: 8, viewDistance: 6, sectionHeight: 16, worldMinY: 0, worldMaxY: 256 };
  assert.equal(cull.hasRegisteredSection('16,0,0'), true);
  assert.equal(cull.update(params).has('32,0,0'), true, 'all-air empty section passes BFS visibility through');

  manager.updateSection('16,0,0', { blocksCount: 0, visibilitySet: 0, sx: 24, sy: 8, sz: 8 });
  assert.equal(cull.update(params).has('32,0,0'), false, 'zero-mask solid empty section blocks BFS visibility');

  manager.updateSection('16,0,0', { blocksCount: 0, sx: 16, sy: 0, sz: 0 });
  assert.equal(cull.hasRegisteredSection('16,0,0'), false, 'missing mask clears prior evidence');
  manager.updateSection('16,0,0', { blocksCount: 0, visibilitySet: open, sx: 16, sy: 0, sz: 0 });
  manager.onChunkRemovedFromGate('16,0');
  assert.equal(cull.hasRegisteredSection('16,0,0'), false);
  manager.updateSection('16,0,0', { blocksCount: 0, visibilitySet: open, sx: 16, sy: 0, sz: 0 });
  assert.equal(cull.hasRegisteredSection('16,0,0'), false, 'a late worker geometry result cannot restore an unloaded column');
  controller.dispose();
});

test('camera close to a section boundary seeds adjacent open section without leaking through zero-mask walls',()=>{
  const cull = new SectionOcclusionCull();
  const manager = { sectionOcclusionCull: cull, markCullDirty(){}, updateCullDirtyFromCamera(){} };
  const controller = installObserverSectionCulling(manager, () => null);
  // Camera inside (0,0,0) with mask=0 (tunnel corner), close to z=0 boundary toward open (0,0,-16) -> (0,0,-32)
  cull.registerSection('0,0,0', 0, 8, 8, 8);
  cull.registerSection('0,0,-16', open, 8, 8, -8);
  cull.registerSection('0,0,-32', open, 8, 8, -24);
  // Close to x=0 boundary on the other side: solid zero-mask wall (16,0,0) hiding (32,0,0)
  cull.registerSection('16,0,0', 0, 24, 8, 8);
  cull.registerSection('32,0,0', open, 40, 8, 8);

  const visible = cull.update({ smartCull: true, cameraWorldX: 14.25, cameraWorldY: 8, cameraWorldZ: 1.75, viewDistance: 6, sectionHeight: 16, worldMinY: 0, worldMaxY: 256 });
  assert.equal(controller.diagnostics.mode, 'camera-boundary');
  assert.equal(visible.has('0,0,-32'), true, 'adjacent open section at (0,0,-16) is seeded and reveals (0,0,-32)');
  assert.equal(visible.has('32,0,0'), false, 'adjacent solid zero-mask wall at (16,0,0) stays unseeded and occluded');
  controller.dispose();
});

test('re-enabling culling in the same camera section restores occlusion', () => {
  const { cull, controller, params, setRoom } = fixture();
  setRoom(null);
  assert.equal(cull.update(params).has('64,0,0'), false);
  assert.equal(cull.update({ ...params, smartCull: false }).has('64,0,0'), true);
  assert.equal(cull.update(params).has('64,0,0'), false);
  controller.dispose();
});

test('trial tower multi-quadrant room seeds, 4-chunk corner neighbors and temporarily unmeshed room sections prevent mob flicker', () => {
  const cull = new SectionOcclusionCull();
  const camera = new PerspectiveCamera(48, 16 / 9, 0.1, 1000);
  // Exterior dungeon camera is outside the Trial Tower outer wall (-608,48,-320 is solid rock wall with mask=0)
  camera.position.set(-620, 62, -320);
  camera.updateMatrixWorld(true);
  let roomSeed = null;
  const manager = {
    sectionOcclusionCull: cull,
    worldRenderer: { camera, sceneOrigin: { toWorldX: x => x, toWorldY: y => y, toWorldZ: z => z } },
    markCullDirty() {},
    updateCullDirtyFromCamera() {},
  };
  const controller = installObserverSectionCulling(manager, () => roomSeed);
  cull.registerSection('-624,48,-320', open, -616, 56, -312);
  // Register outer tower rock wall (-608,48,-320 and -608,48,-304) with visibilitySet = 0
  cull.registerSection('-608,48,-320', 0, -600, 56, -312);
  cull.registerSection('-608,48,-304', 0, -600, 56, -296);
  // Register interior quadrants of Trial Tower floor around (-592, 48, -304)
  cull.registerSection('-592,48,-320', open, -584, 56, -312);
  cull.registerSection('-592,48,-304', open, -584, 56, -296);
  // Distant sealed room outside Trial Tower must stay culled:
  cull.registerSection('-544,48,-304', 0, -536, 56, -296);
  cull.registerSection('-528,48,-304', open, -520, 56, -296);

  const params = {
    smartCull: true,
    cameraWorldX: -620,
    cameraWorldY: 62,
    cameraWorldZ: -320,
    viewDistance: 6,
    sectionHeight: 16,
    worldMinY: -64,
    worldMaxY: 320,
  };

  // 1) Right after teleport, primary room section (-608,48,-320 -> room at -595,35,-300 -> -608,32,-304) is not yet registered:
  roomSeed = { x: -595, y: 35, z: -300 };
  const unreceived = cull.update(params);
  assert.equal(controller.diagnostics.mode, 'unreceived-room');
  assert.equal(unreceived.has('-592,48,-304'), true, 'unmeshed room section after teleport does not cull room mobs from solid-rock exterior camera');

  // 2) Once room quadrants register, standing near the 4-chunk corner (-592.4, 49.0, -304.4) + multi-section roomMask seeds keep all tower quadrants visible:
  cull.registerSection('-608,48,-320', 0, -600, 56, -312);
  roomSeed = {
    primary: { x: -592.4, y: 49.0, z: -304.4 }, // inside (-608,48,-320) near 4-chunk corner (-592,-304)
    extra: [{ x: -584, y: 49.0, z: -296 }],
  };
  const visible = cull.update(params);
  assert.equal(controller.diagnostics.mode, 'camera-and-room');
  assert.equal(visible.has('-592,48,-304'), true, 'diagonal 4-chunk corner + room section seeds keep mobs across quadrant seam visible');
  assert.equal(visible.has('-592,48,-320'), true, 'adjacent quadrant mobs stay visible');
  assert.equal(visible.has('-528,48,-304'), false, 'distant sealed terrain remains culled');

  // 3) Clearing roomSeed back to single-camera mode invalidates upstream lastCameraKey cleanly:
  roomSeed = null;
  const exteriorOnly = cull.update(params);
  assert.equal(controller.diagnostics.mode, 'camera');
  assert.equal(exteriorOnly.has('-592,48,-304'), false, 'single solid-rock camera culls sealed interior once reveal is off');
  controller.dispose();
});
