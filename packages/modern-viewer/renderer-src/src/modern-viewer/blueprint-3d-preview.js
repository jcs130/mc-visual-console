import {
  AmbientLight,
  BoxGeometry,
  BufferGeometry,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  InstancedMesh,
  Line,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  PlaneGeometry,
  Scene,
} from 'three';

const STUDIO_BG_HEX = 0x131f2e;
const BASEPLATE_HEX = 0x1b2b3d;
const GRID_HEX = 0x3b6384;

const BLOCK_COLOR_TABLE = Object.freeze({
  // Stones & bricks
  cobblestone: 0x848688,
  mossy_cobblestone: 0x6c7f67,
  stone: 0x8f9294,
  smooth_stone: 0xa4a6a8,
  stone_bricks: 0x7c7f82,
  mossy_stone_bricks: 0x6b7c68,
  cracked_stone_bricks: 0x707376,
  chiseled_stone_bricks: 0x838689,
  polished_andesite: 0x919698,
  andesite: 0x888c8e,
  diorite: 0xd9dadb,
  polished_diorite: 0xe3e4e6,
  granite: 0xa26e5c,
  polished_granite: 0xab7461,
  deepslate: 0x52555e,
  cobbled_deepslate: 0x4b4e57,
  deepslate_bricks: 0x454851,
  polished_deepslate: 0x4e515b,
  deepslate_tiles: 0x3b3e46,
  bricks: 0x9f5747,
  mud_bricks: 0x8c7058,
  sandstone: 0xddd1a5,
  cut_sandstone: 0xe2d6aa,
  smooth_sandstone: 0xe6dab0,
  red_sandstone: 0xb66024,
  quartz_block: 0xedeae3,
  smooth_quartz: 0xf0ede6,
  blackstone: 0x2e2a33,
  obsidian: 0x1d1629,

  // Woods & planks
  oak_planks: 0xb8945f,
  spruce_planks: 0x7a5937,
  dark_oak_planks: 0x4b311b,
  birch_planks: 0xd3c38d,
  jungle_planks: 0xaa7b59,
  acacia_planks: 0xb05f35,
  cherry_planks: 0xe5b3be,
  mangrove_planks: 0x7c3937,
  bamboo_planks: 0xcab655,
  oak_log: 0x6e5534,
  stripped_oak_log: 0xb08b53,
  stripped_oak_wood: 0xb08b53,
  spruce_log: 0x422d19,
  stripped_spruce_log: 0x6e4f2d,
  stripped_spruce_wood: 0x6e4f2d,
  dark_oak_log: 0x3b2716,
  stripped_dark_oak_log: 0x563d24,
  stripped_dark_oak_wood: 0x563d24,
  birch_log: 0xd9d6cc,
  stripped_birch_log: 0xc9b87c,
  jungle_log: 0x68502e,
  stripped_jungle_log: 0xa4794f,
  cherry_log: 0x3f2730,
  stripped_cherry_log: 0xd696a4,

  // Terracotta & concrete & wool
  terracotta: 0x995e45,
  white_terracotta: 0xd7baa8,
  red_terracotta: 0x964032,
  purple_terracotta: 0x7b495d,
  orange_terracotta: 0xa55528,
  yellow_terracotta: 0xbc8826,
  brown_terracotta: 0x4f3526,
  white_wool: 0xeeeeee,
  red_wool: 0xb32c24,
  pink_wool: 0xed8dac,
  purple_wool: 0x8230b0,
  blue_wool: 0x3841a8,
  cyan_wool: 0x198d96,
  green_wool: 0x56701e,
  lime_wool: 0x72bb1f,
  yellow_wool: 0xf4c636,
  orange_wool: 0xf0781d,
  brown_wool: 0x74492b,
  gray_wool: 0x464a4f,
  light_gray_wool: 0x9a9c99,
  black_wool: 0x202229,

  // Terrain & plants
  dirt: 0x866043,
  coarse_dirt: 0x78553a,
  farmland: 0x5c3c24,
  dirt_path: 0xb89c60,
  grass_block: 0x6fa649,
  podzol: 0x6b4d2e,
  sand: 0xe0d6a3,
  gravel: 0x878382,
  hay_block: 0xcba834,
  wheat: 0x9ac63e,
  carrots: 0x5aa832,
  potatoes: 0x62ab38,
  beetroots: 0x5c8f32,
  sugar_cane: 0x76b843,
  melon_stem: 0x6fa838,
  pumpkin_stem: 0x6fa838,
  oak_leaves: 0x4f7f38,
  spruce_leaves: 0x3c5f3a,
  jungle_leaves: 0x48822e,
  cherry_leaves: 0xeea9c4,
  water: 0x2f82e8,

  // Glass
  glass: 0xa8dcf2,
  glass_pane: 0xa8dcf2,
  white_stained_glass: 0xedf6fc,
  purple_stained_glass: 0xad6be0,
  lime_stained_glass: 0x87de54,
  light_blue_stained_glass: 0x74b8ec,
  cyan_stained_glass: 0x4ea5b5,

  // Workstations, furniture & lighting
  crafting_table: 0xc28a49,
  furnace: 0x64686d,
  blast_furnace: 0x53575d,
  smoker: 0x6f5a44,
  chest: 0xb47e34,
  trapped_chest: 0xb47834,
  ender_chest: 0x26383c,
  barrel: 0x8e653a,
  bookshelf: 0xa87645,
  lectern: 0xb5884a,
  anvil: 0x44474d,
  grindstone: 0x7c7d7f,
  smithing_table: 0x464552,
  stonecutter: 0x7e8082,
  loom: 0xb59164,
  cauldron: 0x484a50,
  brewing_stand: 0x867e56,
  enchanting_table: 0x5a2845,
  composter: 0x855a2c,
  flower_pot: 0x9b5542,
  bell: 0xf1c744,
  ladder: 0xb38a52,
  scaffolding: 0xc5a55e,
  lantern: 0xffc152,
  soul_lantern: 0x55e8ff,
  torch: 0xffcc59,
  wall_torch: 0xffcc59,
  soul_torch: 0x5be8ff,
  campfire: 0xff812e,
  soul_campfire: 0x4de2ff,
  glowstone: 0xf6d173,
  sea_lantern: 0xb9e7df,
  shroomlight: 0xf39c4c,
});

