import {assertViewerVersion} from '../host/viewer-version.mjs'

// The pinned renderer predates these Java entities. Keep the normal renderer path
// (custom model overrides, equipment, skinning and nametags) by extending its catalog.
// This factory is inlined into the browser bundle, so keep it self-contained.
export function javaEntityModels(models,version) {
  const texture = name => '/textures/' + version + '/entity/' + name + '.png'
  const cube = (uv,origin,size) => ({uv,origin,size})
  const bone = (name,pivot,...cubes) => ({name,pivot,cubes})
  const mesh = (texturewidth,textureheight,...bones) => ({texturewidth,textureheight,bones})
  const model = (name,geometry) => ({textures:{default:texture(name)},geometry:{default:geometry}})
  const skeleton = models.skeleton.geometry.default
  const bogged = model('skeleton/bogged',skeleton)
  bogged.textures.overlay = texture('skeleton/bogged_overlay')
  bogged.geometry.overlay = {...skeleton,bones:skeleton.bones.map(b => ({
    ...b,cubes:b.cubes?.map(c => ({...c,inflate:(c.inflate ?? 0)+0.24}))
  }))}
  const breeze = model('breeze/breeze',mesh(32,32,
    bone('head',[0,17,0],cube([0,0],[-4,14,-4],[8,8,8])),
    bone('body',[0,14,0],...[-4,0,4].map(x=>cube([0,16],[x-1,6,-1],[2,8,2])))))
  breeze.textures.wind = texture('breeze/breeze_wind')
  breeze.geometry.wind = mesh(128,128,bone('wind',[0,10,0],
    cube([0,12],[-4,0,-4],[8,4,8]),cube([0,28],[-6,4,-6],[12,5,12]),cube([0,52],[-8,9,-8],[16,4,16])))
  const armadillo = model('armadillo',mesh(64,64,
    bone('body',[0,7,0],cube([0,0],[-4,3,-5],[8,8,12])),
    bone('head',[0,5,-5],cube([0,20],[-2.5,2,-9],[5,5,5]),cube([40,32],[-1.5,2,-11],[3,2,2])),
    ...[-4,4].flatMap(z=>[-3,3].map(x=>bone('leg'+x+'_'+z,[x,3,z],cube([40,26],[x-1,0,z-1],[2,3,2]))))))
  const crystal = model('end_crystal/end_crystal',mesh(128,64,
    bone('body',[0,16,0],cube([64,0],[-4,12,-4],[8,8,8]),cube([0,0],[-8,8,-8],[16,16,16]))))
  const charge = model('projectiles/wind_charge',mesh(64,32,
    bone('body',[0,3,0],cube([0,0],[-2,1,-2],[4,4,4]),cube([0,8],[-3,0,-3],[6,6,6]))))
  return {bogged,breeze,armadillo,end_crystal:crystal,wind_charge:charge,breeze_wind_charge:charge,
    illusioner:model('illager/illusioner',models.evoker.geometry.default),
    giant:model('zombie/zombie',models.zombie.geometry.default)}
}

export function patchRendererEntityModels(source,version) {
  assertViewerVersion(version)
  const lookup = 'var r6=n=>Z2[n],'
  const ctor = 'c=new Gt("1.16.4",v,t,i);if(c.mesh)'
  for (const anchor of [lookup,ctor]) {
    if (!source.includes(anchor) || source.indexOf(anchor)!==source.lastIndexOf(anchor))
      throw Error('VIEWER_ENTITY_MODEL_ANCHOR_CHANGED')
  }
  return source.replace(lookup,()=> 'var javaExtraModels=('+javaEntityModels.toString()+')(Z2,'+JSON.stringify(version)+'),r6=n=>Z2[n]??javaExtraModels[n],')
    .replace(ctor,()=> 'c=new Gt("1.16.4",v,t,i);if(c.mesh&&v==="giant"&&!i?.customModel)c.mesh.scale.multiplyScalar(6);if(c.mesh)')
}
