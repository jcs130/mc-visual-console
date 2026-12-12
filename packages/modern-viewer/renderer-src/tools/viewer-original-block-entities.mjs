import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import * as THREE from 'three';
import {bakeFaces} from '../src/native-viewer/model-loader.js';
import {ORIGINAL_MODEL_LAYERS_SHA256} from '../src/native-viewer/native-original-model-layers.js';
import {UNSUPPORTED_POT_PATTERN} from '../src/modern-viewer/special-block-materials.js';

// Particle-only JSON models are not the visible geometry of these BlockEntityRenderers.
export async function withOriginalBlockEntityModels(source, version) {
  if (version !== '1.21.1' && version !== '1.21.11') return source;
  const bytes = await fs.readFile(new URL('../../asset-packs/vanilla-1.21.1/assets/minecraft/native/client-model-layers.json', import.meta.url));
  if (createHash('sha256').update(bytes).digest('hex') !== ORIGINAL_MODEL_LAYERS_SHA256) throw Error('ORIGINAL_BLOCK_ENTITY_SOURCE_MISMATCH');
  const original = JSON.parse(bytes);
  const withBoxes = addOriginalShulkerBoxModels(source, original);
  return version === '1.21.1' ? addOriginalBlockEntityModels(withBoxes, original) : withBoxes;
}

export function originalLayerBlockModel(original, layerKey, texture, transform = new THREE.Matrix4()) {
  const layer = original.layers[layerKey];
  if (!layer) throw Error('ORIGINAL_BLOCK_ENTITY_LAYER_MISSING');
  const matrices = new Map(), elements = [];
  for (const part of layer.parts) {
    const parent = part.parent ? matrices.get(part.parent) : transform;
    if (!parent) throw Error('ORIGINAL_BLOCK_ENTITY_PARENT_MISSING');
    // Leave the piglin's tilted ears in local axes while matching UVs. The
    // block model rotates the resulting faces about the original ear pivot.
    const ear = layerKey === 'minecraft:piglin_head#main' && part.path.endsWith('_ear');
    const matrix = parent.clone().multiply(new THREE.Matrix4().compose(
      new THREE.Vector3(...part.pivot), ear ? new THREE.Quaternion() : new THREE.Quaternion().setFromEuler(new THREE.Euler(...part.rotationZYX, 'ZYX')),
      new THREE.Vector3(...part.scale)));
    matrices.set(part.path, matrix);
    if (!part.visible || part.skipDraw) continue;
    for (const polygon of part.polygons) {
      const points = Array.from({length:4}, (_,i) => new THREE.Vector3(...polygon.positions.slice(i*3,i*3+3)).applyMatrix4(matrix).toArray().map(round));
      // Original ModelPart includes zero-area cube faces. They render no pixels.
      if (new THREE.Vector3(...points[1]).sub(new THREE.Vector3(...points[0])).cross(new THREE.Vector3(...points[2]).sub(new THREE.Vector3(...points[0]))).lengthSq() < 1e-12) continue;
      const normal = new THREE.Vector3(...polygon.normal).transformDirection(matrix).toArray().map(round);
      const axis = normal.findIndex(v => Math.abs(v) > .99999);
      if (axis < 0) throw Error('ORIGINAL_BLOCK_ENTITY_NON_AXIAL_FACE');
      const direction = [['west','east'],['down','up'],['north','south']][axis][normal[axis] > 0 ? 1 : 0];
      const from = [0,1,2].map(i => Math.min(...points.map(p=>p[i]))), to = [0,1,2].map(i=>Math.max(...points.map(p=>p[i])));
      const us = polygon.uv.filter((_,i)=>i%2===0).map(v=>v*16), vs=polygon.uv.filter((_,i)=>i%2===1).map(v=>v*16);
      let matched;
      for (const flipU of [false,true]) for (const flipV of [false,true]) for (const rotation of [0,90,180,270]) {
        const u=[Math.min(...us),Math.max(...us)],v=[Math.min(...vs),Math.max(...vs)];
        if(flipU)u.reverse();if(flipV)v.reverse();
        const face={texture:'#original',uv:[u[0],v[0],u[1],v[1]],...(rotation?{rotation}:{})};
        const element={from,to,faces:{[direction]:face}};
        const baked=bakeFaces({textures:{original:texture},elements:[element]})[0];
        if (Array.from({length:4},(_,i)=>i).every(i=> {
          const p=baked.position.slice(i*3,i*3+3).map(v=>(v+.5)*16);
          const index=points.findIndex(q=>q.every((v,j)=>Math.abs(v-p[j])<1e-5));
          return index>=0 && Math.abs(baked.uv[i*2]-polygon.uv[index*2])<1e-6 && Math.abs(1-baked.uv[i*2+1]-polygon.uv[index*2+1])<1e-6;
        })) matched ??= element;
      }
      if (!matched) throw Error('ORIGINAL_BLOCK_ENTITY_UV_UNREPRESENTABLE');
      if (ear) matched.rotation = {axis:'z', origin:new THREE.Vector3().setFromMatrixPosition(matrix).toArray(),
        angle: Math.round(THREE.MathUtils.radToDeg(part.rotationZYX[2]))};
      elements.push(matched);
    }
  }
  return {textures:{original:texture},elements};
}
const round = v=>Math.round(v*1e5)/1e5;

