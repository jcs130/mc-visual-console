import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GODVIEW_SCHEMA,
  captureGodView,
  godViewCameraPosition,
  godViewFitDistance,
  godViewPanels,
  godViewSpec,
} from '../../src/modern-viewer/godview-capture.js';
import { renderViewerPage } from '../../src/viewer-page.mjs';
import { describeBlueprintBlockBoxes } from '../../src/modern-viewer/blueprint-3d-preview.js';

function makeMockCanvas(width = 1152, height = 648) {
  const ops = [];
  const ctx = {
    canvas: { width, height },
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    rect() {},
    clip() {},
    fill() {},
    stroke() {},
    fillRect(...args) { ops.push(['fillRect', ...args]); },
    strokeRect(...args) { ops.push(['strokeRect', ...args]); },
    fillText(...args) { ops.push(['fillText', ...args]); },
    drawImage(...args) { ops.push(['drawImage', ...args]); },
    setLineDash() {},
    measureText(text) { return { width: String(text).length * 8 }; },
  };
  return {
    width,
    height,
    ops,
    getContext(kind) { return kind === '2d' ? ctx : null; },
    toDataURL(mime) { return `data:${mime};base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==`; },
  };
}

test('godViewSpec computes bounding center, size, and layout panels accurately', () => {
  const spec = godViewSpec({
    bounds: [-690, 63, 422, -676, 71, 436],
    label: '白菊石堡',
    layout: 'quad',
  }, { x: -683, y: 64, z: 429 }, 1152, 648);

  assert.deepEqual(spec.size, [15, 9, 15]);
  assert.deepEqual(spec.center, [-682.5, 67.5, 429.5]);
  assert.equal(spec.showBounds, true);
  assert.equal(spec.explicitBounds, true);

  const { panels } = godViewPanels(spec);
  assert.equal(panels.length, 4);
  assert.deepEqual(panels.map((p) => p.id), ['se', 'sw', 'nw', 'ne']);

  const isoTop = godViewPanels(godViewSpec({ bounds: [0, 64, 0, 10, 70, 10], layout: 'iso_top' }, { x: 5, y: 64, z: 5 }, 1152, 648));
  assert.equal(isoTop.panels[3].kind, 'ortho_top');

  const hero = godViewPanels(godViewSpec({ target: [0, 64, 0], layout: 'hero', azimuthDeg: 135 }, { x: 0, y: 64, z: 0 }, 1280, 720));
  assert.equal(hero.panels.length, 1);
  assert.equal(hero.panels[0].id, 'hero');
  assert.equal(hero.panels[0].azimuthDeg, 135);
});

test('godViewFitDistance and godViewCameraPosition place tight close-up elevated camera outside bounding box', () => {
  const dist = godViewFitDistance([15, 9, 15], 52, 16 / 9);
  assert.ok(dist >= 16 && dist <= 28, `unexpected close-up fit distance ${dist}`);
  const cabinDist = godViewFitDistance([7, 6, 7], 52, 16 / 9);
  assert.ok(cabinDist >= 10 && cabinDist <= 18, `unexpected cabin close-up distance ${cabinDist}`);
  const cam = godViewCameraPosition([0, 68, 0], dist, 45, 24);
  assert.ok(cam[0] > 0 && cam[2] > 0, 'SE camera should be in +X, +Z quadrant');
  assert.ok(cam[1] > 68 + 6, 'Camera should be elevated above target center');
});

