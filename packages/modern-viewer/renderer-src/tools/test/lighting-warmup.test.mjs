import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Mesh, Scene, PerspectiveCamera, MeshLambertMaterial, MeshStandardMaterial, MeshBasicMaterial, BoxGeometry, ShaderMaterial, Texture } from 'three';
import { createLightingWarmup } from '../../src/modern-viewer/lighting-warmup.js';

const off = { style:'native', shadows:false }, on = { style:'cinematic', shadows:true };
function setup() {
  const scene = new Scene(), camera = new PerspectiveCamera();
  const mesh = new Mesh(new BoxGeometry(), new MeshLambertMaterial());
  const second = new Mesh(mesh.geometry, mesh.material);
  mesh.castShadow = true;
  scene.add(mesh, second);
  const state = { supported:true, lost:false, time:0, compiled:0, cleaned:0, ready:false, reads:0, applied:0 };
  const cachedProgram = {}, properties = new WeakMap();
  properties.set(mesh.material, {currentProgram: cachedProgram});
  const lights = { fill:{visible:false}, rim:{visible:false} }, sun = {castShadow:false};
  const renderer = { shadowMap:{enabled:false}, keepViewerPrograms:true,
    properties, extensions:{has:()=>state.supported}, getContext:()=>({isContextLost:()=>state.lost}), getRenderTarget:()=>null,
    compile(object,cam,target) {
      assert.equal(cam,camera); assert.equal(target,scene);
      assert.equal(lights.fill.visible,true);
      assert.equal(sun.castShadow,true);
      assert.equal(this.shadowMap.enabled,true);
      assert.notEqual(object.material,mesh.material);
      assert.equal(object.geometry,mesh.geometry);
      object.material.addEventListener('dispose',()=>state.cleaned++);
      state.compiled++;
      if(state.fail) throw Error('driver failure');
      const programs = new Map();
      for (const side of [1,2]) programs.set(side, {isReady:()=>state.ready,getUniforms:()=>{
        assert.ok(state.ready); state.reads++;
      }});
      properties.set(object.material,{programs});
    }
  };
  const frames = new Set();
  const api = createLightingWarmup({scene,camera,renderer,directionalLight:sun},lights,()=>state.applied++, {
    frame(fn){frames.add(fn);return fn}, cancel(fn){frames.delete(fn)},clock:()=>state.time,
  });
  const tick = () => {
    const work = [...frames]; frames.clear(); work.forEach(fn=>fn());
    assert.equal(lights.fill.visible,false); assert.equal(sun.castShadow,false);
    assert.equal(renderer.shadowMap.enabled,false); assert.equal(mesh.parent,scene);
    assert.ok(mesh.material instanceof MeshLambertMaterial);
  };
  api.select(off);
  return {api,state,tick,scene,renderer};
}
test('late player and cutaway variants prime once, off scene, in one-compile frame slices',()=>{
  const {api,state,tick,scene,renderer}=setup();
  const bias=()=>{}, cut=()=>{}, variants=[];
  function configure({skin}) {
    for(const mat of [skin.layer1MaterialBiased,skin.layer2MaterialBiased]){
      mat.userData.logDepthBiasApplied=true;
      mat.onBeforeCompile=bias;
    }
  }
  const patch=m=>{m.userData.lanternVisibilityVersion=11;m.onBeforeCompile=cut;return true};
  renderer.compile=proxy=>{
    const m=proxy.material;
    assert.equal(proxy.parent,null);
    variants.push([!!m.map,m.side,m.onBeforeCompile===bias,m.onBeforeCompile===cut,!!proxy.instanceColor,m.vertexColors].join(':'));
    renderer.properties.set(m,{programs:new Map()});
    m.addEventListener('dispose',()=>state.cleaned++);
  };
  api.primeArrival(configure,patch);
  assert.equal(api.pending,false);
  scene.fog={};
  state.supported=false;
  api.primeArrival(configure,patch);
  assert.equal(api.pending,false);
  state.supported=true;
  for(let i=0;i<16;i++){
    api.primeArrival(configure,patch);
    tick();
    assert.equal(variants.length,Math.min(i+1,15));
  }
  assert.equal(new Set(variants).size,15);
  assert.equal(scene.children.length,2);
  assert.equal(state.cleaned,15);
  assert.equal(api.pending,false);
  api.dispose();
});

