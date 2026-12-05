import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CARDINALS,
  SUBMAP_DEFAULT_HEIGHT,
  SUBMAP_DEFAULT_SPAN,
  SUBMAP_DEFAULT_WIDTH,
  SUBMAP_SCHEMA,
  captureSubmap,
  dominantCardinalFromYaw,
  facingVectorFromYaw,
  submapLayout,
  submapSpec,
} from '../src/modern-viewer/submap-capture.js';

function fakeCanvas(width = 896, height = 504) {
  const ops = [];
  const ctx = {
    canvas: { width, height },
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textBaseline: 'top',
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    rect() {},
    clip() {},
    fill() {},
    stroke() {},
    setLineDash() {},
    fillRect(x, y, w, h) { ops.push(['fillRect', x, y, w, h]); },
    strokeRect(x, y, w, h) { ops.push(['strokeRect', x, y, w, h]); },
    fillText(text, x, y) { ops.push(['fillText', String(text), x, y]); },
    drawImage(_src, dx, dy, dw, dh) { ops.push(['drawImage', dx, dy, dw, dh]); },
    measureText(text) { return { width: String(text).length * 8 }; },
  };
  return {
    width,
    height,
    ops,
    getContext(kind) { return kind === '2d' ? ctx : null; },
    toDataURL(mime) { return `data:${mime};base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8QAAAABJRU5ErkJggg==`; },
  };
}

test('submap layout splits 1008x504 into top header, BEV left panel, and 3x2 N/E/U/S/W/D tiles', () => {
  const layout = submapLayout(SUBMAP_DEFAULT_WIDTH, SUBMAP_DEFAULT_HEIGHT);
  assert.equal(layout.header.height, 34);
  assert.equal(layout.bev.x, 0);
  assert.equal(layout.bev.y, 34);
  assert.equal(layout.bev.height, 470);
  assert.ok(layout.bev.width >= 420 && layout.bev.width <= 445);
  assert.equal(layout.tiles.length, 6);
  assert.deepEqual(layout.tiles.map((t) => t.id), ['north', 'east', 'up', 'south', 'west', 'down']);
  for (const tile of layout.tiles) {
    assert.ok(tile.x >= layout.bev.width);
    assert.ok(tile.width >= 180 && tile.height >= 220);
  }
});

test('Mineflayer yaw maps cleanly to cardinal facing vectors', () => {
  assert.equal(dominantCardinalFromYaw(0), 'north');
  assert.equal(dominantCardinalFromYaw(-Math.PI / 2), 'east');
  assert.equal(dominantCardinalFromYaw(Math.PI), 'south');
  assert.equal(dominantCardinalFromYaw(Math.PI / 2), 'west');
  const north = facingVectorFromYaw(0);
  assert.ok(Math.abs(north.dx) < 1e-9 && Math.abs(north.dz + 1) < 1e-9);
});

test('submapSpec validates bounds and merges goal marker + HUD clearances', () => {
  const spec = submapSpec({
    span: 64,
    hud: {
      biome: 'beach',
      medium: '陆地',
      health: 18,
      food: 16,
      yaw: Math.PI,
      goal: { at: [-783, 550], label: '南探' },
      clearances: { north: '畅通 40m', south: '水面 6m' },
    },
  }, { x: -783, y: 64, z: 450 });
  assert.equal(spec.span, SUBMAP_DEFAULT_SPAN);
  assert.equal(spec.hud.biome, 'beach');
  assert.equal(spec.hud.goal.at[0], -783);
  assert.equal(spec.hud.goal.at[2], 550);
  assert.equal(spec.bevSpec.markers.length, 1);
  assert.equal(spec.bevSpec.markers[0].label, '南探');
  assert.throws(() => submapSpec({ span: 5 }, { x: 0, y: 64, z: 0 }), /span/);
});

test('captureSubmap renders BEV + 4 cardinal views, overlays HUD, and restores camera/state cleanly', () => {
  const originalCamera = { id: 'orig-cam' };
  const originState = { x: 1, y: 2, z: 3 };
  const canvases = [];
  const doc = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const c = fakeCanvas();
      canvases.push(c);
      return c;
    },
  };
  let renderCalls = 0;
  const world = {
    camera: originalCamera,
    cameraWorldPos: { x: 10, y: 70, z: 20 },
    worldSizeParams: { minY: -64, worldHeight: 384 },
    finishedChunks: { '0,0': true, '-16,0': true, '0,-16': true, '-16,-16': true },
    scene: { fog: { color: 'sky' } },
    reactiveDebugParams: { smartCull: true },
    sceneOrigin: {
      get x() { return originState.x; },
      get y() { return originState.y; },
      get z() { return originState.z; },
      update(x, y, z) { originState.x = x; originState.y = y; originState.z = z; },
      toSceneX(v) { return v - originState.x; },
      toSceneY(v) { return v - originState.y; },
      toSceneZ(v) { return v - originState.z; },
    },
    renderer: {
      domElement: { width: 896, height: 504 },
      render() {},
    },
    render() { renderCalls++; },
    onRender: [() => {}],
  };

  const out = captureSubmap(world, {
    span: 64,
    hud: {
      biome: 'plains',
      medium: '陆地',
      health: 20,
      food: 19,
      yaw: 0,
      goal: { at: [40, -60], label: '村庄' },
      clearances: { north: '畅通 48m', east: '阻挡 4m', up: '露天', down: '草方1m' },
    },
  }, { position: { x: 0, y: 64, z: 0 }, dimension: 'minecraft:overworld', document: doc });

  assert.ok(out.png.startsWith('data:image/png;base64,'));
  assert.equal(out.metadata.schema, SUBMAP_SCHEMA);
  assert.equal(out.metadata.width, 1008);
  assert.equal(out.metadata.height, 504);
  assert.equal(out.metadata.facingCardinal, 'north');
  assert.equal(out.metadata.cardinals.length, CARDINALS.length);
  // 1 BEV + 6 cubemap views (N/E/U/S/W/D) + 1 restore render = 8 renders
  assert.equal(renderCalls, 8);
  // Restored cleanly
  assert.equal(world.camera, originalCamera);
  assert.deepEqual(world.cameraWorldPos, { x: 10, y: 70, z: 20 });
  assert.deepEqual(originState, { x: 1, y: 2, z: 3 });
  assert.equal(world.reactiveDebugParams.smartCull, true);
  // Header + cardinal HUD labels drawn on main canvas
  const texts = canvases[0].ops.filter((op) => op[0] === 'fillText').map((op) => op[1]);
  assert.ok(texts.some((t) => t.includes('局部静态地图 Submap') && t.includes('plains')));
  assert.ok(texts.some((t) => t.includes('北(-Z)') && t.includes('▲面朝') && t.includes('畅通 48m')));
  assert.ok(texts.some((t) => t.includes('东(+X)') && t.includes('阻挡 4m')));
  assert.ok(texts.some((t) => t.includes('上(+Y)') && t.includes('露天')));
  assert.ok(texts.some((t) => t.includes('下(-Y)') && t.includes('草方1m')));
});
