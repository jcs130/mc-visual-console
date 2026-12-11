/** Fix GPU/CanvasTexture/destruction leaks in bundled minecraft-renderer 0.1.96. */
export function patchRendererMemory(source) {
  const nearestAnchor =
    'function Z0(n){let{texture:e,promise:t}=Or(n);return e.magFilter=ft.NearestFilter,e.minFilter=ft.NearestFilter,t.catch(r=>{}),e}';
  const nearestReplacement =
    'var cortiNearestTexCache=new Map();'
    + 'function cortiClearNearestTexCache(){for(let t of cortiNearestTexCache.values())t?.dispose?.();cortiNearestTexCache.clear();}'
    + 'function cortiDisposeCanvasTextures(root,worldRenderer){if(!root)return;let seen=new Set([worldRenderer?.material?.map,worldRenderer?.itemsTexture].filter(Boolean));'
    + 'root.traverse?.(obj=>{let mats=Array.isArray(obj.material)?obj.material:[obj.material];'
    + 'for(let mat of mats){let tex=mat?.map;if(tex&&tex.isCanvasTexture&&!seen.has(tex)){tex.dispose();mat.map=null;}}});}'
    + 'function Z0(n){if(typeof n==="string"&&cortiNearestTexCache.has(n)){let cached=cortiNearestTexCache.get(n);cortiNearestTexCache.delete(n);cortiNearestTexCache.set(n,cached);return cached;}'
    + 'let{texture:e,promise:t}=Or(n);e.magFilter=ft.NearestFilter,e.minFilter=ft.NearestFilter,t.catch(r=>{});'
    + 'if(typeof n==="string"){while(cortiNearestTexCache.size>=256){let oldest=cortiNearestTexCache.keys().next().value;if(oldest===void 0)break;let evicted=cortiNearestTexCache.get(oldest);cortiNearestTexCache.delete(oldest);evicted?.dispose?.();}cortiNearestTexCache.set(n,e);}return e}';

  const skinAnchor =
    'o.magFilter=j.NearestFilter,o.minFilter=j.NearestFilter,o.needsUpdate=!0,i.skin.map=o';
  const skinReplacement =
    'if(i.skin.map&&i.skin.map!==o&&i.skin.map.isCanvasTexture)i.skin.map.dispose();'
    + 'o.magFilter=j.NearestFilter,o.minFilter=j.NearestFilter,o.needsUpdate=!0,i.skin.map=o';

  const earsAnchor =
    'v.magFilter=j.NearestFilter,v.minFilter=j.NearestFilter,v.needsUpdate=!0,i.ears.map=v,i.ears.visible=!0}else i.ears.map=null,i.ears.visible=!1';
  const earsReplacement =
    'if(i.ears.map&&i.ears.map!==v&&i.ears.map.isCanvasTexture)i.ears.map.dispose();'
    + 'v.magFilter=j.NearestFilter,v.minFilter=j.NearestFilter,v.needsUpdate=!0,i.ears.map=v,i.ears.visible=!0}'
    + 'else{if(i.ears.map&&i.ears.map.isCanvasTexture)i.ears.map.dispose();i.ears.map=null,i.ears.visible=!1}';

  const capeAnchor =
    'o.magFilter=j.NearestFilter,o.minFilter=j.NearestFilter,o.needsUpdate=!0,r.cape.map=o,r.cape.visible=!0,r.elytra.map=o';
  const capeReplacement =
    'if(r.cape.map&&r.cape.map!==o&&r.cape.map.isCanvasTexture)r.cape.map.dispose();'
    + 'o.magFilter=j.NearestFilter,o.minFilter=j.NearestFilter,o.needsUpdate=!0,r.cape.map=o,r.cape.visible=!0,r.elytra.map=o';

  const entityDeleteAnchor =
    'this.onRemoveEntity(e),this.worldRenderer.sceneOrigin.removeAndUntrack(i),Me(i),delete this.entities[e.id]';
  const entityDeleteReplacement =
    'this.onRemoveEntity(e),this.worldRenderer.sceneOrigin.removeAndUntrack(i),cortiDisposeCanvasTextures(i,this.worldRenderer),Me(i),delete this.entities[e.id]';

  const entitiesClearAnchor =
    'clear(){for(let e of Object.values(this.entities))this.worldRenderer.sceneOrigin.removeAndUntrack(e),Me(e);this.entities={},this.currentSkinUrls={},this.playerEntity&&(this.worldRenderer.sceneOrigin.removeAndUntrack(this.playerEntity),Me(this.playerEntity),this.playerEntity=null)}';
  const entitiesClearReplacement =
    'clear(){for(let e of Object.values(this.entities))this.worldRenderer.sceneOrigin.removeAndUntrack(e),cortiDisposeCanvasTextures(e,this.worldRenderer),Me(e);'
    + 'this.entities={},this.cachedMapsImages={},this.currentSkinUrls={},this.uuidPerSkinUrlsCache={},this.loadedSkinEntityIds.clear(),'
    + 'this.playerEntity&&(this.worldRenderer.sceneOrigin.removeAndUntrack(this.playerEntity),cortiDisposeCanvasTextures(this.playerEntity,this.worldRenderer),Me(this.playerEntity),this.playerEntity=null)}';

  const worldDestroyAnchor =
    'destroy(){this.performanceMonitor?.reset(),this.pendingSectionUpdates.clear(),this.pendingSectionBufferStartTimes.clear(),this.chunkMeshManager.dispose(),this.disposeModules(),this.fireworksLegacy.destroy(),super.destroy(),this.skyboxRenderer.dispose(),this.fireworks.dispose()}';
  const worldDestroyReplacement =
    'destroy(){this.performanceMonitor?.reset(),this.pendingSectionUpdates.clear(),this.pendingSectionBufferStartTimes.clear(),'
    + 'this.entities?.clear?.(),this.holdingBlock?.dispose?.(),this.holdingBlockLeft?.dispose?.(),this.chunkMeshManager.dispose(),this.disposeModules(),'
    + 'this.fireworksLegacy.destroy(),super.destroy(),this.skyboxRenderer.dispose(),this.fireworks.dispose(),'
    + 'this.material?.map?.dispose?.(),this.material?.dispose?.(),this.itemsTexture?.dispose?.(),cortiClearNearestTexCache(),'
    + 'this.renderer?.renderLists?.dispose?.(),this.renderer?.dispose?.(),this.renderer?.forceContextLoss?.()}';

  const patches = [
    ['nearestTexture', nearestAnchor, nearestReplacement],
    ['skinTexture', skinAnchor, skinReplacement],
    ['earsTexture', earsAnchor, earsReplacement],
    ['capeTexture', capeAnchor, capeReplacement],
    ['entityDelete', entityDeleteAnchor, entityDeleteReplacement],
    ['entitiesClear', entitiesClearAnchor, entitiesClearReplacement],
    ['worldDestroy', worldDestroyAnchor, worldDestroyReplacement],
  ];

  let patched = source;
  for (const [label, before, after] of patches) {
    if (patched.split(before).length !== 2) {
      throw Error(`minecraft-renderer memory anchor changed: ${label}`);
    }
    patched = patched.replace(before, after);
  }
  return patched;
}
