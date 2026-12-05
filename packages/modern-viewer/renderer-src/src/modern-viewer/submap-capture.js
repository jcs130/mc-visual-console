import { PerspectiveCamera } from 'three';
import { clearSight } from './perception-view.js';
import {
  annotateOverview,
  overviewCamera,
  overviewCoverage,
  overviewMarker,
  overviewProject,
  overviewSpec,
} from './overview-capture.js';

export const SUBMAP_SCHEMA = 'mc-submap/v1';
export const SUBMAP_DEFAULT_WIDTH = 1008;
export const SUBMAP_DEFAULT_HEIGHT = 504;
export const SUBMAP_DEFAULT_SPAN = 64;

export const CARDINALS = Object.freeze([
  { id: 'north', label: '北(-Z)', dx: 0, dy: 0, dz: -1, up: [0, 1, 0], color: '#60efff' },
  { id: 'east', label: '东(+X)', dx: 1, dy: 0, dz: 0, up: [0, 1, 0], color: '#ffd166' },
  { id: 'up', label: '上(+Y)', dx: 0, dy: 1, dz: 0, up: [0, 0, 1], color: '#7cf29c', vertical: true },
  { id: 'south', label: '南(+Z)', dx: 0, dy: 0, dz: 1, up: [0, 1, 0], color: '#ff9f68' },
  { id: 'west', label: '西(-X)', dx: -1, dy: 0, dz: 0, up: [0, 1, 0], color: '#c4a7ff' },
  { id: 'down', label: '下(-Y)', dx: 0, dy: -1, dz: 0, up: [0, 0, -1], color: '#f497da', vertical: true },
]);

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const cleanText = (v, max = 64) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');

/** Convert Mineflayer yaw (atan2(-dx, -dz)) into horizontal world unit vector [dx, dz]. */
export function facingVectorFromYaw(yaw) {
  if (!finite(yaw)) return null;
  return { dx: -Math.sin(yaw), dz: -Math.cos(yaw) };
}

/** Return the closest horizontal cardinal id ('north'|'east'|'south'|'west') for a Mineflayer yaw. */
export function dominantCardinalFromYaw(yaw) {
  const vec = facingVectorFromYaw(yaw);
  if (!vec) return null;
  let best = CARDINALS[0];
  let bestDot = -Infinity;
  for (const c of CARDINALS) {
    if (c.vertical) continue;
    const dot = vec.dx * c.dx + vec.dz * c.dz;
    if (dot > bestDot) {
      bestDot = dot;
      best = c;
    }
  }
  return best.id;
}

export function submapLayout(width = SUBMAP_DEFAULT_WIDTH, height = SUBMAP_DEFAULT_HEIGHT) {
  const headerH = 34;
  const gap = 4;
  const bodyY = headerH;
  const bodyH = height - headerH;
  const bevW = Math.min(bodyH, Math.floor(width * 0.43));
  const bev = { x: 0, y: bodyY, width: bevW, height: bodyH };
  const rightX = bevW + gap;
  const rightW = width - rightX;
  const colW = Math.floor((rightW - 2 * gap) / 3);
  const lastColW = rightW - 2 * colW - 2 * gap;
  const tileH = Math.floor((bodyH - gap) / 2);
  const bottomH = bodyH - tileH - gap;
  const cols = [
    { x: rightX, width: colW },
    { x: rightX + colW + gap, width: colW },
    { x: rightX + 2 * (colW + gap), width: lastColW },
  ];
  const tiles = [
    { ...CARDINALS[0], x: cols[0].x, y: bodyY, width: cols[0].width, height: tileH },
    { ...CARDINALS[1], x: cols[1].x, y: bodyY, width: cols[1].width, height: tileH },
    { ...CARDINALS[2], x: cols[2].x, y: bodyY, width: cols[2].width, height: tileH },
    { ...CARDINALS[3], x: cols[0].x, y: bodyY + tileH + gap, width: cols[0].width, height: bottomH },
    { ...CARDINALS[4], x: cols[1].x, y: bodyY + tileH + gap, width: cols[1].width, height: bottomH },
    { ...CARDINALS[5], x: cols[2].x, y: bodyY + tileH + gap, width: cols[2].width, height: bottomH },
  ];
  return { width, height, header: { x: 0, y: 0, width, height: headerH }, bev, tiles };
}