const COLOR_PREFIX_HEX = Object.freeze({
  white: 0xececec,
  red: 0xc8342c,
  pink: 0xeb88aa,
  purple: 0x8939b8,
  blue: 0x3b58b8,
  light_blue: 0x5fb2e6,
  cyan: 0x22929b,
  green: 0x557729,
  lime: 0x76c229,
  yellow: 0xf3c73c,
  orange: 0xee7b24,
  brown: 0x7a4e30,
  gray: 0x54585e,
  light_gray: 0x9ea19f,
  black: 0x282a33,
  magenta: 0xc249b4,
});

function parseBlockState(raw) {
  const str = String(raw || '').replace(/^minecraft:/, '');
  const idx = str.indexOf('[');
  const id = idx >= 0 ? str.slice(0, idx) : str;
  const props = {};
  if (idx >= 0) {
    const end = str.lastIndexOf(']');
    const body = end > idx ? str.slice(idx + 1, end) : str.slice(idx + 1);
    for (const part of body.split(',')) {
      const eq = part.indexOf('=');
      if (eq > 0) props[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
    }
  }
  return { id, props };
}

function resolveColorHex(id) {
  if (BLOCK_COLOR_TABLE[id] !== undefined) return BLOCK_COLOR_TABLE[id];
  // Suffix stripping for slabs, stairs, walls, fences, doors, trapdoors, carpets, beds, buttons, gates
  const base = id
    .replace(/_(?:slab|stairs|wall|fence_gate|fence|door|trapdoor|carpet|bed|pressure_plate|button|sign|hanging_sign)$/, '');
  if (BLOCK_COLOR_TABLE[base] !== undefined) return BLOCK_COLOR_TABLE[base];
  if (BLOCK_COLOR_TABLE[`${base}_planks`] !== undefined) return BLOCK_COLOR_TABLE[`${base}_planks`];
  if (BLOCK_COLOR_TABLE[`${base}_bricks`] !== undefined) return BLOCK_COLOR_TABLE[`${base}_bricks`];
  if (BLOCK_COLOR_TABLE[`${base}s`] !== undefined) return BLOCK_COLOR_TABLE[`${base}s`];
  for (const [prefix, hex] of Object.entries(COLOR_PREFIX_HEX)) {
    if (id.startsWith(`${prefix}_`)) return hex;
  }
  if (id.includes('deepslate')) return 0x4b4e57;
  if (id.includes('stone') || id.includes('cobble')) return 0x828486;
  if (id.includes('dark_oak')) return 0x4b311b;
  if (id.includes('spruce')) return 0x7a5937;
  if (id.includes('birch')) return 0xd3c38d;
  if (id.includes('jungle')) return 0xaa7b59;
  if (id.includes('cherry')) return 0xe5b3be;
  if (id.includes('oak') || id.includes('wood') || id.includes('plank')) return 0xb8945f;
  if (id.includes('brick')) return 0x9b5646;
  if (id.includes('glass')) return 0xa8dcf2;
  if (id.includes('sand')) return 0xddd1a5;
  if (id.includes('leaves')) return 0x4e7e36;
  if (id.includes('copper')) return 0xc06d4f;
  if (id.includes('iron')) return 0xd2d4d6;
  if (id.includes('gold')) return 0xf0c942;
  return 0x94a2b0;
}

/**
 * Classify a Minecraft block state into one or more local box primitives in unit-cube space [0..1]^3.
 * Each primitive: { cx, cy, cz, sx, sy, sz, color, opacity?, emissive? }
 */
export function describeBlueprintBlockBoxes(blockState) {
  const { id, props } = parseBlockState(blockState);
  if (!id || id === 'air' || id === 'cave_air' || id === 'void_air' || id === 'structure_void') return [];

  const color = resolveColorHex(id);

  // Translucent water (slightly recessed surface so irrigation canals & rivers stand out cleanly)
  if (id === 'water') {
    return [{ cx: 0.5, cy: 0.44, cz: 0.5, sx: 0.994, sy: 0.88, sz: 0.994, color, opacity: 0.78 }];
  }

  // Tilled farmland & dirt paths (15/16-block height just like Minecraft so borders read clearly)
  if (id === 'farmland' || id === 'dirt_path') {
    return [{ cx: 0.5, cy: 0.468, cz: 0.5, sx: 0.994, sy: 0.936, sz: 0.994, color }];
  }

  // Crops (slender 2-row stalks so dark moist farmland stays visible underneath)
  if (id === 'wheat' || id === 'carrots' || id === 'potatoes' || id === 'beetroots') {
    return [
      { cx: 0.28, cy: 0.23, cz: 0.5, sx: 0.22, sy: 0.46, sz: 0.84, color },
      { cx: 0.72, cy: 0.23, cz: 0.5, sx: 0.22, sy: 0.46, sz: 0.84, color },
    ];
  }

  // Translucent glass / glass panes
  if (id.includes('glass_pane')) {
    return [{ cx: 0.5, cy: 0.5, cz: 0.5, sx: 0.24, sy: 0.996, sz: 0.996, color, opacity: 0.48 }];
  }
  if (id.includes('glass')) {
    return [{ cx: 0.5, cy: 0.5, cz: 0.5, sx: 0.994, sy: 0.994, sz: 0.994, color, opacity: 0.44 }];
  }

  // Lighting fixtures (emissive glow)
  if (id.endsWith('torch')) {
    return [
      { cx: 0.5, cy: 0.28, cz: 0.5, sx: 0.14, sy: 0.56, sz: 0.14, color: 0x7a5632 },
      { cx: 0.5, cy: 0.62, cz: 0.5, sx: 0.18, sy: 0.18, sz: 0.18, color, emissive: color },
    ];
  }
  if (id.endsWith('lantern')) {
    const cy = props.hanging === 'true' ? 0.56 : 0.28;
    return [
      { cx: 0.5, cy, cz: 0.5, sx: 0.42, sy: 0.48, sz: 0.42, color, emissive: color },
      { cx: 0.5, cy: cy + 0.28, cz: 0.5, sx: 0.26, sy: 0.12, sz: 0.26, color: 0x3b424d },
    ];
  }
  if (id.endsWith('campfire')) {
    return [
      { cx: 0.5, cy: 0.16, cz: 0.5, sx: 0.9, sy: 0.32, sz: 0.9, color: 0x624528 },
      { cx: 0.5, cy: 0.42, cz: 0.5, sx: 0.48, sy: 0.34, sz: 0.48, color, emissive: color },
    ];
  }
  if (id === 'glowstone' || id === 'shroomlight' || id === 'sea_lantern') {
    return [{ cx: 0.5, cy: 0.5, cz: 0.5, sx: 0.994, sy: 0.994, sz: 0.994, color, emissive: color }];
  }

  // Slabs
  if (id.endsWith('_slab')) {
    if (props.type === 'double') {
      return [{ cx: 0.5, cy: 0.5, cz: 0.5, sx: 0.994, sy: 0.994, sz: 0.994, color }];
    }
    const cy = props.type === 'top' ? 0.75 : 0.25;
    return [{ cx: 0.5, cy, cz: 0.5, sx: 0.994, sy: 0.496, sz: 0.994, color }];
  }

  // Stairs (2-part stepped geometry matching facing & half)
  if (id.endsWith('_stairs')) {
    const isTop = props.half === 'top';
    const baseCy = isTop ? 0.75 : 0.25;
    const stepCy = isTop ? 0.25 : 0.75;
    const facing = props.facing || 'north';
    const step = { cx: 0.5, cy: stepCy, cz: 0.5, sx: 0.994, sy: 0.496, sz: 0.994, color };
    if (facing === 'north') { step.cz = 0.25; step.sz = 0.496; }
    else if (facing === 'south') { step.cz = 0.75; step.sz = 0.496; }
    else if (facing === 'west') { step.cx = 0.25; step.sx = 0.496; }
    else { step.cx = 0.75; step.sx = 0.496; }
    return [
      { cx: 0.5, cy: baseCy, cz: 0.5, sx: 0.994, sy: 0.496, sz: 0.994, color },
      step,
    ];
  }

  // Beds (distinct mattress + white pillow on head)
  if (id.endsWith('_bed')) {
    const isHead = props.part === 'head';
    return [
      { cx: 0.5, cy: 0.14, cz: 0.5, sx: 0.96, sy: 0.24, sz: 0.96, color: 0x8a6139 },
      { cx: 0.5, cy: 0.41, cz: 0.5, sx: 0.96, sy: 0.30, sz: 0.96, color: isHead ? 0xf2f4f7 : color },
    ];
  }

  // Doors (thin panel aligned to facing edge)
  if (id.endsWith('_door')) {
    const f = props.facing || 'north';
    if (f === 'north') return [{ cx: 0.5, cy: 0.5, cz: 0.91, sx: 0.994, sy: 0.994, sz: 0.18, color }];
    if (f === 'south') return [{ cx: 0.5, cy: 0.5, cz: 0.09, sx: 0.994, sy: 0.994, sz: 0.18, color }];
    if (f === 'west') return [{ cx: 0.91, cy: 0.5, cz: 0.5, sx: 0.18, sy: 0.994, sz: 0.994, color }];
    return [{ cx: 0.09, cy: 0.5, cz: 0.5, sx: 0.18, sy: 0.994, sz: 0.994, color }];
  }

  // Trapdoors
  if (id.endsWith('_trapdoor')) {
    const cy = props.half === 'top' ? 0.91 : 0.09;
    return [{ cx: 0.5, cy, cz: 0.5, sx: 0.994, sy: 0.18, sz: 0.994, color }];
  }

  // Carpets
  if (id.endsWith('_carpet')) {
    return [{ cx: 0.5, cy: 0.035, cz: 0.5, sx: 0.98, sy: 0.07, sz: 0.98, color }];
  }

  // Walls, fences & fence gates
  if (id.endsWith('_wall')) {
    return [{ cx: 0.5, cy: 0.5, cz: 0.5, sx: 0.48, sy: 0.996, sz: 0.48, color }];
  }
  if (id.endsWith('_fence_gate')) {
    const f = props.facing || 'north';
    const isEW = f === 'east' || f === 'west';
    return isEW
      ? [{ cx: 0.5, cy: 0.48, cz: 0.5, sx: 0.22, sy: 0.78, sz: 0.96, color }]
      : [{ cx: 0.5, cy: 0.48, cz: 0.5, sx: 0.96, sy: 0.78, sz: 0.22, color }];
  }
  if (id.endsWith('_fence')) {
    return [{ cx: 0.5, cy: 0.5, cz: 0.5, sx: 0.28, sy: 0.996, sz: 0.28, color }];
  }

  // Ladders
  if (id === 'ladder') {
    const f = props.facing || 'north';
    if (f === 'north') return [{ cx: 0.5, cy: 0.5, cz: 0.94, sx: 0.88, sy: 0.994, sz: 0.12, color }];
    if (f === 'south') return [{ cx: 0.5, cy: 0.5, cz: 0.06, sx: 0.88, sy: 0.994, sz: 0.12, color }];
    if (f === 'west') return [{ cx: 0.94, cy: 0.5, cz: 0.5, sx: 0.12, sy: 0.994, sz: 0.88, color }];
    return [{ cx: 0.06, cy: 0.5, cz: 0.5, sx: 0.12, sy: 0.994, sz: 0.88, color }];
  }

  // Chests (slightly inset with bright clasp accent)
  if (id === 'chest' || id === 'trapped_chest' || id === 'ender_chest') {
    return [
      { cx: 0.5, cy: 0.44, cz: 0.5, sx: 0.875, sy: 0.875, sz: 0.875, color },
      { cx: 0.5, cy: 0.58, cz: 0.5, sx: 0.91, sy: 0.12, sz: 0.91, color: 0xf2c952 },
    ];
  }

  // Flower pots
  if (id === 'flower_pot' || id.startsWith('potted_')) {
    return [
      { cx: 0.5, cy: 0.19, cz: 0.5, sx: 0.38, sy: 0.38, sz: 0.38, color: 0x9b5542 },
      ...(id.startsWith('potted_') ? [{ cx: 0.5, cy: 0.52, cz: 0.5, sx: 0.26, sy: 0.32, sz: 0.26, color: 0x62a844 }] : []),
    ];
  }

  // Default full voxel cube (tiny 0.006 inset reveals subtle crisp voxel seams like an architectural model)
  return [{ cx: 0.5, cy: 0.5, cz: 0.5, sx: 0.994, sy: 0.994, sz: 0.994, color }];
}

/**
 * Build a pure-client Three.js Studio Scene for a blueprint's 3D voxel preview.
 * Caller positions `group` at `(origin.toSceneX(anchor[0]), origin.toSceneY(anchor[1]), origin.toSceneZ(anchor[2]))`
 * so the blueprint renders at pixel-exact camera alignment with the live world!
 */
export function createBlueprintPreviewScene(blueprintPreview) {
  const { size, palette, voxels } = blueprintPreview;
  const [sx, , sz] = size;

  const scene = new Scene();
  scene.background = new Color(STUDIO_BG_HEX);

  // 3-point crisp architectural lighting so top/side faces separate cleanly
  scene.add(new AmbientLight(0xd9e7f5, 0.72));
  scene.add(new HemisphereLight(0xf3f8ff, 0x3b4a5e, 0.55));
  const keyLight = new DirectionalLight(0xfff4e0, 1.15);
  keyLight.position.set(18, 28, 16);
  scene.add(keyLight);
  const rimLight = new DirectionalLight(0x9bcaff, 0.48);
  rimLight.position.set(-16, 14, -18);
  scene.add(rimLight);

  const group = new Group();
  scene.add(group);

  const geometries = [];
  const materials = [];

  // Subtle ground baseplate & 1-block grid at local y = 0 so foundation level is unmistakable
  const pad = 2;
  const plateW = sx + pad * 2;
  const plateD = sz + pad * 2;
  const plateGeo = new PlaneGeometry(plateW, plateD);
  plateGeo.rotateX(-Math.PI / 2);
  const plateMat = new MeshLambertMaterial({ color: BASEPLATE_HEX });
  const plate = new Mesh(plateGeo, plateMat);
  plate.position.set(sx / 2, -0.02, sz / 2);
  group.add(plate);
  geometries.push(plateGeo);
  materials.push(plateMat);

  const gridVerts = [];
  for (let x = -pad; x <= sx + pad; x += 1) {
    gridVerts.push(x, -0.01, -pad, x, -0.01, sz + pad);
  }
  for (let z = -pad; z <= sz + pad; z += 1) {
    gridVerts.push(-pad, -0.01, z, sx + pad, -0.01, z);
  }
  const gridGeo = new BufferGeometry();
  gridGeo.setAttribute('position', new Float32BufferAttribute(gridVerts, 3));
  const gridMat = new LineBasicMaterial({ color: GRID_HEX, transparent: true, opacity: 0.34 });
  group.add(new LineSegments(gridGeo, gridMat));
  geometries.push(gridGeo);
  materials.push(gridMat);

  // Batch boxes by material key using a single shared unit BoxGeometry + InstancedMesh per material!
  const unitBoxGeo = new BoxGeometry(1, 1, 1);
  geometries.push(unitBoxGeo);

  // Pre-describe each palette entry once
  const paletteBoxes = palette.map((state) => describeBlueprintBlockBoxes(state));
  const buckets = new Map();

  for (let i = 0; i + 3 < voxels.length; i += 4) {
    const lx = voxels[i];
    const ly = voxels[i + 1];
    const lz = voxels[i + 2];
    const pIdx = voxels[i + 3];
    const boxes = paletteBoxes[pIdx];
    if (!boxes || boxes.length === 0) continue;
    for (const b of boxes) {
      const matKey = `${b.color}|${b.opacity ?? 1}|${b.emissive ?? 0}`;
      let list = buckets.get(matKey);
      if (!list) {
        list = { color: b.color, opacity: b.opacity ?? 1, emissive: b.emissive ?? 0, transforms: [] };
        buckets.set(matKey, list);
      }
      list.transforms.push([lx + b.cx, ly + b.cy, lz + b.cz, b.sx, b.sy, b.sz]);
    }
  }

  // Render opaque meshes first, translucent glass after
  const sortedBuckets = [...buckets.values()].sort((a, b) => (a.opacity < 1 ? 1 : 0) - (b.opacity < 1 ? 1 : 0));
  const mat4 = new Matrix4();
  for (const bucket of sortedBuckets) {
    const mat = new MeshLambertMaterial({
      color: bucket.color,
      ...(bucket.opacity < 1 ? { transparent: true, opacity: bucket.opacity, depthWrite: false } : {}),
      ...(bucket.emissive ? { emissive: bucket.emissive, emissiveIntensity: 0.45 } : {}),
    });
    materials.push(mat);
    const mesh = new InstancedMesh(unitBoxGeo, mat, bucket.transforms.length);
    for (let j = 0; j < bucket.transforms.length; j += 1) {
      const [px, py, pz, bx, by, bz] = bucket.transforms[j];
      mat4.makeScale(bx, by, bz);
      mat4.setPosition(px, py, pz);
      mesh.setMatrixAt(j, mat4);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  return {
    scene,
    group,
    blockCount: Math.floor(voxels.length / 4),
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}

function createStudioScaffoldBase(sx, sz, pad = 3) {
  const scene = new Scene();
  scene.background = new Color(STUDIO_BG_HEX);

  scene.add(new AmbientLight(0xd9e7f5, 0.76));
  scene.add(new HemisphereLight(0xf3f8ff, 0x3b4a5e, 0.56));
  const keyLight = new DirectionalLight(0xfff4e0, 1.15);
  keyLight.position.set(18, 28, 16);
  scene.add(keyLight);
  const rimLight = new DirectionalLight(0x9bcaff, 0.52);
  rimLight.position.set(-16, 14, -18);
  scene.add(rimLight);

  const group = new Group();
  scene.add(group);

  const geometries = [];
  const materials = [];

  const plateW = sx + pad * 2;
  const plateD = sz + pad * 2;
  const plateGeo = new PlaneGeometry(plateW, plateD);
  plateGeo.rotateX(-Math.PI / 2);
  const plateMat = new MeshLambertMaterial({ color: BASEPLATE_HEX });
  const plate = new Mesh(plateGeo, plateMat);
  plate.position.set(sx / 2, -0.02, sz / 2);
  group.add(plate);
  geometries.push(plateGeo);
  materials.push(plateMat);

  const gridVerts = [];
  for (let x = -pad; x <= sx + pad; x += 1) {
    gridVerts.push(x, -0.01, -pad, x, -0.01, sz + pad);
  }
  for (let z = -pad; z <= sz + pad; z += 1) {
    gridVerts.push(-pad, -0.01, z, sx + pad, -0.01, z);
  }
  const gridGeo = new BufferGeometry();
  gridGeo.setAttribute('position', new Float32BufferAttribute(gridVerts, 3));
  const gridMat = new LineBasicMaterial({ color: GRID_HEX, transparent: true, opacity: 0.34 });
  group.add(new LineSegments(gridGeo, gridMat));
  geometries.push(gridGeo);
  materials.push(gridMat);

  return { scene, group, geometries, materials };
}

function addInstancedCubes(group, unitBoxGeo, coords, material, scale = 0.98) {
  const count = Math.floor(coords.length / 3);
  if (count <= 0) return null;
  const mesh = new InstancedMesh(unitBoxGeo, material, count);
  const mat4 = new Matrix4();
  for (let i = 0; i < count; i += 1) {
    const x = coords[i * 3];
    const y = coords[i * 3 + 1];
    const z = coords[i * 3 + 2];
    mat4.makeScale(scale, scale, scale);
    mat4.setPosition(x + 0.5, y + 0.5, z + 0.5);
    mesh.setMatrixAt(i, mat4);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  group.add(mesh);
  return mesh;
}

function addPaletteVoxelsToGroup(group, unitBoxGeo, materials, palette, flatVoxels, options = {}) {
  const paletteBoxes = palette.map((state) => describeBlueprintBlockBoxes(state));
  const buckets = new Map();
  const forceOpacity = options.forceOpacity ?? null;
  const tintColor = options.tintColor ?? null;

  for (let i = 0; i + 3 < flatVoxels.length; i += 4) {
    const lx = flatVoxels[i];
    const ly = flatVoxels[i + 1];
    const lz = flatVoxels[i + 2];
    const pIdx = flatVoxels[i + 3];
    const boxes = paletteBoxes[pIdx];
    if (!boxes || boxes.length === 0) continue;
    for (const b of boxes) {
      const color = tintColor ?? b.color;
      const opacity = forceOpacity !== null ? forceOpacity : (b.opacity ?? 1);
      const emissive = tintColor ? 0 : (b.emissive ?? 0);
      const matKey = `${color}|${opacity}|${emissive}`;
      let list = buckets.get(matKey);
      if (!list) {
        list = { color, opacity, emissive, transforms: [] };
        buckets.set(matKey, list);
      }
      list.transforms.push([lx + b.cx, ly + b.cy, lz + b.cz, b.sx, b.sy, b.sz]);
    }
  }

  const sorted = [...buckets.values()].sort((a, b) => (a.opacity < 1 ? 1 : 0) - (b.opacity < 1 ? 1 : 0));
  const mat4 = new Matrix4();
  for (const bucket of sorted) {
    const mat = new MeshLambertMaterial({
      color: bucket.color,
      ...(bucket.opacity < 1 ? { transparent: true, opacity: bucket.opacity, depthWrite: false } : {}),
      ...(bucket.emissive ? { emissive: bucket.emissive, emissiveIntensity: 0.45 } : {}),
    });
    materials.push(mat);
    const mesh = new InstancedMesh(unitBoxGeo, mat, bucket.transforms.length);
    for (let j = 0; j < bucket.transforms.length; j += 1) {
      const [px, py, pz, bx, by, bz] = bucket.transforms[j];
      mat4.makeScale(bx, by, bz);
      mat4.setPosition(px, py, pz);
      mesh.setMatrixAt(j, mat4);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
}

/**
 * Build a pure-client Three.js Studio Scene for one of the 4 Rehearsal Storyboard phases:
 *   - 'clear': ghost target silhouette + crimson-red clearVoxels + magenta issueVoxels
 *   - 'foundation': cleared pad + warm earth foundationVoxels + subtle blueprint ghost
 *   - 'mid_build': built voxels up to midBuildIndex + translucent cyan scaffolds + gold path + builder marker
 *   - 'finished': 100% completed building (+ any leftover scaffolds highlighted in warning red if > 0)
 */
export function createRehearsalPhaseScene(rehearsal, phaseMode = 'mid_build') {
  const [sx, , sz] = rehearsal.size;
  const { scene, group, geometries, materials } = createStudioScaffoldBase(sx, sz, 3);
  const unitBoxGeo = new BoxGeometry(1, 1, 1);
  geometries.push(unitBoxGeo);

  const palette = Array.isArray(rehearsal.palette) ? rehearsal.palette : [];
  const timeline = Array.isArray(rehearsal.timeline) ? rehearsal.timeline : [];

  if (phaseMode === 'clear') {
    // Subtle blueprint ghost so viewer immediately maps where obstructions sit
    addPaletteVoxelsToGroup(group, unitBoxGeo, materials, palette, rehearsal.blueprintVoxels ?? [], {
      forceOpacity: 0.2,
      tintColor: 0x6ea8c8,
    });
    // Crimson blocks to clear in Phase 0
    const clearMat = new MeshLambertMaterial({
      color: 0xff4b5c,
      emissive: 0x991b2b,
      emissiveIntensity: 0.35,
      transparent: true,
      opacity: 0.84,
    });
    materials.push(clearMat);
    addInstancedCubes(group, unitBoxGeo, rehearsal.clearVoxels ?? [], clearMat, 0.96);

    // Blockers / issues (bright magenta-crimson alert)
    const issueMat = new MeshLambertMaterial({
      color: 0xff2a85,
      emissive: 0xd91668,
      emissiveIntensity: 0.55,
      transparent: true,
      opacity: 0.92,
    });
    materials.push(issueMat);
    addInstancedCubes(group, unitBoxGeo, rehearsal.issueVoxels ?? [], issueMat, 1.02);
  } else if (phaseMode === 'foundation') {
    // Clean pad with foundation underpinning blocks highlighted warmly
    addPaletteVoxelsToGroup(group, unitBoxGeo, materials, palette, rehearsal.foundationVoxels ?? [], {
      tintColor: 0xc28a4f,
    });
    addPaletteVoxelsToGroup(group, unitBoxGeo, materials, palette, rehearsal.blueprintVoxels ?? [], {
      forceOpacity: 0.16,
      tintColor: 0x7fd6ff,
    });
    // Show first-layer floor outline gently if foundation had 0 holes so panel still reads clearly
    if ((rehearsal.foundationVoxels?.length ?? 0) === 0) {
      const padAccentMat = new MeshLambertMaterial({
        color: 0x3f8f6b,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
      });
      materials.push(padAccentMat);
      const padGeo = new PlaneGeometry(sx, sz);
      padGeo.rotateX(-Math.PI / 2);
      geometries.push(padGeo);
      const padMesh = new Mesh(padGeo, padAccentMat);
      padMesh.position.set(sx / 2, 0.01, sz / 2);
      group.add(padMesh);
    }
  } else if (phaseMode === 'mid_build') {
    const cutoff = Math.max(0, Math.min(timeline.length, rehearsal.midBuildIndex ?? Math.floor(timeline.length * 0.65)));
    const placedVoxels = [];
    const activeScaffolds = new Map();
    const pathVerts = [];
    let lastAv = null;

    for (let i = 0; i < cutoff; i += 1) {
      const ev = timeline[i];
      if (!ev) continue;
      if (ev.op === 'F' || ev.op === 'B') {
        if (ev.pal >= 0) placedVoxels.push(ev.lx, ev.ly, ev.lz, ev.pal);
      } else if (ev.op === 'S') {
        activeScaffolds.set(`${ev.lx},${ev.ly},${ev.lz}`, [ev.lx, ev.ly, ev.lz]);
      } else if (ev.op === 'D') {
        activeScaffolds.delete(`${ev.lx},${ev.ly},${ev.lz}`);
      }
      if (!lastAv || lastAv[0] !== ev.ax || lastAv[1] !== ev.ay || lastAv[2] !== ev.az) {
        pathVerts.push(ev.ax + 0.5, ev.ay + 0.35, ev.az + 0.5);
        lastAv = [ev.ax, ev.ay, ev.az];
      }
    }
    // Include foundation voxels if already placed
    addPaletteVoxelsToGroup(group, unitBoxGeo, materials, palette, placedVoxels);

    // Translucent cyan-blue exterior spiral scaffolding (prefer active at cutoff; fallback to all planned scaffolds if cutoff fell before/after)
    const scaffoldCoords = [];
    if (activeScaffolds.size > 0) {
      for (const pos of activeScaffolds.values()) scaffoldCoords.push(pos[0], pos[1], pos[2]);
    } else if (Array.isArray(rehearsal.scaffoldVoxels) && rehearsal.scaffoldVoxels.length > 0) {
      scaffoldCoords.push(...rehearsal.scaffoldVoxels);
    }
    const scafMat = new MeshLambertMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.42,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    materials.push(scafMat);
    addInstancedCubes(group, unitBoxGeo, scaffoldCoords, scafMat, 0.96);

    // 3D builder path polyline (gold)
    const usePathVerts = pathVerts.length >= 6
      ? pathVerts
      : (() => {
        const pts = rehearsal.pathPoints ?? [];
        const out = [];
        for (let i = 0; i + 2 < pts.length; i += 3) out.push(pts[i] + 0.5, pts[i + 1] + 0.35, pts[i + 2] + 0.5);
        return out;
      })();
    if (usePathVerts.length >= 6) {
      const pathGeo = new BufferGeometry();
      pathGeo.setAttribute('position', new Float32BufferAttribute(usePathVerts, 3));
      const pathMat = new LineBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.92 });
      geometries.push(pathGeo);
      materials.push(pathMat);
      group.add(new Line(pathGeo, pathMat));
    }
    // Virtual builder avatar marker
    if (lastAv) {
      const avGeo = new BoxGeometry(0.58, 1.72, 0.58);
      const avMat = new MeshLambertMaterial({ color: 0x5df2e2, emissive: 0x16a394, emissiveIntensity: 0.55 });
      geometries.push(avGeo);
      materials.push(avMat);
      const avMesh = new Mesh(avGeo, avMat);
      avMesh.position.set(lastAv[0] + 0.5, lastAv[1] + 0.86, lastAv[2] + 0.5);
      group.add(avMesh);
    }
  } else {
    // 'finished': complete target architecture + foundation (and zero scaffolds unless rehearsal detected leftovers)
    addPaletteVoxelsToGroup(group, unitBoxGeo, materials, palette, rehearsal.foundationVoxels ?? []);
    addPaletteVoxelsToGroup(group, unitBoxGeo, materials, palette, rehearsal.blueprintVoxels ?? []);
    // Check if any scaffolds remained after full timeline replay
    const leftover = new Map();
    for (const ev of timeline) {
      if (ev.op === 'S') leftover.set(`${ev.lx},${ev.ly},${ev.lz}`, [ev.lx, ev.ly, ev.lz]);
      else if (ev.op === 'D') leftover.delete(`${ev.lx},${ev.ly},${ev.lz}`);
    }
    if (leftover.size > 0) {
      const warnCoords = [];
      for (const pos of leftover.values()) warnCoords.push(pos[0], pos[1], pos[2]);
      const warnMat = new MeshLambertMaterial({
        color: 0xff5a5f,
        emissive: 0xb91c1c,
        emissiveIntensity: 0.5,
        transparent: true,
        opacity: 0.85,
      });
      materials.push(warnMat);
      addInstancedCubes(group, unitBoxGeo, warnCoords, warnMat, 1.0);
    }
  }

  return {
    scene,
    group,
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}

/**
 * Create a live, zero-allocation step-scrubbable 3D Rehearsal Overlay Group for the interactive
 * `/godview/` Three.js world scene. Caller positions `group` at `sceneOrigin.toScene(anchor)`.
 */
export function createLiveRehearsalGroup(rehearsal) {
  const group = new Group();
  group.name = 'godview-live-rehearsal';

  const geometries = [];
  const materials = [];
  const unitBoxGeo = new BoxGeometry(1, 1, 1);
  geometries.push(unitBoxGeo);

  const timeline = Array.isArray(rehearsal.timeline) ? rehearsal.timeline : [];
  const palette = Array.isArray(rehearsal.palette) ? rehearsal.palette : [];
  const totalSteps = timeline.length;
  const zeroMat = new Matrix4().makeScale(0, 0, 0);
  const tmpMat = new Matrix4();

  // Map each clear cell to the timeline index where it gets cleared (visible for step < clearIdx)
  const clearItems = [];
  const foundItems = [];
  const buildEntries = []; // { stepIdx, lx, ly, lz, pal }
  const scaffoldLifecycle = []; // { pos, startStep, endStep }
  const activeScafStart = new Map();

  for (let i = 0; i < totalSteps; i += 1) {
    const ev = timeline[i];
    if (!ev) continue;
    const key = `${ev.lx},${ev.ly},${ev.lz}`;
    if (ev.op === 'C') {
      clearItems.push({ stepIdx: i, lx: ev.lx, ly: ev.ly, lz: ev.lz });
    } else if (ev.op === 'F') {
      foundItems.push({ stepIdx: i, lx: ev.lx, ly: ev.ly, lz: ev.lz });
    } else if (ev.op === 'B' && ev.pal >= 0) {
      buildEntries.push({ stepIdx: i, lx: ev.lx, ly: ev.ly, lz: ev.lz, pal: ev.pal });
    } else if (ev.op === 'S') {
      activeScafStart.set(key, { lx: ev.lx, ly: ev.ly, lz: ev.lz, startStep: i, endStep: totalSteps + 1 });
    } else if (ev.op === 'D') {
      const rec = activeScafStart.get(key);
      if (rec) {
        rec.endStep = i;
        scaffoldLifecycle.push(rec);
        activeScafStart.delete(key);
      }
    }
  }
  for (const rec of activeScafStart.values()) scaffoldLifecycle.push(rec);

  // 1. Clear markers (crimson translucent cubes, visible BEFORE stepIdx)
  let clearMesh = null;
  if (clearItems.length > 0) {
    const mat = new MeshLambertMaterial({
      color: 0xff4b5c,
      emissive: 0x991b2b,
      emissiveIntensity: 0.4,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    materials.push(mat);
    clearMesh = new InstancedMesh(unitBoxGeo, mat, clearItems.length);
    clearMesh.frustumCulled = false;
    clearMesh.renderOrder = 14;
    group.add(clearMesh);
  }

  // 2. Foundation fills (warm earth cubes, visible AT/AFTER stepIdx)
  let foundMesh = null;
  if (foundItems.length > 0) {
    const mat = new MeshLambertMaterial({
      color: 0xc28a4f,
      transparent: true,
      opacity: 0.88,
    });
    materials.push(mat);
    foundMesh = new InstancedMesh(unitBoxGeo, mat, foundItems.length);
    foundMesh.frustumCulled = false;
    foundMesh.renderOrder = 12;
    group.add(foundMesh);
  }

  // 3. Blueprint build blocks grouped by material bucket for O(1) instanced draw calls
  const paletteBoxes = palette.map((state) => describeBlueprintBlockBoxes(state));
  const buildBucketMap = new Map();
  for (const bEntry of buildEntries) {
    const boxes = paletteBoxes[bEntry.pal];
    if (!boxes || boxes.length === 0) continue;
    for (const b of boxes) {
      const opacity = Math.min(0.88, b.opacity ?? 0.88);
      const matKey = `${b.color}|${opacity}|${b.emissive ?? 0}`;
      let bucket = buildBucketMap.get(matKey);
      if (!bucket) {
        bucket = { color: b.color, opacity, emissive: b.emissive ?? 0, items: [] };
        buildBucketMap.set(matKey, bucket);
      }
      bucket.items.push({
        stepIdx: bEntry.stepIdx,
        px: bEntry.lx + b.cx,
        py: bEntry.ly + b.cy,
        pz: bEntry.lz + b.cz,
        sx: b.sx,
        sy: b.sy,
        sz: b.sz,
      });
    }
  }
  const buildBuckets = [];
  for (const b of buildBucketMap.values()) {
    const mat = new MeshLambertMaterial({
      color: b.color,
      transparent: true,
      opacity: b.opacity,
      ...(b.emissive ? { emissive: b.emissive, emissiveIntensity: 0.45 } : {}),
    });
    materials.push(mat);
    const mesh = new InstancedMesh(unitBoxGeo, mat, b.items.length);
    mesh.frustumCulled = false;
    mesh.renderOrder = 13;
    group.add(mesh);
    buildBuckets.push({ mesh, items: b.items });
  }

  // 4. Exterior planned scaffolds (glowing cyan-blue translucent cubes, visible while startStep <= step < endStep)
  let scaffoldMesh = null;
  if (scaffoldLifecycle.length > 0) {
    const mat = new MeshLambertMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.5,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });
    materials.push(mat);
    scaffoldMesh = new InstancedMesh(unitBoxGeo, mat, scaffoldLifecycle.length);
    scaffoldMesh.frustumCulled = false;
    scaffoldMesh.renderOrder = 15;
    group.add(scaffoldMesh);
  }

  // 5. Issue blockers (always visible alert cubes if any)
  if ((rehearsal.issueVoxels?.length ?? 0) >= 3) {
    const issueMat = new MeshLambertMaterial({
      color: 0xff2a85,
      emissive: 0xd91668,
      emissiveIntensity: 0.6,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    materials.push(issueMat);
    const im = addInstancedCubes(group, unitBoxGeo, rehearsal.issueVoxels, issueMat, 1.03);
    if (im) im.renderOrder = 16;
  }

  // 6. Virtual builder avatar marker & progressive 3D path line
  const avGeo = new BoxGeometry(0.56, 1.72, 0.56);
  const avMat = new MeshLambertMaterial({
    color: 0x5df2e2,
    emissive: 0x14b8a6,
    emissiveIntensity: 0.65,
    transparent: true,
    opacity: 0.92,
  });
  geometries.push(avGeo);
  materials.push(avMat);
  const avatarMesh = new Mesh(avGeo, avMat);
  avatarMesh.renderOrder = 18;
  avatarMesh.visible = false;
  group.add(avatarMesh);

  let pathLine = null;
  const pathVerts = new Float32Array(Math.max(1, totalSteps) * 3);
  for (let i = 0; i < totalSteps; i += 1) {
    const ev = timeline[i];
    pathVerts[i * 3] = (ev?.ax ?? 0) + 0.5;
    pathVerts[i * 3 + 1] = (ev?.ay ?? 0) + 0.35;
    pathVerts[i * 3 + 2] = (ev?.az ?? 0) + 0.5;
  }
  if (totalSteps >= 2) {
    const pathGeo = new BufferGeometry();
    pathGeo.setAttribute('position', new Float32BufferAttribute(pathVerts, 3));
    pathGeo.setDrawRange(0, 0);
    const pathMat = new LineBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.9, depthTest: true });
    geometries.push(pathGeo);
    materials.push(pathMat);
    pathLine = new Line(pathGeo, pathMat);
    pathLine.frustumCulled = false;
    pathLine.renderOrder = 17;
    group.add(pathLine);
  }

  // Phase start indices for quick jump buttons
  const phaseStarts = {
    clear: 0,
    foundation: timeline.findIndex((e) => e.op === 'F'),
    build: timeline.findIndex((e) => e.op === 'B' || e.op === 'S'),
    teardown: timeline.findIndex((e) => e.op === 'D'),
    done: totalSteps,
  };
  if (phaseStarts.foundation < 0) phaseStarts.foundation = Math.max(0, phaseStarts.build);
  if (phaseStarts.build < 0) phaseStarts.build = 0;
  if (phaseStarts.teardown < 0) phaseStarts.teardown = totalSteps;

  let lastAppliedStep = -1;

  function setStep(rawStep) {
    const step = Math.max(0, Math.min(totalSteps, Math.floor(rawStep)));
    if (step === lastAppliedStep) return;
    lastAppliedStep = step;

    if (clearMesh) {
      for (let i = 0; i < clearItems.length; i += 1) {
        const it = clearItems[i];
        if (step <= it.stepIdx) {
          tmpMat.makeScale(0.96, 0.96, 0.96);
          tmpMat.setPosition(it.lx + 0.5, it.ly + 0.5, it.lz + 0.5);
          clearMesh.setMatrixAt(i, tmpMat);
        } else {
          clearMesh.setMatrixAt(i, zeroMat);
        }
      }
      clearMesh.instanceMatrix.needsUpdate = true;
    }

    if (foundMesh) {
      for (let i = 0; i < foundItems.length; i += 1) {
        const it = foundItems[i];
        if (step > it.stepIdx) {
          tmpMat.makeScale(0.98, 0.98, 0.98);
          tmpMat.setPosition(it.lx + 0.5, it.ly + 0.5, it.lz + 0.5);
          foundMesh.setMatrixAt(i, tmpMat);
        } else {
          foundMesh.setMatrixAt(i, zeroMat);
        }
      }
      foundMesh.instanceMatrix.needsUpdate = true;
    }

    for (const bucket of buildBuckets) {
      const { mesh, items } = bucket;
      for (let i = 0; i < items.length; i += 1) {
        const it = items[i];
        if (step > it.stepIdx) {
          tmpMat.makeScale(it.sx, it.sy, it.sz);
          tmpMat.setPosition(it.px, it.py, it.pz);
          mesh.setMatrixAt(i, tmpMat);
        } else {
          mesh.setMatrixAt(i, zeroMat);
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
    }

    if (scaffoldMesh) {
      for (let i = 0; i < scaffoldLifecycle.length; i += 1) {
        const sc = scaffoldLifecycle[i];
        if (step > sc.startStep && step <= sc.endStep) {
          tmpMat.makeScale(0.96, 0.96, 0.96);
          tmpMat.setPosition(sc.lx + 0.5, sc.ly + 0.5, sc.lz + 0.5);
          scaffoldMesh.setMatrixAt(i, tmpMat);
        } else {
          scaffoldMesh.setMatrixAt(i, zeroMat);
        }
      }
      scaffoldMesh.instanceMatrix.needsUpdate = true;
    }

    if (pathLine) {
      pathLine.geometry.setDrawRange(0, Math.min(totalSteps, Math.max(0, step)));
    }

    const ev = step > 0 ? timeline[Math.min(totalSteps - 1, step - 1)] : timeline[0];
    if (ev) {
      avatarMesh.visible = true;
      avatarMesh.position.set(ev.ax + 0.5, ev.ay + 0.86, ev.az + 0.5);
    } else {
      avatarMesh.visible = false;
    }
  }

  function getPhaseLabel(rawStep) {
    const step = Math.max(0, Math.min(totalSteps, Math.floor(rawStep)));
    if (step >= totalSteps) return rehearsal.ok ? '✓ 拆架完工' : '⚠ 预演完成(含风险)';
    const ev = timeline[Math.min(totalSteps - 1, step)];
    if (!ev) return '准备预演';
    if (ev.op === 'C') return '① 顶部清场';
    if (ev.op === 'F') return '② 地基托底';
    if (ev.op === 'S') return '③ 架设外挂脚手架';
    if (ev.op === 'D') return '④ 顶向拆架退场';
    return '③ 退场法施工';
  }

  setStep(0);

  return {
    group,
    anchor: rehearsal.anchor.slice(),
    totalSteps,
    phaseStarts,
    setStep,
    getPhaseLabel,
    dispose() {
      group.parent?.remove(group);
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