const shulkerBoxColors = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray',
  'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];

function addOriginalShulkerBoxModels(source, original) {
  const colors = ['', ...shulkerBoxColors].filter(color => {
    const name = color ? `${color}_shulker_box` : 'shulker_box';
    const model = `block/${name}`;
    return source.blockstates.latest[name]?.variants?.['']?.model === model &&
      source.models.latest[model]?.textures?.particle && !source.models.latest[model].elements?.length;
  });
  if (!colors.length) return source;

  // The 1.21.11 client still uses the 1.21.1 shell dimensions, texture offsets
  // and pivots. Its block layer omits the mob's head. This is the closed pose.
  const layerKey = 'minecraft:shulker#main';
  const layer = original.layers[layerKey];
  const shellPart = name => ({ layers: { [layerKey]: {
    ...layer, parts: layer.parts.filter(part => part.path === 'root' || part.path === `root/${name}`),
  } } });
  const lidLayer = shellPart('lid'), baseLayer = shellPart('base');
  const shellTexture = 'block/entity/shulker/shulker';
  const models = { ...source.models.latest }, states = { ...source.blockstates.latest };
  const facings = { up: [0, 0, 0], down: [Math.PI, 0, 0],
    north: [Math.PI / 2, 0, Math.PI], south: [Math.PI / 2, 0, 0],
    west: [Math.PI / 2, 0, Math.PI / 2], east: [Math.PI / 2, 0, -Math.PI / 2] };
  for (const [facing, rotation] of Object.entries(facings)) {
    const transform = new THREE.Matrix4().makeTranslation(8, 8, 8)
      .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rotation, 'XYZ')))
      .multiply(new THREE.Matrix4().makeScale(.9995, -.9995, -.9995))
      .multiply(new THREE.Matrix4().makeTranslation(0, -16, 0));
    const key = `block/viewer/original/shulker_shell_${facing}`;
    const lid = originalLayerBlockModel(lidLayer, layerKey, shellTexture, transform);
    // The closed base and lid overlap. Keep the base just inside the lid to
    // avoid two coplanar textured faces fighting in the chunk mesh.
    const inset = transform.clone().multiply(new THREE.Matrix4().makeScale(.999, 1, .999));
    const base = originalLayerBlockModel(baseLayer, layerKey, shellTexture, inset);
    models[key] = { elements: [...base.elements, ...lid.elements] };
  }
  for (const color of colors) {
    const name = color ? `${color}_shulker_box` : 'shulker_box';
    const texture = `block/entity/shulker/shulker${color ? `_${color}` : ''}`;
    const variants = {};
    for (const facing of Object.keys(facings)) {
      const model = `block/viewer/original/${name}_${facing}`;
      models[model] = { parent: `block/viewer/original/shulker_shell_${facing}`, textures: { original: texture } };
      variants[`facing=${facing}`] = { model };
    }
    states[name] = { variants };
  }
  return { ...source, models: { ...source.models, latest: models }, blockstates: { ...source.blockstates, latest: states } };
}

