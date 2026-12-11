import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MeshBasicMaterial, PerspectiveCamera, ShaderLib, UniformsUtils, Vector3 } from 'three';
import { Vec3 } from 'vec3';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { advanceReveal, createCutawayUniforms, cutawayMask, patchCutawayMaterial, hasRoomCeiling, CEILING_SCAN_HEIGHT, roomRevealRadius, MAX_ROOM_RADIUS, ROOM_RADIUS, CUTAWAY_MATERIAL_VERSION, setRoomFloorMask } from '../../src/modern-viewer/room-visibility.js';

const point = (x, y, z) => new Vector3(x, y, z);
test('tall room ceilings are detected within a bounded vertical scan', () => {
  for (const height of [2, 6, CEILING_SCAN_HEIGHT]) {
    let samples = 0;
    const ceiling = new Set([`0,${64 + height},0`, `1,${64 + height},0`, `0,${64 + height},1`]);
    assert.equal(hasRoomCeiling({ x: 0.3, y: 64.3, z: 0.3 }, { isSolidBlock(x, y, z) {
      samples++; return ceiling.has(`${x},${y},${z}`);
    } }), true);
    assert.ok(samples <= CEILING_SCAN_HEIGHT * 5);
  }
  assert.equal(hasRoomCeiling({ x: 0, y: 64, z: 0 }, { isSolidBlock: (_x, y) => y > 64 + CEILING_SCAN_HEIGHT }), false);
});

