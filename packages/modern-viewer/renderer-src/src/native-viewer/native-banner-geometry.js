// Minecraft 1.21.1 BannerRenderer.createBodyLayer, shared by world and item renderers.
export const NATIVE_BANNER_PARTS=Object.freeze([
 {name:'pole',origin:[-1,-30,-1],size:[2,42,2],uv:[44,0]},
 {name:'bar',origin:[-10,-32,-1],size:[20,2,2],uv:[0,42]},
 {name:'flag',origin:[-10,0,-2],size:[20,40,1],uv:[0,0]}
]);

export const ORIGINAL_WORLD_BANNER_VERSIONS=Object.freeze(['1.21.1','1.21.11']);

// Java 1.21.11 separates BannerModel and BannerFlagModel. Their coordinates
// are relative to the block bottom, including the wall model's depth offset.
export function nativeBanner12111Parts(isWall){
 return NATIVE_BANNER_PARTS.filter(part=>!isWall||part.name!=='pole').map(part=>({
  ...part,
  origin:part.name==='pole'?[-1,-42,-1]:part.name==='bar'?[-10,isWall?-20.5:-44,isWall?9.5:-1]:part.origin,
  pivot:part.name==='flag'?[0,isWall?-20.5:-44,isWall?10.5:0]:[0,0,0],
 }));
}