test('captureGodView renders quad viewpoints, disables fog & roof cutaway, and restores all state', () => {
  const origin = {
    x: 10, y: 64, z: 20,
    update(x, y, z) { this.x = x; this.y = y; this.z = z; },
    toSceneX(x) { return x - this.x; },
    toSceneY(y) { return y - this.y; },
    toSceneZ(z) { return z - this.z; },
  };
  const originalCamera = { id: 'live-cam' };
  const originalFog = { name: 'atmo-fog' };
  const renderCalls = [];
  const domElement = { width: 1152, height: 648 };
  const playerObj = { visible: true };
  const world = {
    camera: originalCamera,
    cameraWorldPos: { x: 10, y: 65.6, z: 20 },
    sceneOrigin: origin,
    scene: { fog: originalFog },
    worldSizeParams: { minY: -64, worldHeight: 384 },
    reactiveDebugParams: { smartCull: true },
    finishedChunks: { '-704,416': true, '-688,416': true, '-704,432': true, '-688,432': true },
    entities: { entities: { '1': playerObj }, playerEntity: playerObj, render() {} },
    onRender: ['tick'],
    renderer: {
      domElement,
      render(scene, camera) {
        renderCalls.push({
          fog: scene.fog,
          camera,
          camPosLocal: [camera.position?.x ?? 0, camera.position?.y ?? 0, camera.position?.z ?? 0],
          originAtRender: [origin.x, origin.y, origin.z],
          cameraWorldPosAtRender: [world.cameraWorldPos.x, world.cameraWorldPos.y, world.cameraWorldPos.z],
          offscreen: camera.userData?.offscreenTerrain,
        });
      },
    },
    render() {
      // Simulate renderer re-enabling fog before draw boundary
      this.scene.fog = originalFog;
      this.renderer.render(this.scene, this.camera);
    },
  };
  const cutawayUniforms = {
    u_lanternCutawayEnabled: { value: 2 },
    u_lanternReveal: { value: 1 },
  };
  let createdCanvas = null;
  const document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      createdCanvas = makeMockCanvas();
      return createdCanvas;
    },
  };

  const result = captureGodView(
    world,
    { bounds: [-690, 63, 422, -676, 71, 436], label: '白菊石堡', layout: 'quad' },
    { position: { x: -683, y: 64, z: 429 }, dimension: 'minecraft:overworld', document, cutawayUniforms },
  );

  assert.equal(result.metadata.schema, GODVIEW_SCHEMA);
  assert.equal(result.metadata.layout, 'quad');
  assert.equal(result.metadata.panels.length, 4);
  assert.equal(result.metadata.target.label, '白菊石堡');
  assert.equal(result.metadata.source, 'client-loaded-world');
  assert.equal(result.metadata.layers, 'full-3d-exterior');
  assert.ok(result.png.startsWith('data:image/png;base64,'));

  // 4 quad draws + 1 final restore draw
  assert.equal(renderCalls.length, 5);
  for (let i = 0; i < 4; i++) {
    assert.notEqual(renderCalls[i].fog, originalFog, `panel ${i} must replace raw world fog with studio focus fog`);
    assert.ok(renderCalls[i].fog && renderCalls[i].fog.near > 20 && renderCalls[i].fog.far > renderCalls[i].fog.near,
      `panel ${i} focus fog should start past the building back edge`);
    // Floating origin MUST equal cameraWorldPos with local camera at (0,0,0) so chunks align 1:1 (never 2x double-shifted!)
    assert.deepEqual(renderCalls[i].camPosLocal, [0, 0, 0], `panel ${i} camera must sit at local origin (0,0,0)`);
    assert.deepEqual(renderCalls[i].originAtRender, renderCalls[i].cameraWorldPosAtRender,
      `panel ${i} sceneOrigin must match cameraWorldPos`);
    assert.equal(renderCalls[i].offscreen, true);
  }
  // Restored state
  assert.equal(world.camera, originalCamera);
  assert.equal(world.scene.fog, originalFog);
  assert.equal(origin.x, 10);
  assert.equal(origin.y, 64);
  assert.equal(origin.z, 20);
  assert.equal(world.reactiveDebugParams.smartCull, true);
  assert.equal(cutawayUniforms.u_lanternCutawayEnabled.value, 2);
  assert.equal(cutawayUniforms.u_lanternReveal.value, 1);
  assert.equal(playerObj.visible, true);
});

