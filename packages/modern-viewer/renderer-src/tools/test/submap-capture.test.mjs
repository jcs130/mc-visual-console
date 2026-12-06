import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CARDINALS,
  SUBMAP_DEFAULT_FOV,
  SUBMAP_DEFAULT_HEIGHT,
  SUBMAP_DEFAULT_SPAN,
  SUBMAP_DEFAULT_WIDTH,
  SUBMAP_SCHEMA,
  captureSubmap,
  drawSeenSurface,
  drawVisibleFrontiers,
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

test('BEV renders waterline swimming surfaces, under-canopy floors, and visible obstacle frontiers without x-raying behind walls', () => {
  const water = { name: 'water', shapes: [], boundingBox: 'empty' };
  const sand = { name: 'sand', shapes: [[0,0,0,1,1,1]], boundingBox: 'block' };
  const leaves = { name: 'oak_leaves', shapes: [[0,0,0,1,1,1]], boundingBox: 'block' };
  const grass = { name: 'grass_block', shapes: [[0,0,0,1,1,1]], boundingBox: 'block' };

  // 1) Swimmer bobbing at waterline (eye.y = 62.2 inside water, air above at y=63) still sees surrounding ocean surface
  const swimPos = { x: 0.5, y: 61.8, z: 0.5 };
  const swimEye = { x: 0.5, y: 62.2, z: 0.5 };
  const swimSpec = submapSpec({ span: 32 }, swimPos).bevSpec;
  const oceanGrid = {
    block: (_x, y) => (y === 62 ? water : y < 62 ? sand : airGrid.block()),
    top: () => 62.875,
  };
  const swimSeen = drawSeenSurface(fakeCanvas().getContext('2d'), {}, swimSpec, oceanGrid, swimEye);
  assert.ok(swimSeen > 50, `expected waterline swimmer to see water surface, got ${swimSeen}`);

  // 2) Under a forest canopy (top = 70 > eye.y), eye-visible floor cells render honestly while walled-off room stays hidden
  const forestPos = { x: 0.5, y: 64, z: 0.5 };
  const forestEye = { x: 0.5, y: 65.62, z: 0.5 };
  const forestSpec = submapSpec({ span: 32 }, forestPos).bevSpec;
  const forestGrid = {
    block: (x, y) => {
      if (y === 69) return leaves;
      if (x === 3 && y >= 64 && y <= 68) return solid; // stone wall at x=3
      if (y === 63) return grass;
      return airGrid.block();
    },
    top: () => 70, // canopy above everything
  };
  const details = { preserveBackground: false, seenSet: new Set(), underCoverCount: 0 };
  const topCount = drawSeenSurface(fakeCanvas().getContext('2d'), {}, forestSpec, forestGrid, forestEye, details);
  assert.equal(topCount, 0);
  assert.ok(details.underCoverCount > 0, 'under-canopy visible floor should be drawn');
  assert.ok(details.seenSet.has('1,0'), 'visible floor in front of wall is drawn');
  assert.ok(!details.seenSet.has('5,0'), 'hidden floor behind stone wall stays dark');

  // 3) Visible vertical frontier (wall at x=3) renders its front face while cells behind it (x=4) stay hidden
  const frontierCount = drawVisibleFrontiers(fakeCanvas().getContext('2d'), forestSpec, forestGrid, forestEye, details.seenSet);
  assert.ok(frontierCount > 0, 'visible wall/shoreline frontier should render');
  const wallOnlyGrid = {
    block: (x, y, z) => (z === 0 && (x === 3 || x === 4) && y >= 64 && y <= 66 ? solid : airGrid.block()),
    top: (x, z) => (z === 0 && (x === 3 || x === 4) ? 67 : null),
  };
  assert.equal(drawVisibleFrontiers(fakeCanvas().getContext('2d'), forestSpec, wallOnlyGrid, forestEye, new Set()), 1);
});

