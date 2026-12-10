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
    bounds: [14, 63, 6, 28, 71, 20],
    label: '方石测试厅',
    layout: 'quad',
  }, { x: 21, y: 64, z: 13 }, 1152, 648);

  assert.deepEqual(spec.size, [15, 9, 15]);
  assert.deepEqual(spec.center, [21.5, 67.5, 13.5]);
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
    finishedChunks: { '0,0': true, '16,0': true, '0,16': true, '16,16': true },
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
    { bounds: [14, 63, 6, 28, 71, 20], label: '方石测试厅', layout: 'quad' },
    { position: { x: 21, y: 64, z: 13 }, dimension: 'minecraft:overworld', document, cutawayUniforms },
  );

  assert.equal(result.metadata.schema, GODVIEW_SCHEMA);
  assert.equal(result.metadata.layout, 'quad');
  assert.equal(result.metadata.panels.length, 4);
  assert.equal(result.metadata.target.label, '方石测试厅');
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
    target: [21, 67, 13],
    cameraAt: [35, 75, 27],
    label: '合成入口视角',
  }, { x: 21, y: 64, z: 13 }, 960, 540);
  assert.equal(spec.layout, 'hero');
  assert.equal(spec.cameraMode, 'drone');
  assert.equal(spec.fov, 56);
  assert.deepEqual(spec.center, [21, 67, 13]);
  assert.deepEqual(spec.cameraAt, [35, 75, 27]);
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
    finishedChunks: { '0,0': true, '16,0': true, '0,16': true, '16,16': true },
    cameraCollisionBlockCache: { isSolidBlock: (x, y, z) => x === 35 && y === 75 && z === 27 },
    entities: { entities: {}, render() {} },
    onRender: [],
    renderer: { domElement: { width: 960, height: 540 }, render() {} },
    render() { this.renderer.render(this.scene, this.camera); },
  };
  const res = captureGodView(
    world,
    { target: [21, 67, 13], cameraAt: [35, 75, 27], label: '合成入口视角' },
    { position: { x: 21, y: 64, z: 13 }, dimension: 'overworld', document: { createElement: () => makeMockCanvas(960, 540) } },
  );
  assert.equal(res.metadata.cameraMode, 'drone');
  assert.equal(res.metadata.cameraAdjusted, true);
  assert.equal(res.metadata.panels.length, 1);
  assert.notDeepEqual(res.metadata.panels[0].cameraAt, [35, 75, 27]);
});
