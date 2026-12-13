const replaceOnce = (source, anchor, replacement, label) => {
  const count = source.split(anchor).length - 1;
  if (count !== 1) {
    throw Error(`VIEWER_CHUNK_${label}_ANCHOR_CHANGED (matches=${count})`);
  }
  return source.replace(anchor, replacement);
};

export function patchViewerChunkRendering(source) {
  let out = source;

  // 1. Forward empty air sections to ChunkMeshManager.updateSection so
  // observer-section-culling can register open visibilitySet masks instead of
  // treating air sections as opaque walls.
  out = replaceOnce(
    out,
    'if(!this.chunkMeshManager.sectionHasRenderableContent(o.geometry)){this.chunkMeshManager.releaseSection(o.key);continue}',
    'if(!this.chunkMeshManager.sectionHasRenderableContent(o.geometry)){this.chunkMeshManager.updateSection(o.key,o.geometry);continue}',
    'EMPTY_SECTION_PENDING',
  );
  out = replaceOnce(
    out,
    'if(!this.chunkMeshManager.sectionHasRenderableContent(t.geometry)){this.chunkMeshManager.releaseSection(t.key);return}',
    'if(!this.chunkMeshManager.sectionHasRenderableContent(t.geometry)){this.chunkMeshManager.updateSection(t.key,t.geometry);return}',
    'EMPTY_SECTION_IMMEDIATE',
  );

  // 2. Remove vertical Y-axis viewDistance clamp in SectionOcclusionGraph.isInViewDistance
  // so tall mountains, deep caves, and 3D observer views keep full column height.
  out = replaceOnce(
    out,
    'function wl(n,e,t,r){let i=b5(n),s=b5(e),o=Math.floor(i.x/16),l=Math.floor(i.z/16),a=Math.floor(s.x/16),v=Math.floor(s.z/16);if(Math.abs(a-o)>t||Math.abs(v-l)>t)return!1;let c=Math.floor(i.y/r),u=Math.floor(s.y/r);return Math.abs(u-c)<=t}',
    'function wl(n,e,t,r){let i=b5(n),s=b5(e),o=Math.floor(i.x/16),l=Math.floor(i.z/16),a=Math.floor(s.x/16),v=Math.floor(s.z/16);return Math.abs(a-o)<=t&&Math.abs(v-l)<=t}',
    'OCCLUSION_VERTICAL_CLAMP',
  );

  // A camera/room traversal can visit thousands of sections from several seeds.
  // Keep the six neighbour keys on the registered record. Never cache occupancy,
  // connectivity or the result set: a remesh or unload must take effect at once.
  out = replaceOnce(out,
    'registerSection(e,t){this.sections.set(e,t),this.needsFullUpdate=!0}',
    'registerSection(e,t){this.sections.set(e,{...t,origin:b5(e),neighbors:null}),this.needsFullUpdate=!0}',
    'OCCLUSION_RECORD');
  out = replaceOnce(out,
    'function pu(n,e,t){let{x:r,y:i,z:s}=b5(n);switch(e)',
    'function pu(n,e,t){let{x:r,y:i,z:s}=n;switch(e)',
    'OCCLUSION_NEIGHBOR');
  out = replaceOnce(out,
    'for(this.initializeQueueForFullUpdate(e,r,t);r.length>0;){let i=r.shift(),s=i.sectionKey;if(!this.sections.has(s))continue;',
    `this.initializeQueueForFullUpdate(e,r,t);
     const eye=b5(e), span=t.viewDistance*16;
     for(let head=0;head<r.length;head++){
       let i=r[head],s=i.sectionKey;
       const record=this.sections.get(s);
       if(!record)continue;
       if(!record.neighbors || record.height!==t.sectionHeight){
         record.height=t.sectionHeight;
         record.neighbors=p5.map(dir=>pu(record.origin,dir,record.height));
       }`,
    'OCCLUSION_QUEUE');
  out = replaceOnce(out,
    'let o=this.sections.get(s)?.visibilitySet??ti;for(let l of p5){let a=pu(s,l,t.sectionHeight);if(!this.sections.has(a)||!wl(e,a,t.viewDistance,t.sectionHeight)||i.hasDirection(ms(l)))continue;',
    `let o=record.visibilitySet??ti;
     for(let l of p5){
       if(i.hasDirection(ms(l)))continue;
       let a=record.neighbors[l];
       const neighbor=this.sections.get(a);
       if(!neighbor || Math.abs(neighbor.origin.x-eye.x)>span || Math.abs(neighbor.origin.z-eye.z)>span)continue;`,
    'OCCLUSION_STEPS');

  // 3. Raise GlobalLegacyBuffer upload budget (5k -> 40k quads/frame) and
  // drain multiple pending dirty ranges in one frame.
  out = replaceOnce(
    out,
    'hs=5e3',
    'hs=4e4',
    'UPLOAD_BUDGET',
  );
  out = replaceOnce(
    out,
    'uploadDirtyRange(){let e=this.pendingRanges[0];if(!e)return;let t=e.start,r=Math.min(e.end-e.start+1,hs),i=t*Te,s=r*Te,o=t*le,l=r*le,a=this.mesh.geometry,v=a.getAttribute("position");v.clearUpdateRanges(),v.addUpdateRange(i*ve,s*ve),v.needsUpdate=!0;let c=a.getAttribute("color");c.clearUpdateRanges(),c.addUpdateRange(i*ve,s*ve),c.needsUpdate=!0;let u=a.getAttribute("a_skyLight");u.clearUpdateRanges(),u.addUpdateRange(i*De,s*De),u.needsUpdate=!0;let h=a.getAttribute("a_blockLight");h.clearUpdateRanges(),h.addUpdateRange(i*De,s*De),h.needsUpdate=!0;let p=a.getAttribute("uv");p.clearUpdateRanges(),p.addUpdateRange(i*pt,s*pt),p.needsUpdate=!0;let m=a.getAttribute("a_origin");m.clearUpdateRanges(),m.addUpdateRange(i*ve,s*ve),m.needsUpdate=!0;let b=a.index;b.clearUpdateRanges(),b.addUpdateRange(o,l),b.needsUpdate=!0,t+r>e.end?this.pendingRanges.shift():e.start=t+r,this.uploadEpoch++}',
    'uploadDirtyRange(){if(!this.pendingRanges.length)return;let a=this.mesh.geometry,v=a.getAttribute("position"),c=a.getAttribute("color"),u=a.getAttribute("a_skyLight"),h=a.getAttribute("a_blockLight"),p=a.getAttribute("uv"),m=a.getAttribute("a_origin"),b=a.index;v.clearUpdateRanges(),c.clearUpdateRanges(),u.clearUpdateRanges(),h.clearUpdateRanges(),p.clearUpdateRanges(),m.clearUpdateRanges(),b.clearUpdateRanges();let rem=hs,sent=!1;for(;this.pendingRanges.length&&rem>0;){let e=this.pendingRanges[0],t=e.start,r=Math.min(e.end-e.start+1,rem),i=t*Te,s=r*Te,o=t*le,l=r*le;v.addUpdateRange(i*ve,s*ve),c.addUpdateRange(i*ve,s*ve),u.addUpdateRange(i*De,s*De),h.addUpdateRange(i*De,s*De),p.addUpdateRange(i*pt,s*pt),m.addUpdateRange(i*ve,s*ve),b.addUpdateRange(o,l),rem-=r,sent=!0,t+r>e.end?this.pendingRanges.shift():e.start=t+r}sent&&(v.needsUpdate=!0,c.needsUpdate=!0,u.needsUpdate=!0,h.needsUpdate=!0,p.needsUpdate=!0,m.needsUpdate=!0,b.needsUpdate=!0,this.uploadEpoch++)}',
    'UPLOAD_DIRTY_RANGE',
  );

  // 4. Lazy per-Y-section CameraCollisionBlockCache: avoid eager synchronous 98k-block
  // scan per column on the main thread; decode only the queried 16x16x16 section (4,096
  // blocks, 24x less work), sharing parsed JSON with RoomCoverCache when available.
  out = replaceOnce(
    out,
    'setVersion(e){this.Chunk=qa(e),this.solidityTable=qi(e),this.sections.clear()}setWorldBounds(e,t){this.worldMinY===e&&this.worldMaxY===t||(this.worldMinY=e,this.worldMaxY=t,this.sections.clear())}clear(){this.sections.clear()}getAllocatedSectionCount(){return this.sections.size}getAllocatedBytes(){return this.sections.size*v8}removeColumn(e,t){let r=kt(this.worldMinY);for(let i=r;i<this.worldMaxY;i+=16)this.sections.delete(N5(e,i,t))}ingestColumn(e,t,r){let i=this.Chunk.fromJson(r),s=new l8(0,0,0);for(let o=this.worldMinY;o<this.worldMaxY;o++){s.y=o;let l=kt(o),a=o-l;for(let v=0;v<16;v++){s.z=v;let c=t+v,u=kt(c),h=c-u;for(let p=0;p<16;p++){s.x=p;let m=i.getBlockStateId(s)||0;if(!Ji(m,this.solidityTable))continue;let b=e+p,k=kt(b),y=N5(k,l,u),_=this.sections.get(y);_||(_=new Uint32Array(j5),this.sections.set(y,_)),Zi(_,Xi(b-k,a,h),!0)}}}}setBlockStateId(e,t,r,i){if(t<this.worldMinY||t>=this.worldMaxY)return;let s=kt(e),o=kt(t),l=kt(r),a=N5(s,o,l),v=Xi(W5(e),t-o,W5(r));if(Ji(i,this.solidityTable)){let h=this.sections.get(a);h||(h=new Uint32Array(j5),this.sections.set(a,h)),Zi(h,v,!0);return}let u=this.sections.get(a);u&&(Zi(u,v,!1),d8(u)&&this.sections.delete(a))}isSolidBlock(e,t,r){if(t<this.worldMinY||t>=this.worldMaxY)return!1;let i=this.sections.get(N5(kt(e),kt(t),kt(r)));return i?c8(i,Xi(W5(e),t-kt(t),W5(r))):!1}',
    'setVersion(e){this.Chunk=qa(e),this.solidityTable=qi(e),this.sections.clear(),this._rawCols?.clear()}setWorldBounds(e,t){let r=e+t;this.worldMinY===e&&this.worldMaxY===r||(this.worldMinY=e,this.worldMaxY=r,this.sections.clear(),this._rawCols?.clear())}clear(){this.sections.clear(),this._rawCols?.clear()}getAllocatedSectionCount(){return this.sections.size}getAllocatedBytes(){return this.sections.size*v8}removeColumn(e,t){this._rawCols?.delete(`${e},${t}`);let r=kt(this.worldMinY);for(let i=r;i<this.worldMaxY;i+=16)this.sections.delete(N5(e,i,t))}ingestColumn(e,t,r){this.removeColumn(e,t),(this._rawCols??=new Map).set(`${e},${t}`,{raw:r,parsed:null,done:new Set})}_ensureSec(e,o,t){let k=`${e},${t}`,entry=this._rawCols?.get(k);if(!entry||entry.done.has(o))return;entry.done.add(o);let Section=this.Chunk?.section;if(!Section?.fromJson){let raw=entry.raw;this._rawCols.delete(k);if(!raw)return;let i=this.Chunk.fromJson(raw),s=new l8(0,0,0);for(let y=this.worldMinY;y<this.worldMaxY;y++){s.y=y;let l=kt(y),a=y-l;for(let v=0;v<16;v++){s.z=v;for(let p=0;p<16;p++){s.x=p;let m=i.getBlockStateId(s)||0;if(!Ji(m,this.solidityTable))continue;let key=N5(e,l,t),_=this.sections.get(key);_||(_=new Uint32Array(j5),this.sections.set(key,_)),Zi(_,Xi(p,a,v),!0)}}}return}let parsed=entry.parsed;if(!parsed){parsed=globalThis.__cortiRoomCoverCache?.getParsedColumn?.(e,t,entry.raw)??(entry.raw?JSON.parse(entry.raw):null);entry.parsed=parsed,entry.raw=null}if(!parsed||!Array.isArray(parsed.sections))return;let idx=Math.floor((o-parsed.minY)/16);if(idx<0||idx>=parsed.sections.length||parsed.sections[idx]==null)return;let sec=Section.fromJson(parsed.sections[idx]),s=new l8(0,0,0),key=N5(e,o,t),_=this.sections.get(key);for(let a=0;a<16;a++){s.y=a;for(let v=0;v<16;v++){s.z=v;for(let p=0;p<16;p++){s.x=p;let m=sec.get(s)||0;if(!Ji(m,this.solidityTable))continue;_||(_=new Uint32Array(j5),this.sections.set(key,_)),Zi(_,Xi(p,a,v),!0)}}}}setBlockStateId(e,t,r,i){if(t<this.worldMinY||t>=this.worldMaxY)return;let s=kt(e),o=kt(t),l=kt(r);this._ensureSec(s,o,l);let a=N5(s,o,l),v=Xi(W5(e),t-o,W5(r));if(Ji(i,this.solidityTable)){let h=this.sections.get(a);h||(h=new Uint32Array(j5),this.sections.set(a,h)),Zi(h,v,!0);return}let u=this.sections.get(a);u&&(Zi(u,v,!1),d8(u)&&this.sections.delete(a))}isSolidBlock(e,t,r){if(t<this.worldMinY||t>=this.worldMaxY)return!1;let s=kt(e),o=kt(t),l=kt(r);this._ensureSec(s,o,l);let i=this.sections.get(N5(s,o,l));return i?c8(i,Xi(W5(e),t-o,W5(r))):!1}',
    'LAZY_CAMERA_COLLISION_CACHE',
  );

  // 5. Coalesce chunk batch loads, prevent unload/load batch race, deduplicate
  // neighbor remeshing sorted nearest-first, and guard setSectionDirty.
  out = replaceOnce(
    out,
    'addColumn(e,t,r,i){if(!this.active)return;if(this.workers.length===0)throw new Error("workers not initialized yet");this.initialChunksLoad=!1,this.initialChunkLoadWasStartedIn??(this.initialChunkLoadWasStartedIn=Date.now()),this.loadedChunks[`${e},${t}`]=!0,this.updateChunksStats();let s=`${e},${t}`,o=this.protocolCustomBlocks.get(s);for(let v of this.workers)v.postMessage({type:"chunk",x:e,z:t,chunk:r,customBlockModels:o||void 0});this.worldRendererConfig.wasmMesher||this.workers[0].postMessage({type:"getHeightmap",x:e,z:t}),this.logWorkerWork(()=>`-> chunk ${JSON.stringify({x:e,z:t,chunkLength:r.length,customBlockModelsLength:o?Object.keys(o).length:0})}`),this.mesherLogReader?.chunkReceived(e,t,r.length),this.cameraCollisionBlockCache.ingestColumn(e,t,r);let l=this.getSectionHeight(),a=16;for(let v=this.worldMinYRender;v<this.worldSizeParams.minY+this.worldSizeParams.worldHeight;v+=l){let c=new Vr(e,v,t);this.setSectionDirty(c),this.neighborChunkUpdates&&(!i||this.worldRendererConfig.smoothLighting)&&(this.setSectionDirty(c.offset(-a,0,0)),this.setSectionDirty(c.offset(a,0,0)),this.setSectionDirty(c.offset(0,0,-a)),this.setSectionDirty(c.offset(0,0,a)))}}',
    'addColumn(e,t,r,i,d=!1){if(!this.active)return;if(this.workers.length===0)throw new Error("workers not initialized yet");this.initialChunksLoad=!1,this.initialChunkLoadWasStartedIn??(this.initialChunkLoadWasStartedIn=Date.now()),this.loadedChunks[`${e},${t}`]=!0,this.updateChunksStats();let s=`${e},${t}`,o=this.protocolCustomBlocks.get(s);for(let v of this.workers)v.postMessage({type:"chunk",x:e,z:t,chunk:r,customBlockModels:o||void 0});if(this.worldRendererConfig.wasmMesher||this.workers[0].postMessage({type:"getHeightmap",x:e,z:t}),this.logWorkerWork(()=>`-> chunk ${JSON.stringify({x:e,z:t,chunkLength:r.length,customBlockModelsLength:o?Object.keys(o).length:0})}`),this.mesherLogReader?.chunkReceived(e,t,r.length),this.cameraCollisionBlockCache.ingestColumn(e,t,r),d)return;let l=this.getSectionHeight(),a=16;for(let v=this.worldMinYRender;v<this.worldSizeParams.minY+this.worldSizeParams.worldHeight;v+=l){let c=new Vr(e,v,t);this.setSectionDirty(c),this.neighborChunkUpdates&&(!i||this.worldRendererConfig.smoothLighting)&&(this.setSectionDirty(c.offset(-a,0,0)),this.setSectionDirty(c.offset(a,0,0)),this.setSectionDirty(c.offset(0,0,-a)),this.setSectionDirty(c.offset(0,0,a)))}}',
    'ADD_COLUMN_DEFER_DIRTY',
  );

  out = replaceOnce(
    out,
    'let i=null;qe(t,"loadChunk",({x:s,z:o,chunk:l,worldConfig:a,isLightUpdate:v})=>{this.worldSizeParams=a,this.cameraCollisionBlockCache.setWorldBounds(a.minY,a.worldHeight),this.queuedChunks.add(`${s},${o}`);let c=[s,o,l,v];i||(i={data:[],timeout:setTimeout(()=>{for(let u of i.data)this.queuedChunks.delete(`${u[0]},${u[1]}`),this.addColumn(...u);for(let u of this.queuedFunctions)u();this.queuedFunctions=[],i=null},this.worldRendererConfig.addChunksBatchWaitTime)}),i.data.push(c)},r),qe(t,"blockEntities",s=>{this.blockEntities=s},r),qe(t,"unloadChunk",({x:s,z:o})=>{this.removeColumn(s,o)},r)',
    'let i=null;qe(t,"loadChunk",({x:s,z:o,chunk:l,worldConfig:a,isLightUpdate:v})=>{this.worldSizeParams=a,this.cameraCollisionBlockCache.setWorldBounds(a.minY,a.worldHeight),this.queuedChunks.add(`${s},${o}`);let c=[s,o,l,v];i||(i={data:new Map,timeout:setTimeout(()=>{let b=i;i=null;let cols=new Map;for(let u of b.data.values()){let k=`${u[0]},${u[1]}`;this.queuedChunks.delete(k),this.addColumn(u[0],u[1],u[2],u[3],!0),cols.set(k,[u[0],u[1]]);if(this.neighborChunkUpdates&&(!u[3]||this.worldRendererConfig.smoothLighting))for(let[dx,dz]of[[-16,0],[16,0],[0,-16],[0,16]]){let nk=`${u[0]+dx},${u[1]+dz}`;this.loadedChunks[nk]&&cols.set(nk,[u[0]+dx,u[1]+dz])}}let vp=this.viewerChunkPosition,sorted=[...cols.values()].filter(([cx,cz])=>this.loadedChunks[`${cx},${cz}`]);vp&&sorted.sort((a2,b2)=>((a2[0]+8-vp.x)**2+(a2[1]+8-vp.z)**2)-((b2[0]+8-vp.x)**2+(b2[1]+8-vp.z)**2));let sh=this.getSectionHeight(),maxY=this.worldSizeParams.minY+this.worldSizeParams.worldHeight;for(let[cx,cz]of sorted)for(let y=this.worldMinYRender;y<maxY;y+=sh)this.setSectionDirty(new Vr(cx,y,cz));for(let u of this.queuedFunctions)u();this.queuedFunctions=[]},this.worldRendererConfig.addChunksBatchWaitTime)}),i.data.set(`${s},${o}`,c)},r),qe(t,"blockEntities",s=>{this.blockEntities=s},r),qe(t,"unloadChunk",({x:s,z:o})=>{let k=`${s},${o}`;i?.data.delete(k),this.queuedChunks.delete(k),this.removeColumn(s,o)},r)',
    'COALESCED_CHUNK_BATCH',
  );

  out = replaceOnce(
    out,
    'let i=this.getDistance(e);if(!this.workers.length||i[0]>this.viewDistance||i[1]>this.viewDistance)return;',
    'let i=this.getDistance(e);if(!this.workers.length||i[0]>this.viewDistance+1||i[1]>this.viewDistance+1)return;if(t&&!this.loadedChunks[`${Math.floor(e.x/16)*16},${Math.floor(e.z/16)*16}`])return;',
    'SET_SECTION_DIRTY_BOUNDS',
  );

  // The next operation is getImageData for sprite extrusion. Opt in on
  // first context creation to avoid waiting for the WebGL command queue.
  out = replaceOnce(out,
    'v=a.getContext("2d");if(!v)throw new Error("Failed to get 2d context for item texture canvas")',
    'v=a.getContext("2d",{willReadFrequently:true});if(!v)throw new Error("Failed to get 2d context for item texture canvas")',
    'ITEM_CPU_READBACK');

  // An 81-column dense scene can grow past 768k quads. On high-memory
  // desktops reserve one opaque pool at scene start instead of repeatedly
  // replacing seven WebGL attributes on live frames. Leave small views,
  // background captures, custom pools and unknown hardware on native sizing.
  out = replaceOnce(out,
    'new h5(this.getGlobalLegacyShaderMaterial(),this.scene)',
    'new h5(this.getGlobalLegacyShaderMaterial(),this.scene,globalThis.navigator?.deviceMemory>=16&&globalThis.navigator?.hardwareConcurrency>=8&&globalThis.world?.viewDistance>=4&&globalThis.document?.visibilityState==="visible"?{initialCapacityQuads:1152e3}:undefined)',
    'DENSE_SCENE_RESERVE');

  // Streaming a forest repeatedly reallocated and re-uploaded the entire
  // terrain. Grow the opaque pool in bounded steps; keep small blend pools small.
  out = replaceOnce(out,
    'for(;t<e;)t+=this.growthIncrementQuads;',
    'for(;t<e;)t+=this.growthIncrementQuads*(this.blendSort?1:Math.min(3,1+Math.floor(t/this.growthIncrementQuads)));',
    'BOUNDED_POOL_GROWTH');

  // A single remeshed column bumps layoutVersion for every transparent
  // section. Preserve the native one-block sort threshold per unchanged slot.
  out = replaceOnce(out,
    'this.sectionSlots.set(e,c),a&&v&&this.pendingReplace.set',
    'this.sectionSlots.set(e,c),c.viewerBlendSorted=false,a&&v&&this.pendingReplace.set',
    'RESET_BLEND_KEY');
  out = replaceOnce(out,
    's.count<2?!1:(this.applyBlendSort(s.start,s.count,t,r,i),this.markIndexDirty',
    's.count<2||s.viewerBlendSorted&&(t-s.viewerSortX)**2+(r-s.viewerSortY)**2+(i-s.viewerSortZ)**2<1?!1:(this.applyBlendSort(s.start,s.count,t,r,i),s.viewerBlendSorted=true,s.viewerSortX=t,s.viewerSortY=r,s.viewerSortZ=i,this.markIndexDirty',
    'REUSE_BLEND_SORT');
  return out;
}