test('terrain primes patched normal and transparent variants once, without copying textures or mutating uniforms',()=>{
  const {api,state,tick,scene,renderer}=setup();
  const atlas=new Texture();
  atlas.clone=()=>assert.fail('must not clone the atlas');
  const terrain=new ShaderMaterial({uniforms:{atlas:{value:atlas}}});
  const manager={globalBlockBuffer:{mesh:new Mesh(new BoxGeometry(),terrain)}};
  api.terrain(manager);
  assert.equal(api.pending,false);
  const variants=[];
  terrain.userData.lanternVisibilityVersion=1;
  renderer.compile=proxy=>{
    const m=proxy.material;
    assert.notEqual(m,terrain);
    assert.equal(m.uniforms.atlas.value,atlas);
    variants.push([m.transparent, m.uniforms.u_lanternTransparencyPass?.value]);
    renderer.properties.set(m,{programs:new Map()});
  };
  api.terrain(manager);
  tick();tick();tick();
  api.terrain(manager);
  assert.deepEqual(variants,[[false,undefined],[true,1]]);
  assert.equal(terrain.uniforms.u_lanternTransparencyPass,undefined);
  assert.equal(terrain.transparent,false);
  assert.equal(scene.children.length,2);
  assert.equal(api.pending,false);
  assert.equal(state.applied,1);
});
test('hold previous lighting, warm only distinct programs and a shadow caster, never synchronously wait on link',()=>{
  const {api,state,tick,scene}=setup();
  const custom = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  custom.material.onBeforeCompile=()=>assert.fail('custom'); scene.add(custom);
  assert.deepEqual(api.select(on),off);
  tick(); assert.equal(state.compiled,1);
  tick(); tick(); assert.equal(state.compiled,2);
  assert.equal(state.reads,0); assert.equal(state.applied,0);
  state.ready=true;
  tick(); assert.equal(state.reads,2);
  tick(); assert.equal(state.applied,1); assert.equal(state.reads,4);
  assert.equal(state.cleaned,2); assert.equal(api.select(on),on);
  assert.equal(api.pending,false);
});
test('late skin variants are picked up once, with the original arm depth hook and no unlit recompiles',()=>{
  const {api,state,tick,scene,renderer}=setup();
  const add=(material)=>{
    scene.add(new Mesh(scene.children[0].geometry,material));
    renderer.properties.set(material,{currentProgram:{}});
  };
  add(new MeshBasicMaterial());
  api.select(on);tick();tick();
  const skin=new MeshStandardMaterial();
  skin.userData.logDepthBiasApplied=true;
  const bias=skin.onBeforeCompile=()=>{};
  add(skin);
  const hooks=[],compile=renderer.compile.bind(renderer);
  renderer.compile=(obj,...args)=>{hooks.push(obj.material.onBeforeCompile);compile(obj,...args);};
  state.ready=true;
  for(let i=0;i<8;i++)tick();
  assert.deepEqual(hooks,[bias]);
  assert.equal(state.compiled,3);
  assert.equal(state.cleaned,3);
  assert.equal(state.applied,1);
  assert.equal(api.pending,false);
});
test('superseded style, page exit, context loss, deadline, unsupported or broken driver release probes',()=>{
  for(const action of ['revert','dispose','lost','timeout','unsupported','fail']) {
    const {api,state,tick}=setup();
    if(action==='unsupported')state.supported=false;
    if(action==='fail')state.fail=true;
    const pending = api.select(on);
    if(action==='unsupported') assert.equal(pending,on);
    tick();
    if(action==='revert')api.select(off);
    if(action==='dispose')api.dispose();
    if(action==='lost')state.lost=true;
    if(action==='timeout')state.time=2000;
    tick();tick();
    assert.equal(api.pending,false);
    assert.equal(state.compiled,state.cleaned);
    assert.equal(state.applied,['timeout','fail'].includes(action)?1:0);assert.equal(state.reads,0);
  }
});