test('renderViewerPage supports godview mode and includes godview switch link', () => {
  const html = renderViewerPage('godview');
  assert.match(html, /data-view-mode="godview"/);
  assert.match(html, /href="\/godview\/"[^>]*data-view="godview"/);
});

test('godViewSpec and captureGodView support free drone cameraAt -> target with anti-X-ray escape', () => {
  const spec = godViewSpec({
    target: [-683, 67, 429],
    cameraAt: [-669, 75, 443],
    label: '东墙入口侦察',
  }, { x: -683, y: 64, z: 429 }, 960, 540);
  assert.equal(spec.layout, 'hero');
  assert.equal(spec.cameraMode, 'drone');
  assert.equal(spec.fov, 56);
  assert.deepEqual(spec.center, [-683, 67, 429]);
  assert.deepEqual(spec.cameraAt, [-669, 75, 443]);
  assert.ok(spec.distance > 18 && spec.distance < 25);
  assert.throws(() => godViewSpec({ target: [0, 64, 0], cameraAt: [0, 64.5, 0] }, { x: 0, y: 64, z: 0 }), /1\.5/);

  const origin = {
    x: 0, y: 0, z: 0,
    update(x, y, z) { this.x = x; this.y = y; this.z = z; },
    toSceneX(x) { return x - this.x; },
    toSceneY(y) { return y - this.y; },
    toSceneZ(z) { return z - this.z; },
  };
  const world = {
    camera: { id: 'live' },
    cameraWorldPos: { x: 0, y: 0, z: 0 },
    sceneOrigin: origin,
    scene: { fog: null },
    worldSizeParams: { minY: -64, worldHeight: 384 },
    reactiveDebugParams: { smartCull: true },
    finishedChunks: { '-704,416': true, '-688,416': true, '-704,432': true, '-688,432': true },
    cameraCollisionBlockCache: { isSolidBlock: (x, y, z) => x === -669 && y === 75 && z === 443 },
    entities: { entities: {}, render() {} },
    onRender: [],
    renderer: { domElement: { width: 960, height: 540 }, render() {} },
    render() { this.renderer.render(this.scene, this.camera); },
  };
  const res = captureGodView(
    world,
    { target: [-683, 67, 429], cameraAt: [-669, 75, 443], label: '东墙入口侦察' },
    { position: { x: -683, y: 64, z: 429 }, dimension: 'overworld', document: { createElement: () => makeMockCanvas(960, 540) } },
  );
  assert.equal(res.metadata.cameraMode, 'drone');
  assert.equal(res.metadata.cameraAdjusted, true);
  assert.equal(res.metadata.panels.length, 1);
  assert.notDeepEqual(res.metadata.panels[0].cameraAt, [-669, 75, 443]);
});

