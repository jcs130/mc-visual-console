import { PerspectiveCamera } from 'three';
import { clearSight, sightPassableBlock } from './perception-view.js';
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
export const SUBMAP_DEFAULT_FOV = 108;

// A dimension type alone cannot identify a custom world. Never reuse
// historical cells without both a real key and a connection-local revision.
export function createSubmapSession() {
  let scope = null;
  return {
    reset() { scope = null; },
    bind(data) {
      const { worldKey, worldRevision, dimension } = data ?? {};
      const valid = typeof worldKey === 'string' && worldKey.trim() && worldKey.length <= 256 &&
        Number.isSafeInteger(worldRevision) && worldRevision >= 0;
      const previous = scope;
      if (!valid) scope = null;
      else if (worldKey !== scope?.worldKey || worldRevision !== scope?.worldRevision || dimension !== scope?.dimension)
        scope = { worldKey, worldRevision, dimension, memory: { dimension, cells: new Map() } };
      return !!previous && previous !== scope;
    },
    context() { return scope ?? {}; },
  };
}

export function submapTileFov(tile, requested) {
  const aspect = tile.width / tile.height;
  const target = tile.vertical ? 90 : Math.min(112, Math.max(90, requested));
  // Narrow portrait tiles may require >126 vertical degrees for a continuous
  // horizontal sweep. Report actual angles instead of just the requested FOV.
  const verticalFov = Math.max(requested, 90, 360 / Math.PI * Math.atan(Math.tan(target * Math.PI / 360) / aspect));
  const horizontalFov = 360 / Math.PI * Math.atan(Math.tan(verticalFov * Math.PI / 360) * aspect);
  return { horizontalFov, verticalFov };
}

export const CARDINALS = Object.freeze([
  { id: 'north', label: '北(-Z)', short: '北 -Z', dx: 0, dy: 0, dz: -1, up: [0, 1, 0], color: '#60efff' },
  { id: 'east', label: '东(+X)', short: '东 +X', dx: 1, dy: 0, dz: 0, up: [0, 1, 0], color: '#ffd166' },
  { id: 'up', label: '上(+Y)', short: '上 +Y', dx: 0, dy: 1, dz: 0, up: [0, 0, 1], color: '#7cf29c', vertical: true },
  { id: 'south', label: '南(+Z)', short: '南 +Z', dx: 0, dy: 0, dz: 1, up: [0, 1, 0], color: '#ff9f68' },
  { id: 'west', label: '西(-X)', short: '西 -X', dx: -1, dy: 0, dz: 0, up: [0, 1, 0], color: '#c4a7ff' },
  { id: 'down', label: '下(-Y)', short: '下 -Y', dx: 0, dy: -1, dz: 0, up: [0, 0, -1], color: '#f497da', vertical: true },
]);

const COMPASS_8 = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
const ENTITY_STYLES = Object.freeze({
  hostile: { color: '#ff5e6c', bg: 'rgba(64,12,18,0.88)', symbol: '◆' },
  boat: { color: '#ffd166', bg: 'rgba(54,39,8,0.88)', symbol: '▲' },
  player: { color: '#60efff', bg: 'rgba(8,36,48,0.88)', symbol: '●' },
  poi: { color: '#5ef2a5', bg: 'rgba(10,44,28,0.88)', symbol: '■' },
  npc: { color: '#ffe382', bg: 'rgba(46,38,12,0.86)', symbol: '■' },
  animal: { color: '#a3e67c', bg: 'rgba(20,42,16,0.84)', symbol: '●' },
});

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

function compassDirectionFromDelta(dx, dz) {
  if (!finite(dx) || !finite(dz) || (Math.abs(dx) < 1e-6 && Math.abs(dz) < 1e-6)) return '';
  const idx = (Math.round(Math.atan2(dx, -dz) / (Math.PI / 4)) + 8) % 8;
  return COMPASS_8[idx];
}

function compassDirectionFromYaw(yaw) {
  const vec = facingVectorFromYaw(yaw);
  return vec ? compassDirectionFromDelta(vec.dx, vec.dz) : '';
}

