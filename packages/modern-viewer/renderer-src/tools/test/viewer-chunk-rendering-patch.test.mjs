import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { patchViewerChunkRendering } from '../viewer-chunk-rendering-patch.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rendererPath = path.resolve(__dirname, '../../node_modules/minecraft-renderer/dist/minecraft-renderer.js');

test('patchViewerChunkRendering applies cleanly to bundled minecraft-renderer after worldHeight fix', () => {
  const raw = fs.readFileSync(rendererPath, 'utf8');
  const heightFixed = raw.replace(
    /for\(let ([A-Za-z_$][\w$]*)=this\.worldMinYRender;\1<this\.worldSizeParams\.worldHeight;\1\+=/g,
    (_, variable) => `for(let ${variable}=this.worldMinYRender;${variable}<this.worldSizeParams.minY+this.worldSizeParams.worldHeight;${variable}+=`,
  );
  const patched = patchViewerChunkRendering(heightFixed);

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