test('captureGodView compare layout renders 3D blueprint preview side-by-side at identical camera angles', async () => {
  const { describeBlueprintBlockBoxes } = await import('../../src/modern-viewer/blueprint-3d-preview.js');
  assert.equal(describeBlueprintBlockBoxes('minecraft:air').length, 0);
  assert.equal(describeBlueprintBlockBoxes('minecraft:cobblestone').length, 1);
  assert.equal(describeBlueprintBlockBoxes('minecraft:oak_stairs[facing=north,half=bottom]').length, 2);
  assert.equal(describeBlueprintBlockBoxes('minecraft:red_bed[facing=south,part=head]').length, 2);
  assert.equal(describeBlueprintBlockBoxes('minecraft:glass')[0].opacity < 1, true);
  assert.ok(describeBlueprintBlockBoxes('minecraft:lantern[hanging=true]')[0].emissive);

  const blueprintPreview = {
    name: 'castle-keep-v3',
    anchor: [-646, 76, 405],
    size: [8, 8, 8],
    palette: ['minecraft:cobblestone', 'minecraft:oak_planks', 'minecraft:red_bed[facing=south,part=foot]', 'minecraft:lantern[hanging=false]'],
    voxels: [
      0, 0, 0, 0,
      7, 0, 7, 0,
      3, 5, 3, 1,
      2, 1, 2, 2,
      4, 6, 4, 3,
    ],
  };

  const spec = godViewSpec({
    bounds: [-646, 76, 405, -639, 83, 412],
    label: 'castle-keep-v3',
    blueprintPreview,
  }, { x: -642, y: 77, z: 409 }, 1280, 720);
  assert.equal(spec.layout, 'compare');
  const { panels, dividerX } = godViewPanels(spec);
  assert.ok(dividerX > 600);
  assert.deepEqual(panels.map((p) => p.id), ['se_design', 'se_actual', 'nw_design', 'nw_actual']);
  assert.deepEqual(panels.map((p) => p.source), ['blueprint', 'world', 'blueprint', 'world']);

  // Fallback gracefully to quad if compare requested without blueprintPreview
  const fallbackSpec = godViewSpec({
    bounds: [-646, 76, 405, -639, 83, 412],
    layout: 'compare',
  }, { x: -642, y: 77, z: 409 }, 1280, 720);
  assert.equal(fallbackSpec.layout, 'quad');

  const origin = {
    x: 0, y: 0, z: 0,
    update(x, y, z) { this.x = x; this.y = y; this.z = z; },
    toSceneX(x) { return x - this.x; },
    toSceneY(y) { return y - this.y; },
    toSceneZ(z) { return z - this.z; },
  };
  const renderedScenes = [];
  const worldScene = { id: 'world-scene', fog: null };
  const world = {
    camera: { id: 'live' },
    cameraWorldPos: { x: -642, y: 78, z: 409 },
    sceneOrigin: origin,
    scene: worldScene,
    worldSizeParams: { minY: -64, worldHeight: 384 },
    reactiveDebugParams: { smartCull: true },
    finishedChunks: { '-656,400': true, '-640,400': true },
    // Force anti-canopy nudge on SE default camera to verify BOTH design & actual share identical nudged camPos!
    cameraCollisionBlockCache: { isSolidBlock: (x, y, z) => x > -638 && z > 413 && y < 86 },
    entities: { entities: {}, render() {} },
    onRender: [],
    renderer: {
      domElement: { width: 1280, height: 720 },
      autoClear: false,
      setScissorTest() {},
      clear() {},
      render(scene, camera) {
        renderedScenes.push({ isWorld: scene === worldScene, origin: [origin.x, origin.y, origin.z], fov: camera.fov });
      },
    },
    render() { this.renderer.render(this.scene, this.camera); },
  };

  const res = captureGodView(
    world,
    { bounds: [-646, 76, 405, -639, 83, 412], label: 'castle-keep-v3', blueprintPreview },
    { position: { x: -642, y: 77, z: 409 }, dimension: 'overworld', document: { createElement: () => makeMockCanvas(1280, 720) } },
  );
  assert.equal(res.metadata.layout, 'compare');
  assert.equal(res.metadata.hasBlueprintCompare, true);
  assert.equal(res.metadata.panels.length, 4);
  // SE design & SE actual must have 100% identical cameraAt and origin!
  assert.deepEqual(res.metadata.panels[0].cameraAt, res.metadata.panels[1].cameraAt);
  // NW design & NW actual must have 100% identical cameraAt and origin!
  assert.deepEqual(res.metadata.panels[2].cameraAt, res.metadata.panels[3].cameraAt);
  // First 4 draws: blueprint, world, blueprint, world; 5th draw is final live restore
  assert.deepEqual(renderedScenes.slice(0, 4).map((r) => r.isWorld), [false, true, false, true]);
  assert.deepEqual(renderedScenes[0].origin, renderedScenes[1].origin);
  assert.deepEqual(renderedScenes[2].origin, renderedScenes[3].origin);
  assert.equal(world.renderer.autoClear, false);
});