export function submapSpec(input = {}, position, width = SUBMAP_DEFAULT_WIDTH, height = SUBMAP_DEFAULT_HEIGHT) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('submap options must be an object');
  const w = Number.isInteger(input.width) ? input.width : width;
  const h = Number.isInteger(input.height) ? input.height : height;
  if (!Number.isInteger(w) || w < 640 || w > 1280 || !Number.isInteger(h) || h < 360 || h > 720) {
    throw new Error('submap image size must be 640..1280 x 360..720');
  }
  const span = input.span === undefined ? SUBMAP_DEFAULT_SPAN : input.span;
  if (!finite(span) || span < 16 || span > 256) throw new Error('submap span must be 16..256 blocks');
  const fov = input.fov === undefined ? 90 : input.fov;
  if (!finite(fov) || fov < 55 || fov > 115) throw new Error('submap fov must be 55..115 degrees');
  const eyeHeight = input.eyeHeight === undefined ? 1.62 : input.eyeHeight;
  if (!finite(eyeHeight) || eyeHeight < 0.2 || eyeHeight > 1.62) throw new Error('submap eyeHeight must be 0.2..1.62');
  const pitchDeg = input.pitchDeg === undefined ? 0 : input.pitchDeg;
  if (!finite(pitchDeg) || pitchDeg < -45 || pitchDeg > 30) throw new Error('submap pitchDeg must be -45..30');

  const layout = submapLayout(w, h);
  const rawMarkers = Array.isArray(input.markers) ? input.markers.slice(0, 24) : [];
  const hud = input.hud && typeof input.hud === 'object' && !Array.isArray(input.hud) ? input.hud : {};
  const goalAt = Array.isArray(hud.goal?.at) && (hud.goal.at.length === 2 || hud.goal.at.length === 3) && hud.goal.at.every(finite)
    ? (hud.goal.at.length === 2 ? [hud.goal.at[0], position?.y ?? 64, hud.goal.at[1]] : [...hud.goal.at])
    : null;
  const markers = [...rawMarkers];
  if (goalAt) {
    markers.unshift({
      at: goalAt,
      anchor: 'position',
      label: cleanText(hud.goal?.label, 18) || '目标',
    });
  }

  // Build BEV spec using overviewSpec validation on full viewport size first, then remap to BEV panel size.
  const baseOverview = overviewSpec({
    center: input.center,
    span,
    grid: input.grid ?? 'auto',
    labels: input.labels ?? 'auto',
    markers,
  }, position, Math.max(640, layout.bev.width), Math.max(360, layout.bev.height));

  const bevDepth = span * layout.bev.height / layout.bev.width;
  const bevSpec = {
    ...baseOverview,
    width: layout.bev.width,
    height: layout.bev.height,
    bounds: {
      minX: baseOverview.center[0] - span / 2,
      maxX: baseOverview.center[0] + span / 2,
      minZ: baseOverview.center[1] - bevDepth / 2,
      maxZ: baseOverview.center[1] + bevDepth / 2,
    },
  };

  const clearances = hud.clearances && typeof hud.clearances === 'object' ? hud.clearances : {};
  return {
    width: w,
    height: h,
    span,
    fov,
    eyeHeight,
    pitchDeg,
    layout,
    bevSpec,
    hud: {
      biome: cleanText(hud.biome, 32),
      medium: cleanText(hud.medium, 24),
      health: finite(hud.health) ? Math.round(hud.health) : null,
      food: finite(hud.food) ? Math.round(hud.food) : null,
      yaw: finite(hud.yaw) ? hud.yaw : null,
      goal: goalAt ? { at: goalAt, label: cleanText(hud.goal?.label, 18) || '目标' } : null,
      clearances: {
        north: cleanText(clearances.north, 20),
        east: cleanText(clearances.east, 20),
        south: cleanText(clearances.south, 20),
        west: cleanText(clearances.west, 20),
        up: cleanText(clearances.up, 20),
        down: cleanText(clearances.down, 20),
      },
    },
  };
}

function drawBadge(ctx, text, x, y, fg = '#ffffff', bg = 'rgba(7,16,24,0.84)', maxWidth = 300) {
  if (!text) return;
  ctx.save();
  ctx.font = 'bold 12px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.textBaseline = 'top';
  let out = text;
  while (ctx.measureText(out).width + 10 > maxWidth && out.length > 2) out = out.slice(0, -2) + '…';
  const w = ctx.measureText(out).width + 10;
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, 19);
  ctx.fillStyle = fg;
  ctx.fillText(out, x + 5, y + 3);
  ctx.restore();
}

