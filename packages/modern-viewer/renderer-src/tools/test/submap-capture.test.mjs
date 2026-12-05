import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CARDINALS,
  SUBMAP_DEFAULT_HEIGHT,
  SUBMAP_DEFAULT_SPAN,
  SUBMAP_DEFAULT_WIDTH,
  SUBMAP_SCHEMA,
  captureSubmap,
  drawSeenSurface,
  dominantCardinalFromYaw,
  facingVectorFromYaw,
  submapLayout,
  submapSpec,
} from '../../src/modern-viewer/submap-capture.js';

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

test('captureSubmap renders BEV + 6 cardinal views, overlays HUD, and restores camera/state cleanly', () => {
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
  const self = { visible: true };
  const friend = { visible: true };
  const hidden = { visible: false };
  const seen = [];
  const world = {
    entities: { entities: { 5: self, 6: friend, 7: hidden } },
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
    render() {
      renderCalls++;
      seen.push([self.visible, friend.visible, hidden.visible]);
      if (this.camera.isPerspectiveCamera) {
        assert.ok(this.camera.fov >= 90);
        assert.ok(Math.tan(this.camera.fov * Math.PI / 360) * this.camera.aspect >= 1 - 1e-10);
      }
    },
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
  }, { position: { x: 0, y: 64, z: 0 }, dimension: 'minecraft:overworld', document: doc, selfId: 5, grid: airGrid });

  assert.ok(out.png.startsWith('data:image/png;base64,'));
  assert.equal(out.metadata.schema, SUBMAP_SCHEMA);
  assert.equal(out.metadata.width, 1008);
  assert.equal(out.metadata.height, 504);
  assert.equal(out.metadata.facingCardinal, 'north');
  assert.equal(out.metadata.cardinals.length, CARDINALS.length);
  // 1 BEV + 6 cubemap views (N/E/U/S/W/D) + 1 restore render = 8 renders
  assert.equal(renderCalls, 8);
  assert.deepEqual(out.metadata.eye, [0,65.62,0]);
  assert.equal(out.metadata.layers, 'seen-top-surfaces-and-eye-views');
  assert.deepEqual(seen[0], [false,false,false]);
  for (const tile of seen.slice(1,7)) assert.deepEqual(tile,[false,true,false]);
  assert.deepEqual(seen[7], [true,true,false]);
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


const airGrid = { block: () => ({ name: 'air' }), top: () => null };
const solid = { name: 'stone', shapes: [[0,0,0,1,1,1]] };
const position = { x: .5, y: 64, z: .5 };

test('overhead crop excludes walls, hidden floors and roofs above the eye', () => {
  const spec = submapSpec({}, position).bevSpec;
  const ctx = fakeCanvas().getContext('2d');
  const eye = { ...position, y: 65.62 };
  const grid = {
    block: (x,y) => x === 1 && y === 65 ? solid : airGrid.block(),
    top: (x,z) => z === 0 ? [64,66,64][x] : null,
  };
  assert.equal(drawSeenSurface(ctx, {}, spec, grid, eye), 1);
  assert.equal(drawSeenSurface(ctx, {}, spec, { ...grid, block: airGrid.block }, eye), 2);
  assert.equal(drawSeenSurface(ctx, {}, spec, { ...grid, block: () => null }, eye), 0);
});

test('missing and buried eyes reject before rendering and the eye cannot be raised over a wall', () => {
  const world = { renderer: {}, sceneOrigin: {}, cameraWorldPos: {}, render() { assert.fail(); } };
  for (const block of [() => solid, () => null]) {
    assert.throws(() => captureSubmap(world, {}, { position, grid: { block } }), /eye blocked or unloaded/);
  }
  assert.throws(() => submapSpec({eyeHeight: 6}, position), /eyeHeight/);
});

test('a failed perspective draw restores the camera, entity visibility and render hooks', () => {
  const self = {visible:true};
  const camera = {};
  const onRender = [() => {}];
  const render = () => {};
  const world = {
    camera, onRender, cameraWorldPos:{...position}, finishedChunks:{'0,0':true},
    worldSizeParams:{minY:-64,worldHeight:384},
    entities:{playerEntity:self,render}, renderer:{render,domElement:{}},
    sceneOrigin:{x:0,y:0,z:0,update(){},toSceneX:x=>x,toSceneY:y=>y,toSceneZ:z=>z},
    render(){if(this.camera.isPerspectiveCamera)throw Error('draw failed');},
  };
  assert.throws(() => captureSubmap(world, {}, {position,grid:airGrid,document:{createElement:()=>fakeCanvas()}}), /draw failed/);
  assert.equal(self.visible,true);
  assert.equal(world.camera,camera);
  assert.deepEqual(world.cameraWorldPos,position);
  assert.equal(world.onRender,onRender);
  assert.equal(world.entities.render,render);
  assert.equal(world.renderer.render,render);
});