test('captureGodView activates foliageFade mode 4 with preserveGodviewCutaway and restores uniforms', async () => {
  const { createCutawayUniforms } = await import('../../src/modern-viewer/room-visibility.js');
  const uniforms = createCutawayUniforms();
  uniforms.u_lanternCutawayEnabled.value = 2;
  uniforms.u_lanternReveal.value = 0.5;

  const origin = {
    x: 0, y: 0, z: 0,
    update(x, y, z) { this.x = x; this.y = y; this.z = z; },
    toSceneX(x) { return x - this.x; },
    toSceneY(y) { return y - this.y; },
    toSceneZ(z) { return z - this.z; },
  };
  let ensured = 0;
  const draws = [];
  const capMesh = { visible: true, userData: { lanternCutawayCap: true } };
  const overlayMesh = { visible: true, userData: { lanternTransparencyOverlay: true } };
  const skyMesh = { visible: true };
  const voidMesh = { visible: true };
  const world = {
    camera: { id: 'live' },
    cameraWorldPos: { x: 0, y: 70, z: 0 },
    sceneOrigin: origin,
    scene: { fog: null, background: null, traverse(fn) { fn(capMesh); fn(overlayMesh); } },
    skyboxRenderer: { skyMesh, voidMesh },
    worldSizeParams: { minY: -64, worldHeight: 384 },
    reactiveDebugParams: { smartCull: true },
    resourcesManager: {
      currentResources: {
        blocksAtlasJson: { width: 64, height: 64, tileSize: 16, suSv: 0.25, textures: { oak_leaves: { u: 0.25, v: 0.25 } } },
      },
    },
    finishedChunks: { '0,0': true, '-16,0': true, '0,-16': true, '-16,-16': true },
    entities: { entities: {}, render() {} },
    onRender: [],
    renderer: {
      domElement: { width: 960, height: 540 },
      render(scene, camera) {
        draws.push({
          enabled: uniforms.u_lanternCutawayEnabled.value,
          reveal: uniforms.u_lanternReveal.value,
          maskEnabled: uniforms.u_lanternFoliageMaskEnabled.value,
          preserve: camera.userData?.preserveGodviewCutaway === true,
          capVisible: capMesh.visible,
          overlayVisible: overlayMesh.visible,
          voidVisible: voidMesh.visible,
          boxMin: uniforms.u_lanternGodviewBoxMin.value.toArray(),
          boxMax: uniforms.u_lanternGodviewBoxMax.value.toArray(),
        });
      },
    },
    render() { this.renderer.render(this.scene, this.camera); },
  };

  const res = captureGodView(
    world,
    { bounds: [-4, 64, -4, 3, 71, 3], label: 'forest-keep', layout: 'iso_top' },
    {
      position: { x: 0, y: 65, z: 0 },
      dimension: 'overworld',
      document: { createElement: () => makeMockCanvas(960, 540) },
      cutawayUniforms: uniforms,
      ensureCutawayMaterials: () => { ensured += 1; },
    },
  );

  assert.equal(ensured, 1);
  assert.equal(res.metadata.foliageFade, true);
  // 3 perspective panels use mode 4, 4th ortho_top panel uses mode 5, all with exact foliage mask & preserveGodviewCutaway
  for (let i = 0; i < 3; i++) {
    assert.equal(draws[i].enabled, 4);
    assert.equal(draws[i].reveal, 1);
    assert.equal(draws[i].maskEnabled, 1);
    assert.equal(draws[i].preserve, true);
    assert.equal(draws[i].capVisible, false);
    assert.equal(draws[i].overlayVisible, false);
    assert.equal(draws[i].voidVisible, false);
    assert.equal(draws[i].boxMax[0] - draws[i].boxMin[0], 8);
    assert.equal(draws[i].boxMax[1] - draws[i].boxMin[1], 8);
    assert.equal(draws[i].boxMax[2] - draws[i].boxMin[2], 8);
  }
  assert.equal(draws[3].enabled, 5);
  assert.equal(draws[3].maskEnabled, 1);
  assert.equal(draws[3].preserve, true);
  assert.equal(res.metadata.isolate, 'cutout');
  // Restored cleanly
  assert.equal(uniforms.u_lanternCutawayEnabled.value, 2);
  assert.equal(uniforms.u_lanternReveal.value, 0.5);
  assert.deepEqual(uniforms.u_lanternGodviewIsolate.value.toArray(), [0, 0, 0, 0]);
  assert.equal(capMesh.visible, true);
  assert.equal(overlayMesh.visible, true);
  assert.equal(voidMesh.visible, true);
});