/** Approximate Minecraft map-color palette for honest eye-observed floors & vertical frontiers. */
export function blockMapColor(name, shade = 0) {
  const n = String(name ?? '').replace(/^minecraft:/, '').toLowerCase();
  let rgb = [118, 126, 134];
  if (n === 'water' || n === 'bubble_column') rgb = [54, 114, 186];
  else if (n === 'lava' || n === 'flowing_lava' || n === 'magma_block') rgb = [214, 92, 34];
  else if (n.includes('ice')) rgb = [142, 205, 244];
  else if (n.includes('snow') || n.includes('powder_snow')) rgb = [224, 236, 244];
  else if (n.includes('grass_block') || n === 'moss_block') rgb = [104, 158, 76];
  else if (n.includes('leaves')) rgb = [62, 122, 58];
  else if (n.includes('sandstone') || n.includes('sand') || n === 'end_stone') rgb = [216, 198, 142];
  else if (n.includes('red_sand') || n.includes('terracotta') || n.includes('brick')) rgb = [184, 108, 78];
  else if (n.includes('dirt') || n.includes('podzol') || n.includes('mud') || n.includes('farmland') || n.includes('path')) rgb = [138, 102, 72];
  else if (n.includes('log') || n.includes('wood') || n.includes('plank') || n.includes('fence') || n.includes('door') || n.includes('chest') || n.includes('barrel') || n.includes('crafting') || n.includes('slab') || n.includes('stairs')) rgb = [152, 114, 72];
  else if (n.includes('deepslate') || n.includes('blackstone') || n.includes('basalt') || n.includes('obsidian')) rgb = [78, 84, 94];
  else if (n.includes('netherrack') || n.includes('nether')) rgb = [132, 56, 56];
  else if (n.includes('stone') || n.includes('cobble') || n.includes('andesite') || n.includes('diorite') || n.includes('granite') || n.includes('gravel') || n.includes('clay') || n.includes('ore')) rgb = [132, 139, 148];
  else if (n.includes('wool') || n.includes('bed')) rgb = [204, 192, 176];
  const clamp = (v) => Math.max(24, Math.min(248, Math.round(v + shade)));
  return `rgb(${clamp(rgb[0])},${clamp(rgb[1])},${clamp(rgb[2])})`;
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

function sanitizeTrail(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const pt of raw.slice(-20)) {
    if (Array.isArray(pt) && pt.length >= 2 && finite(pt[0]) && finite(pt[1])) {
      out.push([pt[0], pt[1]]);
    }
  }
  return out;
}

function sanitizeEntities(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw.slice(0, 16)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const at = Array.isArray(item.at) && item.at.length === 3 && item.at.every(finite) ? [...item.at] : null;
    if (!at) continue;
    const kind = Object.prototype.hasOwnProperty.call(ENTITY_STYLES, item.kind) ? item.kind : 'animal';
    const label = cleanText(item.label, 18);
    out.push({
      at,
      kind,
      label,
      dist: finite(item.dist) ? Math.max(0, Math.round(item.dist)) : null,
    });
  }
  return out;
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
  const fov = input.fov === undefined ? SUBMAP_DEFAULT_FOV : input.fov;
  if (!finite(fov) || fov < 55 || fov > 130) throw new Error('submap fov must be 55..130 degrees');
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
  const sectors = hud.sectors && typeof hud.sectors === 'object' ? hud.sectors : {};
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
      oxygen: finite(hud.oxygen) ? Math.round(hud.oxygen) : null,
      yaw: finite(hud.yaw) ? hud.yaw : null,
      timeLight: cleanText(hud.timeLight, 24),
      gear: cleanText(hud.gear, 42),
      goal: goalAt ? { at: goalAt, label: cleanText(hud.goal?.label, 18) || '目标' } : null,
      trail: sanitizeTrail(hud.trail),
      entities: sanitizeEntities(hud.entities),
      clearances: {
        north: cleanText(clearances.north, 22),
        east: cleanText(clearances.east, 22),
        south: cleanText(clearances.south, 22),
        west: cleanText(clearances.west, 22),
        up: cleanText(clearances.up, 22),
        down: cleanText(clearances.down, 22),
      },
      sectors: {
        north: cleanText(sectors.north, 34),
        east: cleanText(sectors.east, 34),
        south: cleanText(sectors.south, 34),
        west: cleanText(sectors.west, 34),
        up: cleanText(sectors.up, 34),
        down: cleanText(sectors.down, 34),
      },
    },
  };
}

function drawBadge(ctx, text, x, y, fg = '#ffffff', bg = 'rgba(7,16,24,0.86)', maxWidth = 300, fontSize = 12) {
  if (!text) return 0;
  ctx.save();
  ctx.font = `bold ${fontSize}px "Segoe UI", "Microsoft YaHei", sans-serif`;
  ctx.textBaseline = 'top';
  let out = text;
  while (ctx.measureText(out).width + 10 > maxWidth && out.length > 2) out = out.slice(0, -2) + '…';
  const w = Math.min(maxWidth, ctx.measureText(out).width + 10);
  const h = fontSize + 7;
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = fg;
  ctx.fillText(out, x + 5, y + 3);
  ctx.restore();
  return w;
}