function drawFacingAndGoalOnBev(ctx, bevSpec, project, player, hud) {
  if (player?.inFrame && finite(hud.yaw)) {
    const vec = facingVectorFromYaw(hud.yaw);
    if (vec) {
      const [px, py] = player.pixel;
      const len = 22;
      const ex = px + vec.dx * len;
      const ey = py + vec.dz * len;
      ctx.save();
      ctx.strokeStyle = '#65f2e5';
      ctx.fillStyle = '#65f2e5';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      const angle = Math.atan2(ey - py, ex - px);
      ctx.beginPath();
      ctx.moveTo(ex, ey);
      ctx.lineTo(ex - 7 * Math.cos(angle - 0.5), ey - 7 * Math.sin(angle - 0.5));
      ctx.lineTo(ex - 7 * Math.cos(angle + 0.5), ey - 7 * Math.sin(angle + 0.5));
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }
  if (player?.inFrame && hud.goal?.at) {
    const g = project(hud.goal.at);
    const [px, py] = player.pixel;
    let [gx, gy] = g.pixel;
    const margin = 18;
    if (!g.inFrame) {
      const dx = gx - px;
      const dy = gy - py;
      const scale = Math.min(
        dx > 0 ? (bevSpec.width - margin - px) / dx : dx < 0 ? (margin - px) / dx : Infinity,
        dy > 0 ? (bevSpec.height - margin - py) / dy : dy < 0 ? (margin - py) / dy : Infinity,
      );
      if (Number.isFinite(scale) && scale > 0) {
        gx = px + dx * scale;
        gy = py + dy * scale;
      }
    }
    ctx.save();
    ctx.strokeStyle = '#ffbe55';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(gx, gy);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffbe55';
    ctx.beginPath();
    ctx.arc(gx, gy, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawSubmapHeader(ctx, layout, position, dimension, spec) {
  const { width, height } = layout.header;
  ctx.save();
  ctx.fillStyle = '#09131d';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#254058';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, height - 0.5);
  ctx.lineTo(width, height - 0.5);
  ctx.stroke();

  const dim = ({ overworld: '主世界', the_nether: '下界', the_end: '末地' })[String(dimension ?? '').replace(/^minecraft:/, '')]
    ?? (String(dimension ?? '').replace(/^minecraft:/, '') || '当前世界');
  const posStr = `(${Math.round(position.x)}, ${Math.round(position.y)}, ${Math.round(position.z)})`;
  const bits = [
    `局部静态地图 Submap · 暗区未观测`,
    `${dim}${spec.hud.biome ? '/' + spec.hud.biome : ''}`,
    `XYZ ${posStr}`,
  ];
  if (spec.hud.medium) bits.push(spec.hud.medium);
  if (spec.hud.health !== null || spec.hud.food !== null) {
    bits.push(`HP ${spec.hud.health ?? '?'}/20 饱食 ${spec.hud.food ?? '?'}/20`);
  }
  if (spec.hud.goal) {
    const dx = spec.hud.goal.at[0] - position.x;
    const dz = spec.hud.goal.at[2] - position.z;
    const dist = Math.round(Math.hypot(dx, dz));
    bits.push(`${spec.hud.goal.label}[${Math.round(spec.hud.goal.at[0])},${Math.round(spec.hud.goal.at[2])}] ${dist}m`);
  }
  ctx.font = 'bold 14px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillStyle = '#dff5ff';
  ctx.textBaseline = 'middle';
  ctx.fillText(bits.join('  |  '), 10, height / 2, width - 20);
  ctx.restore();
}

// Only copy whole pixels within visible top cells from the private overhead render.
export function drawSeenSurface(ctx, source, spec, grid, eye) {
  const { minX, maxX, minZ, maxZ } = spec.bounds;
  const scale = spec.width / spec.span;
  let count = 0;
  ctx.fillStyle = '#101923';
  ctx.fillRect(0, 0, spec.width, spec.height);
  ctx.save();
  ctx.beginPath();
  for (let x = Math.floor(Math.max(minX, eye.x - 32)); x < Math.min(maxX, eye.x + 32); x++) {
    for (let z = Math.floor(Math.max(minZ, eye.z - 32)); z < Math.min(maxZ, eye.z + 32); z++) {
      if (Math.hypot(x + .5 - eye.x, z + .5 - eye.z) > 32) continue;
      const y = grid.top(x, z);
      if (!finite(y) || y >= eye.y) continue;
      if (![[.15,.15],[.85,.15],[.15,.85],[.85,.85],[.5,.5]].every(([dx,dz]) =>
        clearSight(grid, eye, { x: x + dx, y: y + .02, z: z + dz }))) continue;
      const left = Math.ceil((x - minX) * scale);
      const top = Math.ceil((z - minZ) * scale);
      const right = Math.floor((x + 1 - minX) * scale);
      const bottom = Math.floor((z + 1 - minZ) * scale);
      if (right <= left || bottom <= top) continue;
      ctx.rect(left, top, right - left, bottom - top);
      count++;
    }
  }
  if (count) {
    ctx.clip();
    ctx.drawImage(source, 0, 0, spec.width, spec.height);
  }
  ctx.restore();
  return count;
}

/**
 * Render ONE composite robotics-style static local submap keyframe:
 * - Top bar: ground-truth ego state (XYZ, biome, medium, HP/food, active goal)
 * - Left panel: North-up BEV orthographic terrain map with integer X/Z grid, SELF + facing arrow, GOAL dashed vector
 * - Right 3x2 panel: fixed cardinal N/E/U/S/W/D eye-level perspective elevations with ray clearance badges
 *
 * Strictly read-only: restores world camera, origin, fog, culling, and entities in finally.
 */
export function captureSubmap(world, input, { position, dimension, grid, selfId, width = SUBMAP_DEFAULT_WIDTH, height = SUBMAP_DEFAULT_HEIGHT, document }) {
  if (!world?.renderer || !world.sceneOrigin || !world.cameraWorldPos || !world.render || !position) {
    throw new Error('submap renderer unavailable');
  }
  const spec = submapSpec(input, position, width, height);
  const eyePoint = { x: position.x, y: position.y + spec.eyeHeight, z: position.z };
  if (!clearSight(grid, eyePoint, eyePoint)) throw new Error('submap eye blocked or unloaded');
  const { layout, bevSpec } = spec;
  const coverage = overviewCoverage(bevSpec.bounds, world.finishedChunks);
  if (!coverage.meshed) throw new Error('submap has no meshed terrain in requested bounds');
  const minY = world.worldSizeParams?.minY;
  const maxY = minY + world.worldSizeParams?.worldHeight;
  const origin = world.sceneOrigin;

  const old = {
    camera: world.camera,
    pos: { ...world.cameraWorldPos },
    origin: [origin.x, origin.y, origin.z],
    fog: world.scene?.fog,
    smartCull: world.reactiveDebugParams?.smartCull,
    render: world.renderer.render,
    entityRender: world.entities?.render,
    onRender: world.onRender,
  };
  // Preserve sibling order and visibility. Proximity cannot identify the player.
  const objects = world.entities?.entities ?? {};
  const own = new Set([world.entities?.playerEntity, selfId == null ? null : objects[String(selfId)]].filter(Boolean));
  const visibility = new Map([...Object.values(objects), ...own].filter(Boolean).map(obj => [obj, obj.visible]));

  const canvas = document.createElement('canvas');
  canvas.width = spec.width;
  canvas.height = spec.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('submap canvas unavailable');

  let activeOrthoCamera = null;
  const facingCardinal = dominantCardinalFromYaw(spec.hud.yaw);
  let metadata;

  try {
    for (const obj of visibility.keys()) obj.visible = false;
    if (world.entities) world.entities.render = () => {};
    world.onRender = [];
    if (world.reactiveDebugParams) world.reactiveDebugParams.smartCull = false;
    world.renderer.render = function (scene, camera) {
      if (camera === activeOrthoCamera && scene) scene.fog = null;
      return old.render.call(this, scene, camera);
    };

    ctx.fillStyle = '#081018';
    ctx.fillRect(0, 0, spec.width, spec.height);

    // 1) Left BEV orthographic panel (terrain-only, all entities hidden for clean top-down map)
    const bevLayer = document.createElement('canvas');
    bevLayer.width = layout.bev.width;
    bevLayer.height = layout.bev.height;
    const bevCtx = bevLayer.getContext('2d');
    if (!bevCtx) throw new Error('submap BEV canvas unavailable');

    const bevAt = [bevSpec.center[0], maxY + 8, bevSpec.center[1]];
    origin.update(...bevAt);
    const bevView = overviewCamera(bevSpec, origin, minY, maxY);
    world.camera = activeOrthoCamera = bevView.camera;
    Object.assign(world.cameraWorldPos, { x: bevAt[0], y: bevAt[1], z: bevAt[2] });
    if (world.scene) world.scene.fog = null;
    world.render();
    const seenTopCells = drawSeenSurface(bevCtx, world.renderer.domElement, bevSpec, grid, eyePoint);

    const project = (pt) => overviewProject(pt, bevView.camera, origin, layout.bev.width, layout.bev.height);
    const pins = bevSpec.markers.map((pin, i) => overviewMarker(pin, i, project));
    const playerAt = [position.x, position.y, position.z];
    const player = { id: 'SELF', at: playerAt, ...project(playerAt) };
    const labels = annotateOverview(bevCtx, bevSpec, project, coverage, pins, player, dimension, 'overview');
    drawFacingAndGoalOnBev(bevCtx, bevSpec, project, player, spec.hud);
    ctx.drawImage(bevLayer, layout.bev.x, layout.bev.y);

    // 2) Right 3x2 fixed-cardinal perspective elevation panels (keep nearby mobs/players/boats visible; hide only self)
    for (const [obj, visible] of visibility) if (!own.has(obj)) obj.visible = visible;
    activeOrthoCamera = null;
    const eye = [position.x, position.y + spec.eyeHeight, position.z];
    const pitchRad = (spec.pitchDeg * Math.PI) / 180;
    const lookDist = 16;
    const lookDy = Math.tan(pitchRad) * lookDist;
    origin.update(...eye);

    for (const tile of layout.tiles) {
      // Portrait tiles must still cover diagonals between adjacent cube faces.
      const aspect = tile.width / tile.height;
      const tileFov = Math.max(spec.fov, 90, 360 * Math.atan(1 / aspect) / Math.PI);
      const cam = new PerspectiveCamera(tileFov, aspect, 0.01, 180);
      cam.userData = { ...(cam.userData ?? {}), offscreenTerrain: true };
      cam.position.set(origin.toSceneX(eye[0]), origin.toSceneY(eye[1]), origin.toSceneZ(eye[2]));
      cam.up.set(tile.up[0], tile.up[1], tile.up[2]);
      const tx = tile.vertical ? eye[0] : eye[0] + tile.dx * lookDist;
      const ty = tile.vertical ? eye[1] + tile.dy * lookDist : eye[1] + lookDy;
      const tz = tile.vertical ? eye[2] : eye[2] + tile.dz * lookDist;
      cam.lookAt(origin.toSceneX(tx), origin.toSceneY(ty), origin.toSceneZ(tz));
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld(true);
      world.camera = cam;
      Object.assign(world.cameraWorldPos, { x: eye[0], y: eye[1], z: eye[2] });
      if (world.scene) world.scene.fog = old.fog;
      world.render();
      ctx.drawImage(world.renderer.domElement, tile.x, tile.y, tile.width, tile.height);

      // Subtle quadrant border and crisp cardinal HUD badge
      const isFacing = facingCardinal === tile.id;
      ctx.save();
      ctx.strokeStyle = isFacing ? tile.color : 'rgba(255,255,255,0.22)';
      ctx.lineWidth = isFacing ? 2.5 : 1;
      ctx.strokeRect(tile.x + 1, tile.y + 1, tile.width - 2, tile.height - 2);
      ctx.restore();

      const clearance = spec.hud.clearances[tile.id];
      const badge = `${tile.label}${isFacing ? ' ▲面朝' : ''}${clearance ? ' · ' + clearance : ''}`;
      drawBadge(ctx, badge, tile.x + 6, tile.y + 6, tile.color, 'rgba(7,16,24,0.86)', tile.width - 12);
    }

    // 3) Top ground-truth status bar
    drawSubmapHeader(ctx, layout, position, dimension, spec);

    metadata = {
      schema: SUBMAP_SCHEMA,
      capturedAt: new Date().toISOString(),
      dimension: dimension ?? null,
      width: spec.width,
      height: spec.height,
      span: spec.span,
      grid: bevSpec.grid,
      north: '-Z',
      right: '+X',
      bounds: bevSpec.bounds,
      coverage: { meshed: coverage.meshed, total: coverage.total },
      player: { at: playerAt, pixel: [player.pixel[0] + layout.bev.x, player.pixel[1] + layout.bev.y], inFrame: player.inFrame },
      facingCardinal,
      cardinals: layout.tiles.map((t) => ({ id: t.id, label: t.label, viewport: { x: t.x, y: t.y, width: t.width, height: t.height } })),
      labels,
      source: 'client-loaded-world', layers: 'seen-top-surfaces-and-eye-views', eye, seenTopCells,
    };
  } finally {
    world.renderer.render = old.render;
    world.camera = old.camera;
    Object.assign(world.cameraWorldPos, old.pos);
    origin.update(...old.origin);
    if (world.scene) world.scene.fog = old.fog;
    if (world.reactiveDebugParams) world.reactiveDebugParams.smartCull = old.smartCull;
    if (world.entities) world.entities.render = old.entityRender;
    world.onRender = old.onRender;
    for (const [obj, visible] of visibility) obj.visible = visible;
    world.render();
  }

  return { png: canvas.toDataURL('image/png'), metadata };
}