test('godViewSpec defaults isolate to cutout for explicit bounds / blueprint compare, and supports ghost/off', () => {
  const bSpec = godViewSpec({ bounds: [0, 64, 0, 10, 72, 10] }, { x: 5, y: 64, z: 5 });
  assert.equal(bSpec.isolate, 'cutout');
  assert.equal(bSpec.isolateMargin, 3);

  const openSpec = godViewSpec({ target: [0, 64, 0] }, { x: 0, y: 64, z: 0 });
  assert.equal(openSpec.isolate, 'off');

  const ghostSpec = godViewSpec({ bounds: [0, 64, 0, 10, 72, 10], isolate: 'ghost', isolateMargin: 4 }, { x: 5, y: 64, z: 5 });
  assert.equal(ghostSpec.isolate, 'ghost');
  assert.equal(ghostSpec.isolateMargin, 4);

  assert.throws(() => godViewSpec({ bounds: [0, 64, 0, 10, 72, 10], isolate: 'invalid' }, { x: 0, y: 64, z: 0 }), /isolate/);
});

test('describeBlueprintBlockBoxes renders water, farmland, dirt_path, crops, and fence gates cleanly', () => {
  const water = describeBlueprintBlockBoxes('water');
  assert.equal(water.length, 1);
  assert.equal(water[0].color, 0x2f82e8);
  assert.ok(water[0].opacity < 0.9);
  assert.ok(water[0].sy < 0.95);

  const farmland = describeBlueprintBlockBoxes('farmland[moisture=7]');
  assert.equal(farmland.length, 1);
  assert.equal(farmland[0].color, 0x5c3c24);
  assert.ok(farmland[0].sy < 0.98);

  const path = describeBlueprintBlockBoxes('dirt_path');
  assert.equal(path.length, 1);
  assert.equal(path[0].color, 0xb89c60);
  assert.ok(path[0].sy < 0.98);

  const wheat = describeBlueprintBlockBoxes('wheat[age=7]');
  assert.equal(wheat.length, 2);
  assert.equal(wheat[0].color, 0x9ac63e);
  assert.ok(wheat[0].sy < 0.6);

  const gate = describeBlueprintBlockBoxes('oak_fence_gate[facing=north]');
  assert.equal(gate.length, 1);
  assert.ok(gate[0].sx > 0.9 && gate[0].sz < 0.3);
});