function drawRangeRingsAndCompass(ctx, bevSpec, player) {
  const scale = bevSpec.width / bevSpec.span;
  if (player?.inFrame) {
    const [px, py] = player.pixel;
    ctx.save();
    for (const radiusBlocks of [8, 16, 32]) {
      const rPx = radiusBlocks * scale;
      if (rPx < 18 || rPx > Math.max(bevSpec.width, bevSpec.height) * 0.9) continue;
      ctx.strokeStyle = radiusBlocks === 16 ? 'rgba(130, 225, 255, 0.36)' : 'rgba(130, 225, 255, 0.24)';
      ctx.lineWidth = radiusBlocks === 16 ? 1.2 : 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(px, py, rPx, 0, Math.PI * 2);
      ctx.stroke();
      // Place compact distance chip along NE 45° radial so it stays clear of N/E axes
      const lx = px + rPx * 0.707;
      const ly = py - rPx * 0.707;
      if (lx > 12 && lx < bevSpec.width - 34 && ly > 36 && ly < bevSpec.height - 46) {
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(7,16,24,0.72)';
        ctx.fillRect(lx - 2, ly - 8, 28, 14);
        ctx.font = 'bold 10px "Segoe UI", sans-serif';
        ctx.fillStyle = '#9be8ff';
        ctx.textBaseline = 'top';
        ctx.fillText(`${radiusBlocks}m`, lx, ly - 7);
      }
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  // Cardinal edge compass chips color-matched to the 6 right-hand panels (placed clear of X/Z ticks & footer)
  const midX = Math.round(bevSpec.width / 2);
  const midY = Math.round(bevSpec.height / 2);
  drawBadge(ctx, CARDINALS[0].short, bevSpec.width - 52, 7, CARDINALS[0].color, 'rgba(7,16,24,0.88)', 48, 11);
  drawBadge(ctx, CARDINALS[1].short, bevSpec.width - 52, Math.max(64, midY - 9), CARDINALS[1].color, 'rgba(7,16,24,0.88)', 48, 11);
  drawBadge(ctx, CARDINALS[3].short, Math.max(60, midX - 24), bevSpec.height - 50, CARDINALS[3].color, 'rgba(7,16,24,0.88)', 50, 11);
  drawBadge(ctx, CARDINALS[4].short, 4, bevSpec.height - 50, CARDINALS[4].color, 'rgba(7,16,24,0.88)', 48, 11);
}

function drawTrailOnBev(ctx, project, player, trail) {
  if (!Array.isArray(trail) || trail.length === 0) return;
  const pts = trail
    .map(([x, z]) => project([x, player?.at?.[1] ?? 64, z]).pixel)
    .filter(([x, y]) => finite(x) && finite(y));
  if (player?.inFrame) pts.push(player.pixel);
  if (pts.length < 2) return;
  ctx.save();
  ctx.strokeStyle = 'rgba(96, 224, 255, 0.58)';
  ctx.lineWidth = 2;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
  ctx.setLineDash([]);
  for (let i = 0; i < pts.length - 1; i++) {
    const alpha = 0.28 + (0.55 * (i + 1)) / pts.length;
    ctx.fillStyle = `rgba(120, 236, 255, ${alpha.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(pts[i][0], pts[i][1], 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawObservedEntitiesOnBev(ctx, bevSpec, project, entities, reservedBoxes = []) {
  if (!Array.isArray(entities) || entities.length === 0) return;
  const placedBoxes = [...reservedBoxes];
  const overlapsAny = (box) => placedBoxes.some((b) => box.x < b.x + b.w && box.x + box.w > b.x && box.y < b.y + b.h && box.y + box.h > b.y);
  ctx.save();
  for (const entity of entities) {
    const projected = project(entity.at);
    if (!projected.inFrame) continue;
    const [ex, ey] = projected.pixel;
    const style = ENTITY_STYLES[entity.kind] ?? ENTITY_STYLES.animal;
    ctx.fillStyle = style.color;
    ctx.strokeStyle = '#0c1620';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    if (entity.kind === 'hostile') {
      // Diamond
      ctx.moveTo(ex, ey - 6);
      ctx.lineTo(ex + 6, ey);
      ctx.lineTo(ex, ey + 6);
      ctx.lineTo(ex - 6, ey);
      ctx.closePath();
    } else if (entity.kind === 'boat') {
      // Upward triangle
      ctx.moveTo(ex, ey - 6);
      ctx.lineTo(ex + 6, ey + 5);
      ctx.lineTo(ex - 6, ey + 5);
      ctx.closePath();
    } else if (entity.kind === 'poi' || entity.kind === 'npc') {
      ctx.rect(ex - 4.5, ey - 4.5, 9, 9);
    } else {
      ctx.arc(ex, ey, 4.5, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.stroke();

    const tag = entity.label
      ? `${style.symbol}${entity.label}${entity.dist !== null ? `${entity.dist}m` : ''}`
      : '';
    if (tag) {
      ctx.font = 'bold 11px "Segoe UI", "Microsoft YaHei", sans-serif';
      const tw = Math.min(110, ctx.measureText(tag).width + 8);
      const th = 16;
      const candidates = [
        [ex + 8, ey - 8],
        [ex - tw - 8, ey - 8],
        [ex - tw / 2, ey - 22],
        [ex - tw / 2, ey + 8],
      ];
      for (const [cx, cy] of candidates) {
        const bx = Math.max(4, Math.min(bevSpec.width - tw - 4, cx));
        const by = Math.max(36, Math.min(bevSpec.height - 52, cy));
        const box = { x: bx, y: by, w: tw, h: th };
        if (!overlapsAny(box)) {
          placedBoxes.push(box);
          ctx.fillStyle = style.bg;
          ctx.fillRect(bx, by, tw, th);
          ctx.fillStyle = style.color;
          ctx.textBaseline = 'top';
          ctx.fillText(tag, bx + 4, by + 2, tw - 6);
          break;
        }
      }
    }
  }
  ctx.restore();
}

function drawFacingConeOnBev(ctx, bevSpec, player, hud) {
  if (!player?.inFrame || !finite(hud.yaw)) return;
  const vec = facingVectorFromYaw(hud.yaw);
  if (!vec) return;
  const [px, py] = player.pixel;
  const angle = Math.atan2(vec.dz, vec.dx);
  const coneRadius = Math.max(32, Math.min(58, (bevSpec.width / bevSpec.span) * 7.5));
  ctx.save();
  ctx.fillStyle = 'rgba(101, 242, 229, 0.18)';
  ctx.strokeStyle = 'rgba(101, 242, 229, 0.48)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(px, py);
  ctx.arc(px, py, coneRadius, angle - Math.PI / 4, angle + Math.PI / 4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  const len = 30;
  const ex = px + vec.dx * len;
  const ey = py + vec.dz * len;
  ctx.strokeStyle = '#65f2e5';
  ctx.fillStyle = '#65f2e5';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(px, py);
  ctx.lineTo(ex, ey);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(ex, ey);
  ctx.lineTo(ex - 8 * Math.cos(angle - 0.5), ey - 8 * Math.sin(angle - 0.5));
  ctx.lineTo(ex - 8 * Math.cos(angle + 0.5), ey - 8 * Math.sin(angle + 0.5));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawFacingAndGoalOnBev(ctx, bevSpec, project, player, hud) {
  if (player?.inFrame && hud.goal?.at) {
    const g = project(hud.goal.at);
    const [px, py] = player.pixel;
    let [gx, gy] = g.pixel;
    const margin = 20;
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
    if (!g.inFrame) {
      const dist = Math.round(Math.hypot(hud.goal.at[0] - player.at[0], hud.goal.at[2] - player.at[2]));
      const dir = compassDirectionFromDelta(hud.goal.at[0] - player.at[0], hud.goal.at[2] - player.at[2]);
      const tag = `${hud.goal.label} ${dir}${dist}m`;
      const maxW = 148;
      const tx = Math.max(8, Math.min(bevSpec.width - maxW - 6, gx - 64));
      const ty = Math.max(60, Math.min(bevSpec.height - 56, gy + 8));
      drawBadge(ctx, tag, tx, ty, '#ffbe55', 'rgba(32,22,4,0.90)', maxW, 11);
    }
    ctx.restore();
  }
}

function drawBevLegendStrip(ctx, bevSpec, coverage, stats) {
  const gridText = bevSpec.grid ? `网格${bevSpec.grid}m` : '无网格';
  const loadText = coverage?.missing?.length ? ' · 斜线未载' : '';
  const history = stats.memory ? `暗色旧迹${stats.memory} · ` : '';
  const legend = `${history}${gridText} · 圈8/16/32m · ◆敌 ▲船 ■标 · 见${stats.top + stats.underCover}+沿${stats.frontier}${loadText}`;
  ctx.save();
  ctx.fillStyle = 'rgba(7,16,24,0.92)';
  ctx.fillRect(4, bevSpec.height - 29, bevSpec.width - 8, 23);
  ctx.font = 'bold 12px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillStyle = '#e4f2fb';
  ctx.textBaseline = 'top';
  ctx.fillText(legend, 10, bevSpec.height - 24, bevSpec.width - 20);
  ctx.restore();
}

function drawPanelReticle(ctx, tile) {
  if (tile.vertical) return;
  const cx = Math.round(tile.x + tile.width / 2);
  const cy = Math.round(tile.y + tile.height / 2);
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.lineWidth = 1;
  // Subtle eye-level horizon edge ticks on left & right borders
  ctx.beginPath();
  ctx.moveTo(tile.x + 2, cy);
  ctx.lineTo(tile.x + 9, cy);
  ctx.moveTo(tile.x + tile.width - 9, cy);
  ctx.lineTo(tile.x + tile.width - 2, cy);
  // Subtle center crosshair
  ctx.moveTo(cx - 5, cy);
  ctx.lineTo(cx + 5, cy);
  ctx.moveTo(cx, cy - 5);
  ctx.lineTo(cx, cy + 5);
  ctx.stroke();
  ctx.restore();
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
  const posStr = `(${Math.round(position.x)},${Math.round(position.y)},${Math.round(position.z)})`;
  const heading = compassDirectionFromYaw(spec.hud.yaw);
  const bits = [
    `局部静态地图 Submap`,
    `${dim}${spec.hud.biome ? '/' + spec.hud.biome : ''}`,
    `XYZ${posStr}${heading ? ' 朝' + heading : ''}`,
  ];
  if (spec.hud.timeLight) bits.push(spec.hud.timeLight);
  if (spec.hud.medium) bits.push(spec.hud.medium);
  if (spec.hud.health !== null || spec.hud.food !== null) {
    const oxy = spec.hud.oxygen !== null && spec.hud.oxygen < 20 ? ` 氧${spec.hud.oxygen}` : '';
    bits.push(`HP${spec.hud.health ?? '?'} 饱${spec.hud.food ?? '?'}${oxy}`);
  }
  if (spec.hud.gear) bits.push(spec.hud.gear);
  if (spec.hud.goal) {
    const dx = spec.hud.goal.at[0] - position.x;
    const dz = spec.hud.goal.at[2] - position.z;
    const dist = Math.round(Math.hypot(dx, dz));
    const dir = compassDirectionFromDelta(dx, dz);
    bits.push(`${spec.hud.goal.label}[${Math.round(spec.hud.goal.at[0])},${Math.round(spec.hud.goal.at[2])}] ${dir}${dist}m`);
  }
  ctx.font = 'bold 13px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillStyle = '#dff5ff';
  ctx.textBaseline = 'middle';
  ctx.fillText(bits.join(' | '), 10, height / 2, width - 20);
  ctx.restore();
}

// Include only pixel centers inside this visible cell, never an adjacent hidden cell.
function cellPixelRect(x, z, minX, minZ, scale, width, height) {
  const left = Math.max(0, Math.ceil((x - minX) * scale - .5));
  const top = Math.max(0, Math.ceil((z - minZ) * scale - .5));
  const right = Math.min(width, Math.ceil((x + 1 - minX) * scale - .5));
  const bottom = Math.min(height, Math.ceil((z + 1 - minZ) * scale - .5));
  if (right <= left || bottom <= top) return null;
  return [left, top, right - left, bottom - top];
}

function surfaceVisibleFromEye(grid, eye, x, y, z) {
  const targetY = y + 0.05;
  if (clearSight(grid, eye, { x: x + 0.5, y: targetY, z: z + 0.5 })) return true;
  let visibleCorners = 0;
  for (const [dx, dz] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
    if (clearSight(grid, eye, { x: x + dx, y: targetY, z: z + dz })) {
      visibleCorners++;
      if (visibleCorners >= 2) return true;
    }
  }
  return false;
}

function rememberBevCell(memory, dimension, x, z, color, kind) {
  if (!memory?.cells) return;
  if (memory.dimension !== dimension) {
    memory.dimension = dimension ?? null;
    memory.cells.clear();
  }
  const key = `${x},${z}`;
  memory.cells.delete(key);
  memory.cells.set(key, { x, z, color, kind });
  while (memory.cells.size > 4096) {
    memory.cells.delete(memory.cells.keys().next().value);
  }
}

function drawBevBackgroundAndMemory(ctx, spec, memory, dimension) {
  const drawn = new Set();
  ctx.fillStyle = '#101923';
  ctx.fillRect(0, 0, spec.width, spec.height);
  // Very subtle blind-zone hatch so unobserved space never looks like deep ocean water.
  ctx.save();
  ctx.strokeStyle = 'rgba(120, 148, 174, 0.08)';
  ctx.lineWidth = 1;
  for (let n = -spec.height; n < spec.width; n += 16) {
    ctx.beginPath();
    ctx.moveTo(n, 0);
    ctx.lineTo(n + spec.height, spec.height);
    ctx.stroke();
  }
  ctx.restore();

  if (!memory?.cells || memory.dimension !== (dimension ?? null) || memory.cells.size === 0) return drawn;
  const { minX, maxX, minZ, maxZ } = spec.bounds;
  const scale = spec.width / spec.span;

  ctx.save();
  for (const cell of memory.cells.values()) {
    if (cell.x + 1 < minX || cell.x > maxX || cell.z + 1 < minZ || cell.z > maxZ) continue;
    const rect = cellPixelRect(cell.x, cell.z, minX, minZ, scale, spec.width, spec.height);
    if (!rect) continue;
    ctx.fillStyle = cell.color;
    ctx.fillRect(rect[0], rect[1], rect[2], rect[3]);
    ctx.fillStyle = 'rgba(16, 25, 35, 0.56)';
    ctx.fillRect(rect[0], rect[1], rect[2], rect[3]);
    drawn.add(`${cell.x},${cell.z}`);
  }
  ctx.restore();
  return drawn;
}

/**
 * Copy pixels strictly within directly visible top-surface cells from the private overhead render.
 * Optional `details` collects seen cells and honest eye-visible under-cover floor cells
 * (rendered by observed block color, never leaking unseen rooftops/canopies from `source`).
 */
export function drawSeenSurface(ctx, source, spec, grid, eye, details = null) {
  const { minX, maxX, minZ, maxZ } = spec.bounds;
  const scale = spec.width / spec.span;
  const rayEye = eye;
  const maxRadius = Math.min(36, Math.max(32, spec.span * 0.5));
  const seenSet = details?.seenSet ?? null;
  const underCoverCells = details ? [] : null;
  let count = 0;

  if (!details?.preserveBackground) {
    ctx.fillStyle = '#101923';
    ctx.fillRect(0, 0, spec.width, spec.height);
  }
  ctx.save();
  ctx.beginPath();
  for (let x = Math.floor(Math.max(minX, eye.x - maxRadius)); x < Math.min(maxX, eye.x + maxRadius); x++) {
    for (let z = Math.floor(Math.max(minZ, eye.z - maxRadius)); z < Math.min(maxZ, eye.z + maxRadius); z++) {
      if (Math.hypot(x + 0.5 - eye.x, z + 0.5 - eye.z) > maxRadius) continue;
      if (details?.missing?.has(`${Math.floor(x/16)*16},${Math.floor(z/16)*16}`)) continue;
      const y = grid.top(x, z);
      // A swimmer can see the water interface from below. Draw its known
      // color only, never raise the eye above a bank or sample the overhead
      // image through water from below.
      if (finite(y) && y >= eye.y && y - eye.y <= 1 && grid.block?.(x, Math.floor(y - .01), z)?.name === 'water'
        && surfaceVisibleFromEye(grid, eye, x, y, z)) {
        const rect = cellPixelRect(x, z, minX, minZ, scale, spec.width, spec.height);
        if (rect) {
          const color = blockMapColor('water');
          ctx.fillStyle = color;
          ctx.fillRect(...rect);
          seenSet?.add(`${x},${z}`);
          if (details?.memory) rememberBevCell(details.memory, details.dimension, x, z, color, 'surface');
          count++;
        }
        continue;
      }
      if (finite(y) && y < rayEye.y) {
        if (!surfaceVisibleFromEye(grid, rayEye, x, y, z)) continue;
        const rect = cellPixelRect(x, z, minX, minZ, scale, spec.width, spec.height);
        if (!rect) continue;
        ctx.rect(rect[0], rect[1], rect[2], rect[3]);
        count++;
        seenSet?.add(`${x},${z}`);
        if (details?.memory) {
          const blk = grid.block?.(x, Math.floor(y - 0.01), z);
          rememberBevCell(details.memory, details.dimension, x, z, blockMapColor(blk?.name, 0), 'surface');
        }
        continue;
      }

      // Under tree canopy, indoor roof, or underwater: check if the eye-level cell is open
      // and a lower floor surface is directly visible from the eye. Shade by observed floor
      // block only — never copy overhead roof/canopy pixels from `source`.
      if (underCoverCells && typeof grid.block === 'function') {
        const eyeCellY = Math.floor(eye.y);
        const atEye = grid.block(x, eyeCellY, z);
        if (!atEye || !sightPassableBlock(atEye)) continue;
        const eyeInWater = grid.block(Math.floor(eye.x), eyeCellY, Math.floor(eye.z))?.name === 'water';
        for (let sy = eyeCellY - 1; sy >= eyeCellY - 16; sy--) {
          const blk = grid.block(x, sy, z);
          if (!blk) break;
          if (blk.name === 'water') {
            if (eyeInWater) continue;
            const waterTop = sy + 0.875;
            if (waterTop < eye.y && clearSight(grid, eye, { x: x + 0.5, y: waterTop + 0.05, z: z + 0.5 })) {
              underCoverCells.push({ x, z, y: waterTop, name: blk.name });
              seenSet?.add(`${x},${z}`);
            }
            break;
          }
          if (sightPassableBlock(blk)) continue;
          const height = blk.shapes?.length ? Math.max(...blk.shapes.map((s) => s[4])) : 1;
          const floorTop = sy + height;
          if (floorTop < eye.y && clearSight(grid, eye, { x: x + 0.5, y: floorTop + 0.05, z: z + 0.5 })) {
            underCoverCells.push({ x, z, y: floorTop, name: blk.name });
            seenSet?.add(`${x},${z}`);
          }
          break;
        }
      }
    }
  }
  if (count) {
    ctx.clip();
    ctx.drawImage(source, 0, 0, spec.width, spec.height);
  }
  ctx.restore();

  if (underCoverCells?.length) {
    ctx.save();
    for (const cell of underCoverCells) {
      const rect = cellPixelRect(cell.x, cell.z, minX, minZ, scale, spec.width, spec.height);
      if (!rect) continue;
      const shade = Math.max(-24, Math.min(18, Math.round((cell.y - eye.y) * 3)));
      const color = blockMapColor(cell.name, shade);
      ctx.fillStyle = color;
      ctx.fillRect(rect[0], rect[1], rect[2], rect[3]);
      if (details?.memory) rememberBevCell(details.memory, details.dimension, cell.x, cell.z, color, 'floor');
    }
    ctx.restore();
    if (details) details.underCoverCount = underCoverCells.length;
  }
  return count;
}

/**
 * Draw honest eye-observed vertical obstacle frontiers (rising shorelines, hills, cliffs,
 * walls, buildings, tree trunks) whose FRONT side-face is directly visible from the eye.
 * Never reveals hidden rooftops or rooms behind walls; occluded space stays dark.
 */
export function drawVisibleFrontiers(ctx, spec, grid, eye, seenSet = new Set(), { memory = null, dimension = null, missing = null } = {}) {
  if (!grid || typeof grid.block !== 'function') return 0;
  const { minX, maxX, minZ, maxZ } = spec.bounds;
  const scale = spec.width / spec.span;
  const rayEye = eye;
  const maxRadius = Math.min(36, Math.max(32, spec.span * 0.5));
  const sampleYs = [Math.floor(rayEye.y) + 0.35, Math.floor(rayEye.y) - 0.55, Math.floor(rayEye.y) + 1.45];
  let count = 0;

  ctx.save();
  for (let x = Math.floor(Math.max(minX, eye.x - maxRadius)); x < Math.min(maxX, eye.x + maxRadius); x++) {
    for (let z = Math.floor(Math.max(minZ, eye.z - maxRadius)); z < Math.min(maxZ, eye.z + maxRadius); z++) {
      if (seenSet.has(`${x},${z}`) || missing?.has(`${Math.floor(x/16)*16},${Math.floor(z/16)*16}`)) continue;
      const dx = x + 0.5 - eye.x;
      const dz = z + 0.5 - eye.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.7 || dist > maxRadius) continue;

      const hitX = Math.abs(dx) >= Math.abs(dz);
      const fx = hitX ? (dx > 0 ? x - 0.05 : x + 1.05) : x + 0.5;
      const fz = hitX ? z + 0.5 : (dz > 0 ? z - 0.05 : z + 1.05);

      let observedBlock = null;
      let observedY = rayEye.y;
      for (const ys of sampleYs) {
        const blk = grid.block(x, Math.floor(ys), z);
        if (!blk || sightPassableBlock(blk)) continue;
        if (clearSight(grid, rayEye, { x: fx, y: ys, z: fz })) {
          observedBlock = blk;
          observedY = ys;
          break;
        }
      }
      if (!observedBlock) continue;

      const rect = cellPixelRect(x, z, minX, minZ, scale, spec.width, spec.height);
      if (!rect) continue;
      const shade = observedY > rayEye.y + 0.8 ? 16 : 6;
      const color = blockMapColor(observedBlock.name, shade);
      ctx.fillStyle = color;
      ctx.fillRect(rect[0], rect[1], rect[2], rect[3]);
      // Crisp bright edge on the side facing the observer to distinguish rising barriers from flat ground.
      ctx.fillStyle = 'rgba(255, 255, 255, 0.32)';
      if (hitX) {
        ctx.fillRect(dx > 0 ? rect[0] : rect[0] + rect[2] - 1, rect[1], 1, rect[3]);
      } else {
        ctx.fillRect(rect[0], dz > 0 ? rect[1] : rect[1] + rect[3] - 1, rect[2], 1);
      }
      seenSet.add(`${x},${z}`);
      rememberBevCell(memory, dimension, x, z, color, 'frontier');
      count++;
    }
  }
  ctx.restore();
  return count;
}

/**
 * Render ONE composite robotics-style static local submap keyframe:
 * - Top bar: ground-truth ego state (XYZ, heading, biome, time/light, medium, vitals, gear, active goal)
 * - Left panel: North-up BEV orthographic terrain map with honest visible terrain + frontiers + session memory,
 *   distance rings (8/16/32m), compass chips, trail, FOV wedge, observed entities/boats/POIs, and goal vector
 * - Right 3x2 panel: wide-FOV fixed cardinal N/E/U/S/W/D eye-level perspective views with clearance + sector strips
 *
 * Strictly read-only: restores world camera, origin, fog, culling, and entities in finally.
 */
export function captureSubmap(world, input, { position, dimension, worldKey, worldRevision, grid, memory = null, selfId, width = SUBMAP_DEFAULT_WIDTH, height = SUBMAP_DEFAULT_HEIGHT, document }) {
  if (!world?.renderer || !world.sceneOrigin || !world.cameraWorldPos || !world.render || !position) {
    throw new Error('submap renderer unavailable');
  }
  const hud = input?.hud;
  if ((hud?.worldKey != null || hud?.worldRevision != null) &&
      (!worldKey || !Number.isSafeInteger(worldRevision) || hud.worldKey !== worldKey || hud.worldRevision !== worldRevision)) {
    throw new Error('submap world changed or unavailable; request a fresh capture');
  }
  const at = hud?.sampledAtPosition;
  const stale = at != null && (!Array.isArray(at) || at.length !== 3 || !at.every(finite) ||
    Math.hypot(at[0]-position.x, at[1]-position.y, at[2]-position.z) > 2);
  const spec = submapSpec(stale ? { ...input, hud: undefined, markers: [] } : input, position, width, height);
  const eyePoint = { x: position.x, y: position.y + spec.eyeHeight, z: position.z };
  if (!clearSight(grid, eyePoint, eyePoint)) throw new Error('submap eye blocked or unloaded');
  // Commit newly seen cells only after all six views and image encoding
  // succeed. A failed capture must not become a remembered observation.
  const historyTarget = memory;
  if (memory?.cells) memory = { dimension: memory.dimension, cells: new Map(memory.cells) };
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

    const history = drawBevBackgroundAndMemory(bevCtx, bevSpec, memory, dimension);
    const missing = new Set(coverage.missing.map(([x,z]) => `${x},${z}`));
    const surfaceDetails = { missing, preserveBackground: true, seenSet: new Set(), underCoverCount: 0, memory, dimension };
    const seenTopCells = drawSeenSurface(bevCtx, world.renderer.domElement, bevSpec, grid, eyePoint, surfaceDetails);
    const seenUnderCoverCells = surfaceDetails.underCoverCount;
    const seenFrontierCells = drawVisibleFrontiers(bevCtx, bevSpec, grid, eyePoint, surfaceDetails.seenSet, { memory, dimension, missing });

    for (const key of surfaceDetails.seenSet) history.delete(key);
    const memoryCells = history.size;
    const project = (pt) => overviewProject(pt, bevView.camera, origin, layout.bev.width, layout.bev.height);
    const pins = bevSpec.markers.map((pin, i) => overviewMarker(pin, i, project));
    const playerAt = [position.x, position.y, position.z];
    const player = { id: 'SELF', at: playerAt, ...project(playerAt) };
    drawRangeRingsAndCompass(bevCtx, bevSpec, player);
    drawTrailOnBev(bevCtx, project, player, spec.hud.trail);
    drawFacingConeOnBev(bevCtx, bevSpec, player, spec.hud);
    const labels = annotateOverview(bevCtx, bevSpec, project, coverage, pins, player, dimension, 'overview');
    drawFacingAndGoalOnBev(bevCtx, bevSpec, project, player, spec.hud);
    const reserved = player.inFrame ? [{ x: player.pixel[0] + 6, y: player.pixel[1] - 14, w: 145, h: 26 }] : [];
    // The host supplies observed entities only. A newly closed door or unloaded
    // chunk since that sample must not turn their markers into through-wall sight.
    const visibleEntities = spec.hud.entities.filter(({at:[x,y,z],kind}) =>
      !missing.has(`${Math.floor(x/16)*16},${Math.floor(z/16)*16}`) &&
      (kind === 'boat' ? [.25,.5] : [.25,.8,1.4]).some(dy => clearSight(grid,eyePoint,{x,y:y+dy,z})));
    drawObservedEntitiesOnBev(bevCtx, bevSpec, project, visibleEntities, reserved);
    drawBevLegendStrip(bevCtx, bevSpec, coverage, { top: seenTopCells, underCover: seenUnderCoverCells, frontier: seenFrontierCells, memory: memoryCells });
    ctx.drawImage(bevLayer, layout.bev.x, layout.bev.y);

    // 2) Right 3x2 wide-FOV fixed-cardinal perspective panels (keep nearby mobs/players/boats visible; hide only self)
    for (const [obj, visible] of visibility) if (!own.has(obj)) obj.visible = visible;
    activeOrthoCamera = null;
    if (world.scene) world.scene.fog = old.fog;
    const eye = [position.x, position.y + spec.eyeHeight, position.z];
    const pitchRad = (spec.pitchDeg * Math.PI) / 180;
    const lookDist = 16;
    const lookDy = Math.tan(pitchRad) * lookDist;
    origin.update(...eye);

    const cardinals = [];
    for (const tile of layout.tiles) {
      // Wide horizontal coverage so adjacent N/E/S/W faces overlap generously across NE/SE/SW/NW diagonals.
      const aspect = tile.width / tile.height;
      const angles = submapTileFov(tile, spec.fov);
      const tileFov = angles.verticalFov;
      cardinals.push({ id: tile.id, label: tile.label, ...angles,
        viewport: { x: tile.x, y: tile.y, width: tile.width, height: tile.height } });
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

      drawPanelReticle(ctx, tile);

      // Subtle quadrant border and crisp cardinal HUD badge
      const isFacing = facingCardinal === tile.id;
      ctx.save();
      ctx.strokeStyle = isFacing ? tile.color : 'rgba(255,255,255,0.24)';
      ctx.lineWidth = isFacing ? 2.5 : 1;
      ctx.strokeRect(tile.x + 1, tile.y + 1, tile.width - 2, tile.height - 2);
      ctx.restore();

      const clearance = spec.hud.clearances[tile.id];
      const badge = `${tile.label}${isFacing ? ' ▲面朝' : ''}${clearance ? ' · ' + clearance : ''}`;
      drawBadge(ctx, badge, tile.x + 5, tile.y + 5, tile.color, 'rgba(7,16,24,0.88)', tile.width - 10, 12);

      const sector = spec.hud.sectors[tile.id];
      if (sector) {
        drawBadge(ctx, sector, tile.x + 5, tile.y + tile.height - 22, '#e8f6ff', 'rgba(7,16,24,0.86)', tile.width - 10, 11);
      }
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
      fov: spec.fov,
      effectiveHorizontalFov: Math.round(Math.min(...cardinals.filter(t => !['up', 'down'].includes(t.id)).map(t => t.horizontalFov))),
      ...(worldKey && Number.isSafeInteger(worldRevision) ? { worldKey, worldRevision } : {}),
      grid: bevSpec.grid,
      north: '-Z',
      right: '+X',
      bounds: bevSpec.bounds,
      coverage: { meshed: coverage.meshed, total: coverage.total },
      player: { at: playerAt, pixel: [player.pixel[0] + layout.bev.x, player.pixel[1] + layout.bev.y], inFrame: player.inFrame },
      facingCardinal,
      cardinals,
      labels,
      source: 'client-loaded-world',
      layers: 'seen-top-surfaces-and-eye-views',
      eye,
      ...(stale ? { hudRejected: 'position' } : {}),
      observedEntityMarkers: visibleEntities.length,
      seenTopCells,
      seenUnderCoverCells,
      seenFrontierCells,
      memoryCells,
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

  const png = canvas.toDataURL('image/png');
  if (historyTarget?.cells) Object.assign(historyTarget, memory);
  return { png, metadata };
}