test('wider default FOV and rich structured overlays (timeLight, gear, trail, entities, sectors, memory) render cleanly', () => {
  const spec = submapSpec({
    hud: {
      biome: 'stony_shore',
      medium: '陆地',
      health: 19,
      food: 18,
      yaw: -Math.PI / 4,
      timeLight: '白天·晴',
      gear: '船×1 铁镐 食12 空18格',
      trail: [[-6, 4], [-3, 2], [-1, 1]],
      entities: [
        { at: [6, 64, -4], kind: 'boat', label: '船', dist: 7 },
        { at: [-8, 64, -6], kind: 'hostile', label: '僵尸', dist: 10 },
      ],
      clearances: { north: '开阔48m+', east: '岸6m', up: '露天', down: '石1m' },
      sectors: { north: '平地 | ▲船7m', east: '上坡+3m' },
    },
  }, { x: 0.5, y: 64, z: 0.5 });

  assert.equal(spec.fov, SUBMAP_DEFAULT_FOV);
  assert.ok(spec.fov >= 105);
  assert.equal(spec.hud.timeLight, '白天·晴');
  assert.equal(spec.hud.gear, '船×1 铁镐 食12 空18格');
  assert.equal(spec.hud.trail.length, 3);
  assert.equal(spec.hud.entities.length, 2);
  assert.equal(spec.hud.sectors.north, '平地 | ▲船7m');

  const canvases = [];
  const doc = { createElement() { const c = fakeCanvas(1152, 576); canvases.push(c); return c; } };
  const world = {
    entities: { entities: {} },
    camera: {},
    cameraWorldPos: { x: 0, y: 64, z: 0 },
    worldSizeParams: { minY: -64, worldHeight: 384 },
    finishedChunks: { '0,0': true, '-16,0': true, '0,-16': true, '-16,-16': true },
    scene: { fog: null },
    reactiveDebugParams: { smartCull: true },
    sceneOrigin: { x: 0, y: 0, z: 0, update() {}, toSceneX: (v) => v, toSceneY: (v) => v, toSceneZ: (v) => v },
    renderer: { domElement: { width: 1152, height: 576 }, render() {} },
    render() {},
    onRender: [],
  };
  const memory = { dimension: null, cells: new Map() };
  const out = captureSubmap(world, {
    width: 1152,
    height: 576,
    hud: spec.hud,
  }, { position: { x: 0.5, y: 64, z: 0.5 }, dimension: 'minecraft:overworld', worldKey:'custom:test', worldRevision:2, grid: airGrid, memory, document: doc });

  assert.equal(out.metadata.worldKey,'custom:test');
  assert.equal(out.metadata.worldRevision,2);
  assert.equal(out.metadata.observedEntityMarkers,2);
  assert.equal(out.metadata.width, 1152);
  assert.equal(out.metadata.height, 576);
  assert.ok(out.metadata.effectiveHorizontalFov >= 104);
  const mainTexts = canvases[0].ops.filter((op) => op[0] === 'fillText').map((op) => op[1]);
  const bevTexts = canvases[1].ops.filter((op) => op[0] === 'fillText').map((op) => op[1]);
  assert.ok(mainTexts.some((t) => t.includes('白天·晴') && t.includes('船×1 铁镐')));
  assert.ok(mainTexts.some((t) => t.includes('平地 | ▲船7m')));
  assert.ok(bevTexts.some((t) => t.includes('▲船7m')));
  assert.ok(bevTexts.some((t) => t.includes('◆僵尸10m')));
  assert.ok(bevTexts.some((t) => t.includes('圈8/16/32m')));

  const pos={x:.5,y:64,z:.5};
  const context={position:pos,dimension:'minecraft:overworld',memory,document:doc};
  const floor={top:()=>64,block:(_x,y)=>y<64?solid:airGrid.block()};
  const scoped={...context,worldKey:'custom:test',worldRevision:3,grid:floor};
  const sample={...spec.hud,worldKey:scoped.worldKey,worldRevision:3};
  assert.throws(()=>captureSubmap(world,{hud:{...sample,worldRevision:2}},scoped),/world changed/);
  const stale=captureSubmap(world,{span:16,hud:{...sample,sampledAtPosition:[3,64,.5]}},scoped).metadata;
  assert.equal(stale.hudRejected,'position');
  assert.equal(stale.facingCardinal,null);
  assert.equal(stale.observedEntityMarkers,0);
  const near=captureSubmap(world,{span:16,hud:{...sample,sampledAtPosition:[2.5,64,.5]}},scoped).metadata;
  assert.equal(near.hudRejected,undefined);
  assert.equal(near.observedEntityMarkers,2);
  const take=grid=>captureSubmap(world,{span:16,hud:spec.hud},{...context,grid}).metadata;
  assert.ok(take(floor).seenTopCells>0);
  assert.equal(take(floor).memoryCells,0,'current cells never count as history');
  const walled=take({...floor,block:(x,y,z)=>Math.abs(x)===2?solid:floor.block(x,y,z)});
  assert.equal(walled.observedEntityMarkers,0,'new walls obscure the host sample');
  assert.ok(walled.memoryCells>0,'obscured terrain is marked historical');
});