test('a ceiling around a stairwell still reveals the floor but a vertical wall does not', () => {
  assert.equal(hasRoomCeiling(point(0, 64, 0), { isSolidBlock: (x, y, z) => y === 74 && Math.abs(x) + Math.abs(z) === 1 }), true);
  assert.equal(hasRoomCeiling(point(0, 64, 0), { isSolidBlock: x => x === 1 }), false);
});
function fixture(yaw = Math.PI / 4, distance = 16, pitch = 0.82) {
  const target = point(0, 65, 0);
  const camera = new PerspectiveCamera(48, 16 / 9, 0.05, 200);
  camera.position.copy(target).add(point(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(distance));
  camera.lookAt(target);
  camera.updateMatrixWorld(true);
  const settings = { camera: camera.position, target, footY: 64.05, cutoffY: 65.95, covered: false,
    floorMask: { contains: () => true, floorYAt: () => 64 },
    right: new Vector3().setFromMatrixColumn(camera.matrixWorld, 0),
    up: new Vector3().setFromMatrixColumn(camera.matrixWorld, 1),
    forward: camera.getWorldDirection(new Vector3()) };
  return { camera, settings, front: camera.position.clone().lerp(target, 0.6) };
}

test('foreground cut opens nearby floor around the character at every zoom and corner', () => {
  for (const yaw of [Math.PI / 4, 3 * Math.PI / 4, -Math.PI / 4, -3 * Math.PI / 4]) {
    for (const distance of [8, 16, 24]) for (const pitch of [0.82, 1.08]) {
      const { settings, front } = fixture(yaw, distance, pitch);
      assert.equal(cutawayMask(front, settings), 1, 'centre has no residual grid');
      const bodyEdge = front.clone().addScaledVector(settings.right, 0.3).addScaledVector(settings.up, -0.5);
      assert.equal(cutawayMask(bodyEdge, settings), 1, 'arms and feet have a clear margin');
      const side = front.clone().addScaledVector(settings.right, 1.5);
      assert.equal(cutawayMask(side, settings), 1, 'nearby floor is revealed rather than a tiny body peephole');
      assert.equal(cutawayMask(front.clone().addScaledVector(settings.right, 12), settings), 0, 'distant scenery stays solid');
      const behind = settings.target.clone().addScaledVector(settings.forward, 2);
      assert.equal(cutawayMask(behind, settings), 0, 'terrain behind the character stays solid');
    }
  }
});

test('outdoor terrain above the avatar is preserved outside its projected silhouette', () => {
  const { settings } = fixture();
  for (const x of [-20, 0, 20]) {
    assert.equal(cutawayMask(point(x, 86, 0), settings), 0);
  }
  assert.equal(cutawayMask(point(0, 64, 0), settings), 0, 'walkable floor remains');
});

test('room roof opening keeps a local boundary, the lower floor and a soft rim', () => {
  const { settings } = fixture();
  settings.covered = true;
  assert.equal(cutawayMask(point(0, 66, 0), settings), 1);
  assert.equal(cutawayMask(point(4, 65.9, 0), settings), 1, 'a foreground wall concealing floor is also cut');
  assert.equal(cutawayMask(point(6.1, 86, 0), settings), 0);
  const rim = cutawayMask(point(5.6, 70, 0), settings);
  assert.ok(rim > 0 && rim < 1);
});

test('covered tower floors reveal every visible ground corner at each zoom and aspect', () => {
  for (const distance of [8, 16, 32]) for (const aspect of [0.6, 16 / 9, 2.4]) {
    const { settings, camera } = fixture(Math.PI / 4, distance);
    camera.aspect = aspect; camera.updateProjectionMatrix();
    settings.covered = true;
    settings.roomRadius = roomRevealRadius(camera, settings.target, 64);
    for (const x of [-0.95, 0.95]) for (const y of [-0.95, 0.95]) {
      const direction = point(x, y, 1).unproject(camera).sub(camera.position);
      const floor = camera.position.clone().addScaledVector(direction, (64 - camera.position.y) / direction.y);
      assert.equal(cutawayMask(floor.clone().setY(74), settings), 1,
        `upper floor remains at distance=${distance}, aspect=${aspect}, corner=${x},${y}, radius=${settings.roomRadius}, floor=${floor.toArray()}`);
      assert.equal(cutawayMask(floor, settings), 0, 'current walkable floor remains');
    }
    assert.equal(cutawayMask(point(settings.roomRadius + 1, 74, 0), settings), 0, 'distant high terrain retains its boundary');
  }
  const { camera, settings } = fixture(0, 32, 0.02);
  assert.ok(roomRevealRadius(camera, settings.target, 64) <= MAX_ROOM_RADIUS);
});

test('an uncovered cave entrance remains local even when the camera zooms out', () => {
  for (const distance of [8, 16, 32]) for (const aspect of [0.6, 2.4]) {
    const { camera, settings } = fixture(0, distance);
    camera.aspect = aspect; camera.updateProjectionMatrix();
    assert.equal(roomRevealRadius(camera, settings.target, 64, false), ROOM_RADIUS);
  }
});

test('floating-origin translation and display aspect preserve the floor cut and soft rim', () => {
  const { settings, front, camera } = fixture();
  settings.covered = true;
  const sample = point(5.6, 86, 0);
  const original = cutawayMask(sample, settings);
  assert.ok(original > 0 && original < 1);
  for (const aspect of [0.6, 1, 2.4]) {
    camera.aspect = aspect; camera.updateProjectionMatrix();
    assert.equal(cutawayMask(sample, settings), original);
  }
  const shift = point(-1200, 256, 3000);
  const moved = { ...settings, camera: settings.camera.clone().add(shift), target: settings.target.clone().add(shift),
    footY: settings.footY + shift.y, cutoffY: settings.cutoffY + shift.y,
    floorMask: { contains: () => true, floorYAt: () => 64 + shift.y } };
  assert.ok(Math.abs(cutawayMask(sample.clone().add(shift), moved) - original) < 1e-9);
});

test('fade duration is refresh-rate independent and settles when a hidden tab resumes', () => {
  const sample = hz => {
    let value = 0;
    for (let frame = 0; frame < hz / 5; frame++) value = advanceReveal(value, true, 1000 / hz);
    return value;
  };
  assert.ok(Math.abs(sample(30) - sample(60)) < 1e-9);
  assert.ok(sample(60) > 0.97);
  assert.equal(advanceReveal(0, false, 20000), 0);
  let value = 1;
  for (let frame = 0; frame < 40; frame++) value = advanceReveal(value, false, 16);
  assert.equal(value, 0);
});

test('all terrain shaders share one live mask without changing transparent/depth state', () => {
  const uniforms = createCutawayUniforms();
  const materials = Array.from({ length: 3 }, () => ({
    vertexShader: 'void main() { vec3 relativePos = vec3(0.0); }', fragmentShader: 'void main() {}',
    transparent: false, depthWrite: true,
  }));
  for (const material of materials) assert.equal(patchCutawayMaterial(material, uniforms), true);
  uniforms.u_lanternReveal.value = 0.8;
  for (const material of materials) {
    assert.equal(material.uniforms.u_lanternReveal.value, 0.8);
    assert.equal(material.transparent, false);
    assert.equal(material.depthWrite, true);
    const shader = material.fragmentShader;
    material.needsUpdate = false;
    assert.equal(patchCutawayMaterial(material, uniforms), true);
    assert.equal(material.needsUpdate, false);
    assert.equal(material.fragmentShader, shader);
  }
  const unsupported = { vertexShader: 'void main() {}', fragmentShader: 'void main() {}' };
  assert.equal(patchCutawayMaterial(unsupported, uniforms), false);
  assert.equal(unsupported.fragmentShader, 'void main() {}');
});

test('standard leaf and decoration materials use the same bounded fragment mask', () => {
  const uniforms = createCutawayUniforms();
  const material = new MeshBasicMaterial({ transparent: true, alphaTest: 0.5 });
  const originalKey = material.customProgramCacheKey();
  assert.equal(patchCutawayMaterial(material, uniforms), true);
  const shader = { vertexShader: ShaderLib.basic.vertexShader, fragmentShader: ShaderLib.basic.fragmentShader,
    uniforms: UniformsUtils.clone(ShaderLib.basic.uniforms) };
  material.onBeforeCompile(shader, {});
  assert.ok(shader.vertexShader.includes('v_lanternCutawayPosition = (modelMatrix * lanternPosition).xyz'));
  assert.ok(shader.fragmentShader.includes('lanternApplyCutaway();'));
  assert.equal(shader.uniforms.u_lanternRoomRadius, uniforms.u_lanternRoomRadius);
  assert.equal(material.transparent, true);
  assert.equal(material.alphaTest, 0.5);
  const patched = material.onBeforeCompile;
  patchCutawayMaterial(material, uniforms);
  assert.equal(material.onBeforeCompile, patched);
  assert.equal(material.customProgramCacheKey(), `${originalKey}:lantern-visibility-${CUTAWAY_MATERIAL_VERSION}`);
  assert.equal(material.clippingPlanes, null);
});

test('render-time mask follows interpolated entity and camera between network updates', () => {
  const client = readFileSync(new URL('../../src/modern-viewer/client.js', import.meta.url), 'utf8');
  const start = client.indexOf('function updateDungeonVisibilityFrame() {');
  const end = client.indexOf('function scheduleDungeonHoverPick(', start);
  const camera = new PerspectiveCamera(); camera.position.set(4, 10, 8); camera.lookAt(0, 1, 0); camera.updateMatrixWorld();
  const uniforms = createCutawayUniforms(); uniforms.u_lanternCutawayEnabled.value = 2;
  const root = { getWorldPosition: out => out.set(2.5, 0.25, 3.5) };
  const context = { performance, rendererReady: true, usesWorldAvatar: true, isDungeonView: true, dungeonRevealLastFrameAt: null,
    roomCutawayCap: null,
    dungeonRevealTarget: true, dungeonVisibilityUniforms: uniforms, latestPosition: { pos: point(0, 64, 0) },
    dungeonOcclusionTargetScene: new Vector3(), focusedCharacterId: null, pendingAvatarState: { entity: { id: 7 } },
    observerOffset: new Vec3(0, 0, 0), dungeonFloorMask: null, advanceReveal, roomRevealRadius, roomCutoffWorldY: (y) => Math.floor(y) + 1.95,
    resolveObserverTargetPosition: () => ({ position: point(0, 64, 0) }),
    world: { camera, sceneOrigin: { toWorldX: x => x + 800, toWorldY: y => y + 64, toWorldZ: z => z - 900,
      toSceneX: x => x - 800, toSceneY: y => y - 64, toSceneZ: z => z + 900 }, entities: { entities: { 7: root } } },
  };
  const update = runInNewContext(`${client.slice(start, end)}\nupdateDungeonVisibilityFrame`, context);
  update();
  assert.deepEqual(uniforms.u_lanternCutawayTarget.value.toArray(), [2.5, 1.25, 3.5]);
  assert.ok(Math.abs(uniforms.u_lanternCutawayY.value - 1.95) < 1e-9);
  assert.deepEqual(uniforms.u_lanternCutawayCamera.value.toArray(), camera.position.toArray());
  assert.equal(context.dungeonUpperCutawayRegion.center.x, 802.5);
  assert.deepEqual(JSON.parse(JSON.stringify(context.dungeonUpperCutawayRegion.camera)), { x: 804, y: 74, z: -892 });
  root.getWorldPosition = out => out.set(2.75, 0.5, 3.75);
  update();
  assert.deepEqual(uniforms.u_lanternCutawayTarget.value.toArray(), [2.75, 1.5, 3.75]);
});

test('returning to an unchanged cave floor re-enables its cached mask after a clear view', () => {
  const client=readFileSync(new URL('../../src/modern-viewer/client.js',import.meta.url),'utf8');
  const start=client.indexOf('function applyDungeonCutaway('),end=client.indexOf('function restoreDungeonCutaway()',start);
  const uniforms=createCutawayUniforms();
  const mask={width:1,data:new Uint8Array([255,128])};
  const context={dungeonVisibilityUniforms:uniforms,dungeonFloorMask:{current:mask,update:()=>mask},
    dungeonCutawayMaterials:new Map([[0,{mode:'uniform'}]]),updateDungeonVisibilityFrame(){},setRoomFloorMask};
  const apply=runInNewContext(`${client.slice(start,end)}\napplyDungeonCutaway`,context);
  const args={targetWorld:{x:0,y:64,z:0},cameraWorld:{x:0,y:80,z:16},hardCutaway:true,coveredRoom:false};
  apply(args);
  assert.equal(uniforms.u_lanternCutawayEnabled.value,3,'uncovered entrance uses the local mode');
  assert.equal(uniforms.u_lanternRoomMaskEnabled.value,1);
  apply({...args,hardCutaway:false});
  assert.equal(uniforms.u_lanternRoomMaskEnabled.value,1,'third-person also uses the supported floor');
  apply(args);
  assert.equal(uniforms.u_lanternRoomMaskEnabled.value,1,'reused floor bytes are uploaded again after leaving the cave');
});

test('a foreground tree at a stepped exterior opens without cutting the floor or distant scenery', () => {
  const settings = { camera: new Vector3(0,72,8), target: new Vector3(0,65,0), footY:64.05,
    cutoffY:64.05, covered:false, roomRadius:6,
    floorMask:{contains:p=>Math.abs(p.x)<2&&Math.abs(p.z)<1,floorYAt:p=>Math.abs(p.z)<1?64:null} };
  assert.equal(cutawayMask(new Vector3(0,71,4),settings),1);
  assert.equal(cutawayMask(new Vector3(0,63,4),settings),0);
  assert.equal(cutawayMask(new Vector3(0,71,-4),settings),0);
  assert.equal(cutawayMask(new Vector3(8,71,4),settings),0);
  assert.equal(cutawayMask(new Vector3(0,71,4),{...settings,floorMask:{contains:()=>false}}),0);
});

test('cutaways never remove underground terrain or assume an unknown floor', () => {
  const { settings, front } = fixture(); settings.covered = true;
  assert.equal(cutawayMask(front, { ...settings, floorMask: null }), 0);
  for (let y = 40; y <= 64; y++) assert.equal(cutawayMask(point(0,y,0), settings), 0);
  const shader = { vertexShader:'void main() { vec3 relativePos = vec3(0.0); }',fragmentShader:'void main() {}' };
  patchCutawayMaterial(shader,createCutawayUniforms());
  assert.ok(shader.fragmentShader.includes('point.y <= u_lanternFootY'));
  assert.ok(!shader.fragmentShader.includes('vec2 aperture'));
});

test('swimming, ladder and partial-support bodies retain a corridor while the floor mask changes', () => {
  for(const yaw of [0, Math.PI/4, Math.PI]) for(const pitch of [.82, 1.08, Math.PI/2]){
    const {settings,front}=fixture(yaw,16,pitch);
    settings.bodyCorridor=true;
    for(const floorMask of [null,{contains:()=>false},settings.floorMask,null]){
      assert.equal(cutawayMask(front,{...settings,floorMask}),1,'the same obstructing face cannot reappear when swimming crosses an unsupported floor cell');
      const behind=settings.target.clone().addScaledVector(settings.forward,2);
      assert.equal(cutawayMask(behind,{...settings,floorMask}),0,'the corridor ends before the body');
      assert.equal(cutawayMask(front.clone().addScaledVector(settings.right,4),{...settings,floorMask:null}),0,'unrelated terrain stays opaque');
      assert.equal(cutawayMask(point(0,settings.footY,0),{...settings,floorMask}),0,'no floor is invented or removed');
      assert.equal(cutawayMask(point(0,86,0),{...settings,floorMask:null}),0,'an unsupported body does not authorize a whole roof cut');
    }
  }
});

test('a raised foreground floor does not disable the body corridor or cut the actual lower floor',()=>{
  const {settings,front}=fixture();settings.bodyCorridor=true;
  settings.floorMask={contains:()=>true,floorYAt:()=>front.y+1,isOpen:()=>true};
  assert.equal(cutawayMask(front,settings),1,'raised foreground support can itself obscure a lower body');
  assert.equal(cutawayMask(front.clone().setY(settings.footY),settings),0);
  assert.equal(cutawayMask(settings.target.clone().addScaledVector(settings.forward,3),settings),0);
});

test('godview foliage transparency uses exact leaf/vine atlas mask pre-fog and never touches grass blocks', async () => {
  const { buildFoliageTileMask, syncFoliageTileMask } = await import('../../src/modern-viewer/room-visibility.js');
  const uniforms = createCutawayUniforms();
  const atlasJson = {
    width: 64, height: 64, tileSize: 16, suSv: 0.25,
    textures: {
      oak_leaves: { u: 0.25, v: 0.5 },
      cherry_leaves: { u: 0.5, v: 0.25 },
      vine: { u: 0.75, v: 0.75 },
      grass_block_top: { u: 0.0, v: 0.0 },
      stone: { u: 0.25, v: 0.0 },
    },
  };
  const mask = buildFoliageTileMask(atlasJson);
  assert.equal(mask.gridW, 4);
  assert.equal(mask.gridH, 4);
  assert.equal(mask.matched, 3);
  const data = mask.texture.image.data;
  assert.equal(data[2 * 4 + 1], 255, 'oak_leaves marked');
  assert.equal(data[1 * 4 + 2], 255, 'cherry_leaves marked');
  assert.equal(data[3 * 4 + 3], 255, 'vine marked');
  assert.equal(data[0], 0, 'grass_block_top MUST NOT be marked');
  assert.equal(data[1], 0, 'stone MUST NOT be marked');
  assert.equal(syncFoliageTileMask(uniforms, atlasJson), true);
  assert.equal(uniforms.u_lanternFoliageMaskEnabled.value, 1);

  const shader = {
    vertexShader: 'void main() { vec3 relativePos = a_origin + position; }',
    fragmentShader: 'in vec2 v_uv;\nout vec4 FragColor;\nvoid main() {\n    FragColor = vec4(0.1, 0.7, 0.1, 1.0);\n    applyFog();\n    writeLogDepth();\n}',
  };
  assert.equal(patchCutawayMaterial(shader, uniforms), true);
  const foliageIdx = shader.fragmentShader.indexOf('lanternApplyGodviewFoliage(v_uv);');
  const fogIdx = shader.fragmentShader.indexOf('applyFog();');
  assert.ok(foliageIdx > 0 && fogIdx > foliageIdx, 'foliage mask check must execute before applyFog()');
  assert.ok(!shader.fragmentShader.includes('texture2D('), 'all texture2D calls must convert to GLSL3 texture()');
  assert.ok(shader.fragmentShader.includes('u_lanternCutawayEnabled > 3.5'), 'mode 4/5 must not trigger dungeon room cutaway');
  assert.equal(shader.uniforms.u_lanternGodviewBoxMin, uniforms.u_lanternGodviewBoxMin);
  assert.equal(shader.uniforms.u_lanternGodviewIsolate, uniforms.u_lanternGodviewIsolate);
  assert.equal(shader.uniforms.u_lanternFoliageMask, uniforms.u_lanternFoliageMask);
  assert.ok(shader.fragmentShader.includes('lanternApplyGodviewIsolation();'));
});

test('godview isolation discards foreground walls and tall outside structures while keeping target + tight yard apron', async () => {
  const { godViewIsolateAction } = await import('../../src/modern-viewer/room-visibility.js');
  // Camera at origin (0,0,0), looking along +X, -Y, +Z toward a road box at [10..20, -4..-1, 10..16]
  const boxMin = { x: 10, y: -4, z: 10 };
  const boxMax = { x: 20, y: -1, z: 16 };
  const cutout = { x: 1, y: 3.05, z: 2.05, w: 2.05 };
  const ghost = { x: 2, y: 3.05, z: 2.05, w: 2.05 };

  // Inside target structure: always kept
  assert.equal(godViewIsolateAction({ x: 15, y: -2.5, z: 13 }, boxMin, boxMax, cutout, 4), 'keep');
  // Direct foundation below target: kept
  assert.equal(godViewIsolateAction({ x: 15, y: -5.5, z: 13 }, boxMin, boxMax, cutout, 4), 'keep');
  // Foreground cobblestone wall strictly between camera (0,0,0) and target box: discarded in cutout, strong-ghost in ghost
  assert.equal(godViewIsolateAction({ x: 7.5, y: -1.25, z: 6.5 }, boxMin, boxMax, cutout, 4), 'discard');
  assert.equal(godViewIsolateAction({ x: 7.5, y: -1.25, z: 6.5 }, boxMin, boxMax, ghost, 4), 'ghost-strong');
  // Low ground apron 2 blocks beside the road (not blocking target ray): kept
  assert.equal(godViewIsolateAction({ x: 15, y: -3.5, z: 18 }, boxMin, boxMax, cutout, 4), 'keep');
  // Tall adjacent castle wall 2 blocks behind/beside road rising above apronCeiling: discarded in cutout, ghosted in ghost
  assert.equal(godViewIsolateAction({ x: 15, y: 2.0, z: 18 }, boxMin, boxMax, cutout, 4), 'discard');
  assert.equal(godViewIsolateAction({ x: 15, y: 2.0, z: 18 }, boxMin, boxMax, ghost, 4), 'ghost');
  // Far distant terrain > apronXZ: discarded in cutout
  assert.equal(godViewIsolateAction({ x: 28, y: -3.5, z: 13 }, boxMin, boxMax, cutout, 4), 'discard');
  // Ortho top-down (mode 5): overhang canopy above boxMax.y discarded
  assert.equal(godViewIsolateAction({ x: 15, y: 2.0, z: 13 }, boxMin, boxMax, cutout, 5), 'discard');
  // Mode off: everything kept
  assert.equal(godViewIsolateAction({ x: 7.5, y: -1.25, z: 6.5 }, boxMin, boxMax, { x: 0, y: 3, z: 2, w: 2 }, 4), 'keep');
});
