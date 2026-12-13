import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { patchViewerChunkRendering } from '../viewer-chunk-rendering-patch.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rendererPath = path.resolve(__dirname, '../../node_modules/minecraft-renderer/dist/minecraft-renderer.js');

function heightFixedRenderer() {
  const raw = fs.readFileSync(rendererPath, 'utf8');
  return raw.replace(
    /for\(let ([A-Za-z_$][\w$]*)=this\.worldMinYRender;\1<this\.worldSizeParams\.worldHeight;\1\+=/g,
    (_, variable) => `for(let ${variable}=this.worldMinYRender;${variable}<this.worldSizeParams.minY+this.worldSizeParams.worldHeight;${variable}+=`,
  );
}

test('patchViewerChunkRendering applies cleanly to bundled minecraft-renderer after worldHeight fix', () => {
  const patched = patchViewerChunkRendering(heightFixedRenderer());

  assert.equal(patched.includes('hs=4e4'), true);
  assert.equal(patched.includes('hs=5e3'), false);
  assert.equal(patched.includes('this.chunkMeshManager.updateSection(o.key,o.geometry)'), true);
  assert.equal(patched.includes('this.chunkMeshManager.updateSection(t.key,t.geometry)'), true);
  assert.equal(
    patched.includes('function wl(n,e,t,r){let i=b5(n),s=b5(e),o=Math.floor(i.x/16),l=Math.floor(i.z/16),a=Math.floor(s.x/16),v=Math.floor(s.z/16);return Math.abs(a-o)<=t&&Math.abs(v-l)<=t}'),
    true,
  );
  assert.equal(patched.includes('(this._rawCols??=new Map).set(`${e},${t}`,{raw:r,parsed:null,done:new Set})'), true);
  assert.equal(patched.includes('_ensureSec(e,o,t)'), true);
  assert.equal(patched.includes('i?.data.delete(k),this.queuedChunks.delete(k),this.removeColumn(s,o)'), true);
  assert.equal(patched.includes('if(t&&!this.loadedChunks[`${Math.floor(e.x/16)*16},${Math.floor(e.z/16)*16}`])return;'), true);
});

test('patchViewerChunkRendering rejects missing anchors with explicit error codes', () => {
  assert.throws(() => patchViewerChunkRendering('changed'), /VIEWER_CHUNK_EMPTY_SECTION_PENDING_ANCHOR_CHANGED/);
});

function graphClass(bundle) {
  const start = bundle.indexOf('var p5=[0,1,2,3,4,5],mu=');
  const end = bundle.indexOf('var ni=class', start);
  assert.ok(start >= 0 && end > start);
  return runInNewContext(bundle.slice(start, end) + 'ri', { d: (o, k, v) => { o[k] = v; } });
}

test('bundled traversal retains visibility and BFS order through remesh, unload and re-entry', () => {
  const raw = heightFixedRenderer();
  const baseline = raw.replace('return Math.abs(u-c)<=t', 'return true');
  const Reference = graphClass(baseline), Patched = graphClass(patchViewerChunkRendering(raw));
  const before = new Reference(), after = new Patched(), open = 2 ** 36 - 1;
  function register(x, y, z, mask) {
    const record = Object.freeze({ worldX: x + 8, worldY: y + 8, worldZ: z + 8, visibilitySet: mask });
    for (const g of [before, after]) g.registerSection([x,y,z].join(','), record);
  }
  for (let x=-4; x<=4; x++) for (let z=-4; z<=4; z++) for (let y=-4; y<=4; y++) {
    register(16*x,16*y,16*z, !x && !z ? open : [open, 0, 0x3df4c, open][(x+2*y-z)&3]);
  }
  function compare(x, height=16) {
    const p = {smartCull:true, cameraWorldX:x, cameraWorldY:1, cameraWorldZ:1,
      viewDistance:2, sectionHeight:height, worldMinY:-64, worldMaxY:80};
    for (const g of [before, after]) g.invalidate();
    const visible = [...after.update(p)];
    assert.deepEqual(visible, [...before.update(p)]);
    for (const key of visible) assert.equal(after.getStep(key), before.getStep(key));
    return visible;
  }
  assert.ok(compare(0).includes('0,64,0'));
  for (const x of [-32, -0.01, 1, 16, 0]) compare(x);
  for (const g of [before, after]) g.unregisterSection('0,16,0');
  assert.ok(!compare(0).includes('0,16,0'));
  register(0,16,0,0);
  compare(0);
  register(0,16,0,open);
  compare(0, 32);
  compare(0);
});

test('an unrelated remesh does not keep sorting clean water quads; fresh geometry and camera movement do', () => {
  const src = patchViewerChunkRendering(heightFixedRenderer());
  const start = src.indexOf('reorderSectionBlendIndices(e,t,r,i){');
  const end = src.indexOf('applyBlendSort(e,t,r,i,s){',start);
  assert.ok(start > 0 && end > start);
  const sort = runInNewContext('({' + src.slice(start, end) + '}).reorderSectionBlendIndices');
  let calls = 0;
  const slot = { start: 2, count: 4 };
  const buffer = { sectionSlots: new Map([['water', slot]]), pendingReplace: new Map(),
    rangeFullyUploaded: () => true, applyBlendSort: () => calls++, markIndexDirty: () => {} };
  assert.equal(sort.call(buffer, 'water', 0,0,0), true);
  assert.equal(sort.call(buffer, 'water', .6,0,.6), false);
  assert.equal(sort.call(buffer, 'water', 1,0,0), true);
  assert.ok(src.includes('this.sectionSlots.set(e,c),c.viewerBlendSorted=false'));
  slot.viewerBlendSorted = false;
  assert.equal(sort.call(buffer, 'water', 1,0,0), true);
  assert.equal(calls, 3);
});

test('forest buffers avoid linear reallocations while the blend buffer retains small increments', () => {
  const src = patchViewerChunkRendering(heightFixedRenderer());
  const start = src.indexOf('for(;t<e;)t+=');
  const end = src.indexOf(';', start + 12);
  const grow = runInNewContext('(function(t,e){' + src.slice(start,end+1) + 'return t})');
  const pool = { growthIncrementQuads: 128000 };
  assert.equal(grow.call(pool,128000,128001),384000);
  assert.equal(grow.call(pool,384000,384001),768000);
  assert.equal(grow.call({ blendSort:true, growthIncrementQuads:32000 },32000,32001),64000);
});

test('only the sprite extrusion canvas requests CPU pixel reads on creation', () => {
  const src = patchViewerChunkRendering(heightFixedRenderer());
  const start = src.indexOf('function M4(n,e){');
  const end = src.indexOf('function I2(n,e,t={})',start);
  assert.ok(start > 0 && end > start);
  const calls = [];
  const canvas = { width:16, height:16, getContext(kind,opts) {
    calls.push([kind,opts?.willReadFrequently]); return { drawImage(...args) {calls.push(args);} };
  }};
  const crop = runInNewContext(src.slice(start,end) + 'M4', { S4: () => canvas });
  const image = {width:256, height:256};
  assert.equal(crop({image},{u:0,v:0.5,sizeX:1/16,sizeY:1/16}),canvas);
  assert.deepEqual(calls,[['2d',true],[image,0,128,16,16,0,0,16,16]]);
});

test('dense desktop reserve is bounded to one opaque buffer and does not apply to hidden or low memory views', () => {
  const src = patchViewerChunkRendering(heightFixedRenderer());
  const start=src.indexOf('getGlobalLegacyBuffer(){');
  const end=src.indexOf('getGlobalLegacyBlendShaderMaterial(){',start);
  assert.ok(start>0 && end>start);
  const size=(deviceMemory,hardwareConcurrency=12,viewDistance=4,visibilityState='visible')=>{
    const factory=runInNewContext('({' + src.slice(start,end) + '}).getGlobalLegacyBuffer', {
      navigator:{deviceMemory,hardwareConcurrency}, world:{viewDistance}, document:{visibilityState},
      h5:class {constructor(m,s,opts){ this.capacity=opts?.initialCapacityQuads; } setRenderOrigin(){} },
    });
    const owner={getGlobalLegacyShaderMaterial(){}};
    const a=factory.call(owner);
    assert.equal(factory.call(owner),a);
    return a.capacity;
  };
  assert.equal(size(16),1152000);
  assert.equal(size(32,4),undefined);
  assert.equal(size(8),undefined);
  assert.equal(size(undefined),undefined);
  assert.equal(size(32,12,2),undefined);
  assert.equal(size(32,12,4,'hidden'),undefined);
  assert.ok(src.includes('initialCapacityQuads:32e3,growthIncrementQuads:32e3,sortBlend:!0'));
});