test('history requires a connection-local world key and revision, including same-type dimensions',async()=>{
  const {createSubmapSession}=await import('../../src/modern-viewer/submap-capture.js');
  const session=createSubmapSession(),a={dimension:'overworld',worldKey:'custom:first',worldRevision:0};
  session.bind(a);session.context().memory.cells.set('1,1',{});
  assert.equal(session.bind({...a,name:'beach'}),false);
  assert.equal(session.context().memory.cells.size,1);
  assert.equal(session.bind({...a,worldKey:'custom:second'}),true);
  assert.equal(session.context().memory.cells.size,0);
  session.context().memory.cells.set('1,1',{});
  assert.equal(session.bind({...a,worldKey:'custom:second',worldRevision:1}),true);
  assert.equal(session.context().memory.cells.size,0);
  session.bind({dimension:'overworld',worldKey:null,worldRevision:0});
  assert.deepEqual(session.context(),{});
  session.bind(a);session.reset();assert.deepEqual(session.context(),{});
});

test('portrait and wide captures report actual six-face angles without cardinal gaps',async()=>{
  const {submapTileFov}=await import('../../src/modern-viewer/submap-capture.js');
  for(const [w,h] of [[640,720],[1280,360],[1008,504]])for(const requested of [55,108,130]){
    for(const tile of submapLayout(w,h).tiles){
      const {horizontalFov,verticalFov}=submapTileFov(tile,requested);
      assert.ok(horizontalFov>=89.999 && horizontalFov<180);
      assert.ok(verticalFov>=90 && verticalFov>=requested && verticalFov<180);
      assert.ok(Math.abs(Math.tan(horizontalFov*Math.PI/360)/Math.tan(verticalFov*Math.PI/360)-tile.width/tile.height)<1e-8);
    }
  }
});

test('waterline never lifts the observer over a low wall and unmeshed cells stay unknown',()=>{
  const eye={x:.5,y:62.1,z:.5},spec=submapSpec({span:16},eye).bevSpec;
  const water={name:'water'},wall={name:'stone_slab',shapes:[[0,0,0,1,.5,1]]};
  const grid={top:()=>62.875,block:(x,y)=>y===62?(x===1?wall:water):airGrid.block()};
  const details={seenSet:new Set(),missing:new Set(['-16,0'])};
  drawSeenSurface(fakeCanvas().getContext('2d'),{},spec,grid,eye,details);
  assert.ok(details.seenSet.has('0,0'));
  assert.ok(!details.seenSet.has('5,0'));
  assert.ok(!details.seenSet.has('-1,0'));
});
