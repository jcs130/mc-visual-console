import { test } from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {patchViewerProgramReuse} from '../viewer-program-reuse.mjs';
import {MeshBasicMaterial, MeshLambertMaterial, ShaderLib} from 'three';
import {patchCutawayMaterial} from '../../src/modern-viewer/room-visibility.js';

const upstream = readFileSync(join(dirname(createRequire(import.meta.url).resolve('three')), 'three.module.js'), 'utf8');
test('stock unlit meshes share lighting variants without dropping fog, map or skinning keys or affecting custom shaders',()=>{
  for(const s of [ShaderLib.basic.vertexShader,ShaderLib.basic.fragmentShader]){
    assert.doesNotMatch(s,/#include <(?:lights|shadowmap)|NUM_(?:DIR|SPOT|POINT|HEMI)/);
  }
  const source=patchViewerProgramReuse(upstream);
  const start=source.indexOf("if (renderer.keepViewerPrograms && shaderID === 'basic'");
  assert.ok(start>0);
  const normalize=Function('MeshBasicMaterial','material','renderer','shaderID','parameters',
    source.slice(start,source.indexOf('return parameters;',start)+18));
  const get=(m,enabled=true,id='basic')=>normalize(MeshBasicMaterial,m,{keepViewerPrograms:enabled},id,
    {numDirLights:2,numHemiLights:1,shadowMapEnabled:true,fog:true,map:true,skinning:true});
  const standard=new MeshBasicMaterial();
  const flat=get(standard);
  assert.deepEqual([flat.numDirLights,flat.numHemiLights,flat.shadowMapEnabled],[0,0,false]);
  assert.ok(flat.fog&&flat.map&&flat.skinning);
  class Custom extends MeshBasicMaterial {}
  const custom=new MeshBasicMaterial();custom.onBeforeCompile=()=>{};
  patchCutawayMaterial(custom,{});
  const guard=new MeshBasicMaterial({transparent:true});
  patchCutawayMaterial(guard,{});
  assert.equal(get(guard).numDirLights,0);
  const shader={...ShaderLib.basic,uniforms:{}};
  guard.onBeforeCompile(shader,{});
  assert.match(shader.fragmentShader,/lanternApplyCutaway/);
  assert.doesNotMatch(shader.fragmentShader,/USE_SHADOWMAP|NUM_(?:DIR|POINT|SPOT|HEMI)/);
  guard.customProgramCacheKey=()=> 'other';
  for(const p of [get(guard),get(new Custom()),get(new MeshLambertMaterial(),true,'lambert'),get(custom),get(standard,false)]){
    assert.equal(p.numDirLights,2);assert.equal(p.shadowMapEnabled,true);
  }
});
function cache(enabled) {
  const source = patchViewerProgramReuse(upstream);
  const body = source.slice(source.indexOf('function acquireProgram( parameters, cacheKey )'),source.indexOf('return {',source.indexOf('_customShaders.dispose();')));
  const decl = source.slice(source.indexOf('const programsMap = new Map();'),source.indexOf('let viewerCacheDisposed = false;')+'let viewerCacheDisposed = false;'.length);
  const create = Function('WebGLProgram','renderer','bindingStates','_customShaders',`
    const programs = [];
    ${decl}
    ${body}
    return {acquire:k=>acquireProgram({},k),release:releaseProgram,dispose,programs};
  `);
  const bindings = [];
  class Program {
    constructor(_,key) {this.cacheKey=key;this.usedTimes=1;this.disposals=0}
    destroy() {this.disposals++}
  }
  return {...create(Program,{keepViewerPrograms:enabled},{releaseStatesOfProgram(p){bindings.push(p)}},{dispose(){}}),bindings};
}
test('reuse honours live references and exact shader keys, releases VAOs and respects renderer disposal',()=>{
  const a=cache(true), b=cache(true);
  const p=a.acquire('fog');assert.equal(a.acquire('fog'),p);
  a.release(p);assert.equal(p.usedTimes,1);assert.equal(a.bindings.length,0);
  a.release(p);assert.equal(a.programs.length,0);assert.deepEqual(a.bindings,[p]);
  assert.notEqual(b.acquire('fog'),p);
  const other=a.acquire('shadow');assert.notEqual(other,p);
  assert.equal(a.acquire('fog'),p);assert.equal(p.usedTimes,1);
  a.release(p);a.dispose();assert.equal(p.disposals,1);assert.equal(other.disposals,0);
  a.release(other);assert.equal(other.disposals,1);
});
test('bounded eviction, no retention for previews, build fails on drift',()=>{
  const a=cache(true), p=a.acquire('0');a.release(p);
  for(let i=1;i<40;i++)a.release(a.acquire(String(i)));
  assert.equal(p.disposals,0);
  a.release(a.acquire('40'));
  assert.equal(p.disposals,1);assert.notEqual(a.acquire('0'),p);
  const b=cache(false), q=b.acquire('q');b.release(q);
  assert.equal(q.disposals,1);assert.notEqual(b.acquire('q'),q);
  assert.throws(()=>patchViewerProgramReuse(''), /lifecycle changed/);
});