test('captureGodView rehearse layout renders 4-phase storyboard & live 3D scrubber steps cleanly', async () => {
  const { createLiveRehearsalGroup } = await import('../../src/modern-viewer/blueprint-3d-preview.js');
  const rehearsal = {
    schema: 'mc-rehearsal/v1',
    key: 'tall-tower',
    name: '哨塔预演',
    anchor: [0, 64, 0],
    size: [4, 8, 4],
    ok: true,
    palette: ['minecraft:stone_bricks', 'minecraft:dirt'],
    clearVoxels: [1, 1, 1],
    foundationVoxels: [0, -1, 0, 1],
    blueprintVoxels: [0, 0, 0, 0, 3, 0, 3, 0, 0, 7, 0, 0],
    scaffoldVoxels: [-1, 0, 4, -1, 1, 3],
    issueVoxels: [],
    pathPoints: [-1, 0, 4, -1, 1, 4, -1, 2, 3],
    midBuildIndex: 4,
    timeline: [
      { op: 'C', lx: 1, ly: 1, lz: 1, pal: -1, ax: -1, ay: 0, az: 4 },
      { op: 'F', lx: 0, ly: -1, lz: 0, pal: 1, ax: -1, ay: 0, az: 4 },
      { op: 'B', lx: 0, ly: 0, lz: 0, pal: 0, ax: -1, ay: 0, az: 4 },
      { op: 'S', lx: -1, ly: 0, lz: 4, pal: -1, ax: -1, ay: 0, az: 3 },
      { op: 'B', lx: 0, ly: 7, lz: 0, pal: 0, ax: -1, ay: 1, az: 4 },
      { op: 'D', lx: -1, ly: 0, lz: 4, pal: -1, ax: -1, ay: 0, az: 3 },
    ],
    metrics: {
      clearCount: 1, voidMoundCount: 1, oldScaffoldCount: 0, foundationCount: 1,
      alreadyMatchedCount: 0, buildTargetCount: 2, builtCount: 2,
      peakScaffolds: 1, totalScaffoldsPlaced: 1, tornDownScaffolds: 1, leftoverScaffolds: 0,
      unreachableCount: 0, selfEncloseAvoided: 0, simMs: 12.4,
    },
    summary: '✓ 预演通过',
  };

  const live = createLiveRehearsalGroup(rehearsal);
  assert.equal(live.totalSteps, 6);
  assert.equal(live.getPhaseLabel(0), '① 顶部清场');
  assert.equal(live.getPhaseLabel(1), '② 地基托底');
  assert.equal(live.getPhaseLabel(3), '③ 架设外挂脚手架');
  assert.equal(live.getPhaseLabel(5), '④ 顶向拆架退场');
  assert.equal(live.getPhaseLabel(6), '✓ 拆架完工');
  live.setStep(4);
  live.setStep(6);
  live.dispose();

  const spec = godViewSpec({ rehearsal }, { x: -2, y: 64, z: 5 }, 1280, 720);
  assert.equal(spec.layout, 'rehearse');
  assert.deepEqual(spec.bounds, [0, 64, 0, 3, 71, 3]);
  const { panels } = godViewPanels(spec);
  assert.deepEqual(panels.map((p) => p.rehearsalPhase), ['clear', 'foundation', 'mid_build', 'finished']);

  const origin = {
    x: 0, y: 0, z: 0,
    update(x, y, z) { this.x = x; this.y = y; this.z = z; },
    toSceneX(x) { return x - this.x; },
    toSceneY(y) { return y - this.y; },
    toSceneZ(z) { return z - this.z; },
  };
  let renderedCount = 0;
  const world = {
    camera: { id: 'live' },
    cameraWorldPos: { x: 0, y: 65, z: 0 },
    sceneOrigin: origin,
    scene: { fog: null },
    worldSizeParams: { minY: -64, worldHeight: 384 },
    reactiveDebugParams: { smartCull: true },
    finishedChunks: {}, // rehearse works even without meshed terrain chunks!
    entities: { entities: {}, render() {} },
    onRender: [],
    renderer: {
      domElement: { width: 1280, height: 720 },
      autoClear: false,
      setScissorTest() {},
      clear() {},
      render() { renderedCount += 1; },
    },
    render() { this.renderer.render(this.scene, this.camera); },
  };

  const res = captureGodView(
    world,
    { layout: 'rehearse', rehearsal },
    { position: { x: -2, y: 64, z: 5 }, dimension: 'overworld', document: { createElement: () => makeMockCanvas(1280, 720) } },
  );
  assert.equal(res.metadata.layout, 'rehearse');
  assert.equal(res.metadata.hasRehearsalStoryboard, true);
  assert.equal(res.metadata.rehearsalOk, true);
  assert.equal(res.metadata.panels.length, 4);
  assert.equal(renderedCount, 5); // 4 storyboard panels + 1 final restore render
});