export function addOriginalBlockEntityModels(source, original) {
  const models={...source.models.latest},states={...source.blockstates.latest};
  const register=(name,model)=>{const key=`block/viewer/original/${name}`;models[key]=model;return key;};
  for (const [name,layer,texture] of [
    ['skeleton_skull','skeleton_skull','skeleton/skeleton'],
    ['wither_skeleton_skull','wither_skeleton_skull','skeleton/wither_skeleton'],
    ['zombie_head','zombie_head','zombie/zombie'],['creeper_head','creeper_head','creeper/creeper'],
    // Chunk geometry is keyed by state, so profile-specific skins cannot
    // be baked into it. Use the original default player texture.
    ['player_head','player_head','player/wide/steve'],
    ['piglin_head','piglin_head','piglin/piglin'],
    ['dragon_head','dragon_skull','enderdragon/dragon'],
  ]) {
    if (!states[name]) continue;
    const scale = name === 'dragon_head' ? .75 : 1;
    const transform=new THREE.Matrix4().makeTranslation(8,name === 'dragon_head' ? 6 : 0,8)
      .multiply(new THREE.Matrix4().makeScale(-scale,-scale,scale));
    const model=originalLayerBlockModel(original,`minecraft:${layer}#main`,`block/entity/${texture}`,transform);
    const key=register(name,model);
    states[name]={variants:Object.fromEntries(Array.from({length:16},(_,rotation)=>[`rotation=${rotation}`,{model:key,...(rotation?{y:rotation*22.5}:{})}]))};
    const wallName=name.replace(/_(skull|head)$/,'_wall_$1');
    const offset=([x,y,z])=>[x,y+4,z+4];
    const wall=register(wallName,{...model,elements:model.elements.map(e=>({...e,from:offset(e.from),to:offset(e.to),
      ...(e.rotation?{rotation:{...e.rotation,origin:offset(e.rotation.origin)}}:{})}))});
    states[wallName]={variants:Object.fromEntries([['north',0],['east',90],['south',180],['west',270]].map(([facing,y])=>[`facing=${facing}`,{model:wall,...(y?{y}:{})}]))};
  }
  if (states.conduit) {
    const transform=new THREE.Matrix4().makeTranslation(8,8,8).multiply(new THREE.Matrix4().makeScale(1,-1,-1));
    const model=register('conduit',originalLayerBlockModel(original,'minecraft:conduit#shell','block/entity/conduit/base',transform));
    states.conduit={variants:{'':{model}}};
  }
  // The portal renderer uses a horizontal surface, not a solid missing cube.
  // Gateways use all six sides. The chunk mesher can sample the portal sprite.
  for (const name of ['end_portal','end_gateway']) {
    if (!states[name]) continue;
    const flat=name==='end_portal';
    const dirs=flat?['up','down']:['up','down','east','west','north','south'];
    const faces=Object.fromEntries(dirs.map(dir=>[dir,{texture:'#portal',uv:[0,0,16,16]}]));
    const model=register(name,{textures:{portal:'block/entity/end_portal'},
      elements:[{from:[0,flat?12:0,0],to:[16,flat?12:16,16],faces}]});
    states[name]={variants:{'':{model}}};
  }
  if (states.decorated_pot) {
    const base=originalLayerBlockModel(original,'minecraft:decorated_pot_base#main','block/entity/decorated_pot/decorated_pot_base');
    const sides=originalLayerBlockModel(original,'minecraft:decorated_pot_sides#main','block/entity/decorated_pot/decorated_pot_side');
    const key=register('decorated_pot',{textures:{base:base.textures.original,side:sides.textures.original},elements:[
      ...base.elements.map(e=>replaceTexture(e,'#base')),...sides.elements.map(e=>replaceTexture(e,'#side'))]});
    states.decorated_pot={variants:Object.fromEntries([['north',0],['east',90],['south',180],['west',270]].map(([facing,y])=>[`facing=${facing}`,{model:key,...(y?{y}:{})}]))};
    states[UNSUPPORTED_POT_PATTERN]={variants:{'':{model:'block/__viewer_missing_material'}}};
  }
  return {...source,models:{...source.models,latest:models},blockstates:{...source.blockstates,latest:states}};
}
const replaceTexture=(e,texture)=>({...e,faces:Object.fromEntries(Object.entries(e.faces).map(([k,v])=>[k,{...v,texture}]))});
