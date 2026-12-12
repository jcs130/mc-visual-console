export function localProfileTexture(value) {
  try { const u=new URL(value);const hash=/^\/texture\/([a-f0-9]{40,64})$/.exec(u.pathname)?.[1];
    return hash && ['http:','https:'].includes(u.protocol) && u.hostname==='textures.minecraft.net'
      && !u.port && !u.username && !u.password && !u.search && !u.hash ? '/head-texture/'+hash+'.png' : null;
  } catch { return null; }
}
/** Await decoded skins and reject responses for a superseded profile or entity. */
export function patchRendererPlayerSkin(source) {
  const replacements = [
    // Reuse the pinned renderer's exact material setup, including its depth
    // callback. Copying that function would change Three's program cache key.
    ['function M1(n){let e=n.skin,t=[e.layer1Material,e.layer1MaterialBiased,',
      'export {M1 as configureViewerSkin};function M1(n){let e=n.skin,t=[e.layer1Material,e.layer1MaterialBiased,'],
    ['let t=await(await fetch(n,{})).arrayBuffer();return`data:image/png;base64,${O.from(t).toString("base64")}`',
      'let r=await fetch(n,{});if(!r.ok)throw Error("SKIN_TEXTURE_UNAVAILABLE_HTTP_"+r.status);if(!(r.headers.get("content-type")??"").toLowerCase().split(";")[0].trim().match(/^image\\/png$/))throw Error("SKIN_TEXTURE_CONTENT_TYPE");let t=await r.arrayBuffer();if(t.byteLength<24||t.byteLength>65536||![137,80,78,71,13,10,26,10].every((v,i)=>new Uint8Array(t)[i]===v))throw Error("SKIN_TEXTURE_FORMAT");return`data:image/png;base64,${O.from(t).toString("base64")}`'],
    ['this.loadAndApplySkin(e,i,a).then(async()=>{', 'await this.loadAndApplySkin(e,i,a).then(async()=>{'],
    ['o.magFilter=j.NearestFilter,o.minFilter=j.NearestFilter,o.needsUpdate=!0,i.skin.map=o',
      'if(this.getPlayerObject(e)!==i||this.currentSkinUrls[String(e)]&&this.currentSkinUrls[String(e)]!==t){o.dispose();return}o.magFilter=j.NearestFilter,o.minFilter=j.NearestFilter,o.needsUpdate=!0,i.skin.map=o'],
  ];
  for (const [before, after] of replacements) {
    if (source.split(before).length !== 2) throw Error('minecraft-renderer player skin anchor changed');
    source = source.replace(before, after);
  }
  const profile=/JSON\.parse\(O\.from\(([a-zA-Z_$][\w$]*),"base64"\)\.toString\(\)\)\.textures\?\.SKIN\?\.url/g;
  let count=0;source=source.replace(profile,match=>{count++;return 'cortiLocalProfileTexture('+match+')';});
  if(count!==3)throw Error('minecraft-renderer skull profile anchors changed');
  return 'const cortiLocalProfileTexture='+localProfileTexture.toString()+';\n'+source;
}
