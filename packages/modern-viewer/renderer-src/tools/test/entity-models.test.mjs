import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import test from 'node:test'
import {runInNewContext} from 'node:vm'
import {patchRendererEntityModels} from '../minecraft-viewer-entity-models.mjs'

const require = createRequire(import.meta.url)
const renderer = await readFile(require.resolve('minecraft-renderer/dist/minecraft-renderer.js'),'utf8')
const models = require('minecraft-renderer/src/three/entity/entities.json')

for (const version of ['1.21.1','1.21.11']) test('pinned Java entity lookup uses versioned geometry instead of debug cubes '+version,()=>{
  const source = patchRendererEntityModels(renderer,version)
  const start = source.indexOf('var javaExtraModels=')
  const end = source.indexOf(',n6=',start)
  assert.ok(start>=0 && end>start)
  const lookup = runInNewContext(source.slice(start,end)+';r6',{Z2:models})
  for (const name of ['bogged','breeze','armadillo','end_crystal','wind_charge','breeze_wind_charge','illusioner','giant']) {
    const {textures,geometry} = lookup(name)
    for (const [part,mesh] of Object.entries(geometry)) {
      assert.ok(textures[part].startsWith('/textures/'+version+'/entity/'))
      assert.ok(textures[part].endsWith('.png'))
      assert.ok(mesh.bones.some(b=>b.cubes?.length))
      for(const bone of mesh.bones) for (const {uv:[u,v],size:[x,y,z]} of bone.cubes ?? []) {
        assert.ok(u+2*(x+z)<=mesh.texturewidth && v+y+z<=mesh.textureheight,name+' '+bone.name)
      }
    }
  }
  assert.equal(lookup('skeleton'),models.skeleton)
  assert.equal(lookup('unknown_modded_mob'),undefined)
  assert.notEqual(lookup('bogged').geometry.overlay.bones,models.skeleton.geometry.default.bones)
  assert.equal(lookup('bogged').textures.overlay,'/textures/'+version+'/entity/skeleton/bogged_overlay.png')
  assert.match(source,/v==="giant"&&!i\?\.customModel\)c.mesh.scale.multiplyScalar\(6\)/)
})

test('renderer drift and unsafe texture version cannot silently produce a broken build',()=>{
  assert.throws(()=>patchRendererEntityModels('','1.21.1'),/VIEWER_ENTITY_MODEL_ANCHOR_CHANGED/)
  assert.throws(()=>patchRendererEntityModels(renderer,'../'),/VIEWER_VERSION_UNSUPPORTED/)
})
