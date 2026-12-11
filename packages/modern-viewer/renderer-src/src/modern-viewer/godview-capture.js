import { Color, Fog, PerspectiveCamera, Vector3 } from 'three';
import { overviewCamera, overviewCoverage, overviewProject } from './overview-capture.js';
import { createBlueprintPreviewScene, createRehearsalPhaseScene } from './blueprint-3d-preview.js';
import { syncFoliageTileMask } from './room-visibility.js';

export const GODVIEW_SCHEMA = 'mc-godview/v1';
export const GODVIEW_DEFAULT_WIDTH = 1280;
export const GODVIEW_DEFAULT_HEIGHT = 720;
export const GODVIEW_DEFAULT_FOV = 52;
export const GODVIEW_DEFAULT_ELEVATION_DEG = 24;
export const GODVIEW_DEFAULT_AZIMUTH_DEG = 45;
export const GODVIEW_DEFAULT_SPAN = 12;
export const GODVIEW_DEFAULT_HEIGHT_SPAN = 10;

export const GODVIEW_CORNERS = Object.freeze([
  { id: 'se', label: '东南 SE', azimuthDeg: 45, accent: '#6de6ff' },
  { id: 'sw', label: '西南 SW', azimuthDeg: -45, accent: '#ffd166' },
  { id: 'nw', label: '西北 NW', azimuthDeg: -135, accent: '#8ef5b8' },
  { id: 'ne', label: '东北 NE', azimuthDeg: 135, accent: '#c9a6ff' },
]);

export const GODVIEW_COMPARE_ANGLES = Object.freeze([
  { id: 'se', label: '东南 SE', azimuthDeg: 45 },
  { id: 'nw', label: '西北 NW', azimuthDeg: -135 },
]);

function normalizeBlueprintPreview(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('godview blueprintPreview must be an object');
  if (!tuple(raw.anchor, 3)) throw new Error('godview blueprintPreview.anchor must be [x,y,z]');
  if (!Array.isArray(raw.size) || raw.size.length !== 3 || !raw.size.every((n) => Number.isInteger(n) && n >= 1 && n <= 64)) {
    throw new Error('godview blueprintPreview.size must be [1..64, 1..64, 1..64]');
  }
  if (!Array.isArray(raw.palette) || raw.palette.length === 0 || raw.palette.length > 512 || !raw.palette.every((s) => typeof s === 'string')) {
    throw new Error('godview blueprintPreview.palette must be a bounded string array');
  }
  if (!Array.isArray(raw.voxels) || raw.voxels.length % 4 !== 0 || raw.voxels.length > 48000) {
    throw new Error('godview blueprintPreview.voxels must be flat [x,y,z,paletteIdx,...] <= 12000 blocks');
  }
  return {
    name: cleanText(raw.name, 40) || '蓝图',
    anchor: [raw.anchor[0], raw.anchor[1], raw.anchor[2]],
    size: [raw.size[0], raw.size[1], raw.size[2]],
    palette: raw.palette.slice(),
    voxels: raw.voxels.slice(),
  };
}

function normalizeRehearsal(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('godview rehearsal must be an object');
  if (raw.schema !== 'mc-rehearsal/v1') throw new Error('godview rehearsal.schema must be mc-rehearsal/v1');
  if (!tuple(raw.anchor, 3)) throw new Error('godview rehearsal.anchor must be [x,y,z]');
  if (!Array.isArray(raw.size) || raw.size.length !== 3 || !raw.size.every((n) => Number.isInteger(n) && n >= 1 && n <= 64)) {
    throw new Error('godview rehearsal.size must be [1..64, 1..64, 1..64]');
  }
  if (!Array.isArray(raw.palette) || raw.palette.length > 512) {
    throw new Error('godview rehearsal.palette must be a bounded string array');
  }
  const numArr = (v, max) => (Array.isArray(v) && v.length <= max && v.every((n) => typeof n === 'number' && Number.isFinite(n)) ? v.slice() : []);
  const m = raw.metrics && typeof raw.metrics === 'object' ? raw.metrics : {};
  return {
    schema: 'mc-rehearsal/v1',
    key: cleanText(raw.key, 48) || 'blueprint',
    name: cleanText(raw.name, 40) || '施工预演',
    anchor: [raw.anchor[0], raw.anchor[1], raw.anchor[2]],
    size: [raw.size[0], raw.size[1], raw.size[2]],
    ok: raw.ok === true,
    palette: raw.palette.map((s) => String(s)),
    clearVoxels: numArr(raw.clearVoxels, 36000),
    foundationVoxels: numArr(raw.foundationVoxels, 24000),
    blueprintVoxels: numArr(raw.blueprintVoxels, 48000),
    scaffoldVoxels: numArr(raw.scaffoldVoxels, 18000),
    issueVoxels: numArr(raw.issueVoxels, 6000),
    pathPoints: numArr(raw.pathPoints, 6000),
    midBuildIndex: Number.isFinite(raw.midBuildIndex) ? Math.max(0, Math.floor(raw.midBuildIndex)) : 0,
    timeline: Array.isArray(raw.timeline) ? raw.timeline.slice(0, 4000) : [],
    metrics: {
      clearCount: Number(m.clearCount) || 0,
      voidMoundCount: Number(m.voidMoundCount) || 0,
      oldScaffoldCount: Number(m.oldScaffoldCount) || 0,
      foundationCount: Number(m.foundationCount) || 0,
      alreadyMatchedCount: Number(m.alreadyMatchedCount) || 0,
      buildTargetCount: Number(m.buildTargetCount) || 0,
      builtCount: Number(m.builtCount) || 0,
      peakScaffolds: Number(m.peakScaffolds) || 0,
      totalScaffoldsPlaced: Number(m.totalScaffoldsPlaced) || 0,
      tornDownScaffolds: Number(m.tornDownScaffolds) || 0,
      leftoverScaffolds: Number(m.leftoverScaffolds) || 0,
      unreachableCount: Number(m.unreachableCount) || 0,
      selfEncloseAvoided: Number(m.selfEncloseAvoided) || 0,
      simMs: Number(m.simMs) || 0,
    },
    summary: cleanText(raw.summary, 240),
  };
}

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const coord = (v) => finite(v) && Math.abs(v) <= 30_000_000;
const tuple = (v, n) => Array.isArray(v) && v.length === n && v.every(coord);
const cleanText = (v, max = 48) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');

/** Compute camera world position orbiting `center` at azimuthDeg (0=+Z south, +90=+X east) and elevationDeg above horizon. */
export function godViewCameraPosition(center, distance, azimuthDeg, elevationDeg) {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  const horiz = distance * Math.cos(el);
  return [
    center[0] + Math.sin(az) * horiz,
    center[1] + Math.sin(el) * distance,
    center[2] + Math.cos(az) * horiz,
  ];
}

/** Auto-compute tight close-up framing distance for a 3D bounding box [sx, sy, sz] at vertical fovDeg, aspect & elevation. */
export function godViewFitDistance(
  size,
  fovDeg = GODVIEW_DEFAULT_FOV,
  aspect = 16 / 9,
  margin = 0.4,
  elevationDeg = GODVIEW_DEFAULT_ELEVATION_DEG,
  azimuthDeg = 45,
) {
  const rx = Math.max(1, size[0]) / 2 + margin;
  const ry = Math.max(1, size[1]) / 2 + margin * 0.6;
  const rz = Math.max(1, size[2]) / 2 + margin;
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (Math.max(8, Math.min(86, elevationDeg)) * Math.PI) / 180;
  const cosA = Math.abs(Math.cos(az));
  const sinA = Math.abs(Math.sin(az));
  const cosE = Math.cos(el);
  const sinE = Math.sin(el);
  const projX = rx * cosA + rz * sinA;
  const projD = rx * sinA + rz * cosA;
  const projY = ry * cosE + projD * sinE;
  // Front-most box corner approaches the camera; compensate lightly so corners stay comfortably inside frame.
  const frontShift = (projD * cosE + ry * sinE) * 0.28;
  const vFov = (Math.max(20, Math.min(110, fovDeg)) * Math.PI) / 180;
  const tanV = Math.tan(vFov / 2);
  const tanH = tanV * Math.max(0.5, aspect);
  // Target ~84% vertical / ~86% horizontal frame fill so the building dominates cleanly for VLM & viewers.
  const distY = projY / (tanV * 0.84) + frontShift;
  const distX = projX / (tanH * 0.86) + frontShift;
  const raw = Math.max(distY, distX);
  return Math.max(6, Math.min(64, Math.round(raw * 10) / 10));
}

export function godViewSpec(input = {}, position, width = GODVIEW_DEFAULT_WIDTH, height = GODVIEW_DEFAULT_HEIGHT) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('godview must be an object');
  const allowedKeys = new Set([
    'target', 'bounds', 'cameraAt', 'label', 'layout', 'azimuthDeg', 'elevationDeg',
    'distance', 'fov', 'showBounds', 'showPlayer', 'focusFade', 'foliageFade', 'isolate', 'isolateMargin',
    'span', 'width', 'height', 'dimension', 'blueprintPreview', 'rehearsal',
  ]);
  if (Object.keys(input).some((k) => !allowedKeys.has(k))) throw new Error('unknown godview field');

  const blueprintPreview = normalizeBlueprintPreview(input.blueprintPreview);
  const rehearsal = normalizeRehearsal(input.rehearsal);

  const outWidth = input.width === undefined ? width : input.width;
  const outHeight = input.height === undefined ? height : input.height;
  if (!Number.isInteger(outWidth) || outWidth < 640 || outWidth > 1920 || !Number.isInteger(outHeight) || outHeight < 360 || outHeight > 1080) {
    throw new Error('invalid godview image size');
  }

  let cameraAt = null;
  if (input.cameraAt !== undefined) {
    if (!tuple(input.cameraAt, 3)) throw new Error('godview cameraAt must be finite [x,y,z]');
    cameraAt = [input.cameraAt[0], input.cameraAt[1], input.cameraAt[2]];
  }

  let layout = input.layout === undefined ? (rehearsal ? 'rehearse' : cameraAt ? 'hero' : blueprintPreview ? 'compare' : 'quad') : input.layout;
  if (!['quad', 'hero', 'iso_top', 'compare', 'rehearse'].includes(layout)) throw new Error('godview layout must be quad, hero, iso_top, compare or rehearse');
  if (layout === 'compare' && !blueprintPreview) layout = cameraAt ? 'hero' : 'quad';
  if (layout === 'rehearse' && !rehearsal) layout = blueprintPreview ? 'compare' : cameraAt ? 'hero' : 'quad';

  const fov = input.fov === undefined ? (cameraAt ? 56 : GODVIEW_DEFAULT_FOV) : input.fov;
  if (!finite(fov) || fov < 25 || fov > 95) throw new Error('godview fov must be 25..95');

  let elevationDeg = input.elevationDeg === undefined ? GODVIEW_DEFAULT_ELEVATION_DEG : input.elevationDeg;
  if (!cameraAt && (!finite(elevationDeg) || elevationDeg < 8 || elevationDeg > 86)) {
    throw new Error('godview elevationDeg must be 8..86');
  }
  if (cameraAt && (!finite(elevationDeg) || elevationDeg < -85 || elevationDeg > 89)) {
    throw new Error('godview elevationDeg must be -85..89');
  }

  let azimuthDeg = input.azimuthDeg === undefined ? GODVIEW_DEFAULT_AZIMUTH_DEG : input.azimuthDeg;
  if (!finite(azimuthDeg) || Math.abs(azimuthDeg) > 3600) throw new Error('godview azimuthDeg must be finite');

  let bounds = null;
  let explicitBounds = false;
  if (input.bounds !== undefined) {
    if (!tuple(input.bounds, 6)) throw new Error('godview bounds must be [minX,minY,minZ,maxX,maxY,maxZ]');
    const [x0, y0, z0, x1, y1, z1] = input.bounds;
    if (x1 < x0 || y1 < y0 || z1 < z0 || x1 - x0 > 256 || y1 - y0 > 256 || z1 - z0 > 256) {
      throw new Error('godview bounds must have non-negative extents <= 256');
    }
    bounds = [x0, y0, z0, x1, y1, z1];
    explicitBounds = true;
  } else if (rehearsal) {
    const [ax, ay, az] = rehearsal.anchor;
    const [rsx, rsy, rsz] = rehearsal.size;
    bounds = [ax, ay, az, ax + rsx - 1, ay + rsy - 1, az + rsz - 1];
    explicitBounds = true;
  }

  let center;
  let size;
  if (bounds) {
    size = [bounds[3] - bounds[0] + 1, bounds[4] - bounds[1] + 1, bounds[5] - bounds[2] + 1];
    center = [
      (bounds[0] + bounds[3] + 1) / 2,
      (bounds[1] + bounds[4] + 1) / 2,
      (bounds[2] + bounds[5] + 1) / 2,
    ];
  } else {
    const anchor = input.target !== undefined ? input.target : [position?.x, position?.y, position?.z];
    if (!tuple(anchor, 3)) throw new Error('godview target requires finite [x,y,z]');
    const span = input.span === undefined ? GODVIEW_DEFAULT_SPAN : input.span;
    if (!finite(span) || span < 6 || span > 96) throw new Error('godview span must be 6..96');
    const half = Math.floor(span / 2);
    const minY = Math.floor(anchor[1]) - 2;
    const maxY = minY + GODVIEW_DEFAULT_HEIGHT_SPAN - 1;
    bounds = [
      Math.floor(anchor[0]) - half,
      minY,
      Math.floor(anchor[2]) - half,
      Math.floor(anchor[0]) + half,
      maxY,
      Math.floor(anchor[2]) + half,
    ];
    size = [bounds[3] - bounds[0] + 1, bounds[4] - bounds[1] + 1, bounds[5] - bounds[2] + 1];
    center = cameraAt && input.target !== undefined
      ? [anchor[0], anchor[1], anchor[2]]
      : [anchor[0], anchor[1] + 2.2, anchor[2]];
  }

  let distance = input.distance === undefined ? null : input.distance;
  if (cameraAt) {
    const dx = cameraAt[0] - center[0];
    const dy = cameraAt[1] - center[1];
    const dz = cameraAt[2] - center[2];
    const droneDist = Math.hypot(dx, dy, dz);
    if (droneDist < 1.5 || droneDist > 128) {
      throw new Error('godview cameraAt distance to target must be 1.5..128');
    }
    azimuthDeg = Math.round(((Math.atan2(dx, dz) * 180) / Math.PI) * 10) / 10;
    elevationDeg = Math.round(((Math.atan2(dy, Math.max(1e-4, Math.hypot(dx, dz))) * 180) / Math.PI) * 10) / 10;
    distance = Math.round(droneDist * 10) / 10;
  } else if (distance !== null && (!finite(distance) || distance < 4 || distance > 96)) {
    throw new Error('godview distance must be 4..96');
  }

  const focusFade = input.focusFade === undefined ? !cameraAt : input.focusFade === true;
  let isolate = input.isolate;
  if (isolate === undefined) {
    isolate = focusFade && (explicitBounds || Boolean(blueprintPreview)) ? 'cutout' : 'off';
  } else if (!['cutout', 'ghost', 'off'].includes(isolate)) {
    throw new Error('godview isolate must be cutout, ghost or off');
  }
  const isolateMargin = input.isolateMargin === undefined ? 3 : input.isolateMargin;
  if (!finite(isolateMargin) || isolateMargin < 0 || isolateMargin > 16) {
    throw new Error('godview isolateMargin must be 0..16');
  }

  return {
    layout,
    label: cleanText(input.label, 40) || (cameraAt ? '无人机侦察' : explicitBounds ? '建筑近景' : '周边近景'),
    bounds,
    explicitBounds,
    cameraAt,
    cameraMode: cameraAt ? 'drone' : 'orbit',
    center,
    size,
    fov,
    elevationDeg,
    azimuthDeg,
    distance,
    showBounds: input.showBounds === undefined ? explicitBounds : input.showBounds === true,
    showPlayer: input.showPlayer !== false,
    focusFade,
    foliageFade: input.foliageFade !== false,
    isolate,
    isolateMargin,
    blueprintPreview,
    rehearsal,
    dimension: typeof input.dimension === 'string' && input.dimension.trim() ? cleanText(input.dimension, 48) : null,
    width: outWidth,
    height: outHeight,
  };
}

export function godViewPanels(spec) {
  const headerH = 34;
  const gap = 4;
  const bodyY = headerH;
  const bodyH = spec.height - headerH;

  if (spec.layout === 'rehearse' && spec.rehearsal) {
    const halfW = Math.floor((spec.width - gap) / 2);
    const rightW = spec.width - halfW - gap;
    const halfH = Math.floor((bodyH - gap) / 2);
    const bottomH = bodyH - halfH - gap;
    const m = spec.rehearsal.metrics;
    const az = spec.azimuthDeg ?? 45;
    const el = Math.max(22, Math.min(40, spec.elevationDeg || 28));
    const voidNote = m.voidMoundCount > 0 ? `(含${m.voidMoundCount}土堆)` : '';
    return {
      header: { x: 0, y: 0, width: spec.width, height: headerH },
      panels: [
        {
          id: 'rehearse_clear',
          angleKey: 'rehearse_se',
          source: 'rehearsal',
          rehearsalPhase: 'clear',
          kind: 'perspective',
          label: `① 清场诊断 · 待清 ${m.clearCount} 格${voidNote}${m.unreachableCount > 0 ? ` · 风险 ${m.unreachableCount}` : ''}`,
          accent: '#ff6b7a',
          azimuthDeg: az,
          elevationDeg: el,
          viewport: { x: 0, y: bodyY, width: halfW, height: halfH },
        },
        {
          id: 'rehearse_foundation',
          angleKey: 'rehearse_se',
          source: 'rehearsal',
          rehearsalPhase: 'foundation',
          kind: 'perspective',
          label: `② 清场托底 · 净台与地基补洞 ${m.foundationCount} 格`,
          accent: '#ffd166',
          azimuthDeg: az,
          elevationDeg: el,
          viewport: { x: halfW + gap, y: bodyY, width: rightW, height: halfH },
        },
        {
          id: 'rehearse_mid',
          angleKey: 'rehearse_se',
          source: 'rehearsal',
          rehearsalPhase: 'mid_build',
          kind: 'perspective',
          label: `③ 中段施工 · 外挂脚手架(蓝) 峰值 ${m.peakScaffolds} 格 + 路径(黄)`,
          accent: '#38bdf8',
          azimuthDeg: az,
          elevationDeg: el,
          viewport: { x: 0, y: bodyY + halfH + gap, width: halfW, height: bottomH },
        },
        {
          id: 'rehearse_done',
          angleKey: 'rehearse_se',
          source: 'rehearsal',
          rehearsalPhase: 'finished',
          kind: 'perspective',
          label: `④ 拆架完工 ${m.builtCount}/${m.buildTargetCount} · 拆架 ${m.tornDownScaffolds}/${m.totalScaffoldsPlaced} · 残留 ${m.leftoverScaffolds}`,
          accent: m.leftoverScaffolds === 0 && spec.rehearsal.ok ? '#5ef2a8' : '#ff6b7a',
          azimuthDeg: az,
          elevationDeg: el,
          viewport: { x: halfW + gap, y: bodyY + halfH + gap, width: rightW, height: bottomH },
        },
      ],
    };
  }

  if (spec.layout === 'compare' && spec.blueprintPreview) {
    const halfW = Math.floor((spec.width - gap) / 2);
    const rightW = spec.width - halfW - gap;
    if (spec.cameraAt) {
      const angleLabel = `机位(${Math.round(spec.cameraAt[0])},${Math.round(spec.cameraAt[1])},${Math.round(spec.cameraAt[2])})`;
      return {
        header: { x: 0, y: 0, width: spec.width, height: headerH },
        dividerX: halfW + Math.floor(gap / 2),
        panels: [
          {
            id: 'hero_design',
            angleKey: 'hero',
            source: 'blueprint',
            kind: 'perspective',
            label: `蓝图设计 · ${angleLabel}`,
            accent: '#6de6ff',
            azimuthDeg: spec.azimuthDeg,
            elevationDeg: spec.elevationDeg,
            viewport: { x: 0, y: bodyY, width: halfW, height: bodyH },
          },
          {
            id: 'hero_actual',
            angleKey: 'hero',
            source: 'world',
            kind: 'perspective',
            label: `现场实景 · ${angleLabel}`,
            accent: '#8ef5b8',
            azimuthDeg: spec.azimuthDeg,
            elevationDeg: spec.elevationDeg,
            viewport: { x: halfW + gap, y: bodyY, width: rightW, height: bodyH },
          },
        ],
      };
    }
    const halfH = Math.floor((bodyH - gap) / 2);
    const bottomH = bodyH - halfH - gap;
    const rows = [
      { y: bodyY, h: halfH, angle: GODVIEW_COMPARE_ANGLES[0] },
      { y: bodyY + halfH + gap, h: bottomH, angle: GODVIEW_COMPARE_ANGLES[1] },
    ];
    const elText = `俯角 ${Math.round(spec.elevationDeg)}°`;
    const panels = [];
    for (const row of rows) {
      panels.push(
        {
          id: `${row.angle.id}_design`,
          angleKey: row.angle.id,
          source: 'blueprint',
          kind: 'perspective',
          label: `蓝图设计 · ${row.angle.label} · ${elText}`,
          accent: '#6de6ff',
          azimuthDeg: row.angle.azimuthDeg,
          elevationDeg: spec.elevationDeg,
          viewport: { x: 0, y: row.y, width: halfW, height: row.h },
        },
        {
          id: `${row.angle.id}_actual`,
          angleKey: row.angle.id,
          source: 'world',
          kind: 'perspective',
          label: `现场实景 · ${row.angle.label} · ${elText}`,
          accent: '#8ef5b8',
          azimuthDeg: row.angle.azimuthDeg,
          elevationDeg: spec.elevationDeg,
          viewport: { x: halfW + gap, y: row.y, width: rightW, height: row.h },
        },
      );
    }
    return {
      header: { x: 0, y: 0, width: spec.width, height: headerH },
      dividerX: halfW + Math.floor(gap / 2),
      panels,
    };
  }

  if (spec.layout === 'hero') {
    const label = spec.cameraAt
      ? `无人机直拍 · 机位(${Math.round(spec.cameraAt[0])},${Math.round(spec.cameraAt[1])},${Math.round(spec.cameraAt[2])}) → 目标(${Math.round(spec.center[0])},${Math.round(spec.center[1])},${Math.round(spec.center[2])}) · ${spec.distance}格 · FOV ${Math.round(spec.fov)}°`
      : `航拍全景 · ${Math.round(((spec.azimuthDeg % 360) + 360) % 360)}° / 俯角 ${Math.round(spec.elevationDeg)}°`;
    return {
      header: { x: 0, y: 0, width: spec.width, height: headerH },
      panels: [{
        id: 'hero',
        kind: 'perspective',
        label,
        accent: '#6de6ff',
        azimuthDeg: spec.azimuthDeg,
        elevationDeg: spec.elevationDeg,
        viewport: { x: 0, y: bodyY, width: spec.width, height: bodyH },
      }],
    };
  }

  const halfW = Math.floor((spec.width - gap) / 2);
  const rightW = spec.width - halfW - gap;
  const halfH = Math.floor((bodyH - gap) / 2);
  const bottomH = bodyH - halfH - gap;
  const rects = [
    { x: 0, y: bodyY, width: halfW, height: halfH },
    { x: halfW + gap, y: bodyY, width: rightW, height: halfH },
    { x: 0, y: bodyY + halfH + gap, width: halfW, height: bottomH },
    { x: halfW + gap, y: bodyY + halfH + gap, width: rightW, height: bottomH },
  ];

  const panels = GODVIEW_CORNERS.map((corner, idx) => {
    if (spec.layout === 'iso_top' && idx === 3) {
      return {
        id: 'top',
        kind: 'ortho_top',
        label: '正顶俯瞰 · 北(-Z) ↑',
        accent: '#c9a6ff',
        azimuthDeg: 0,
        elevationDeg: 90,
        viewport: rects[idx],
      };
    }
    return {
      id: corner.id,
      kind: 'perspective',
      label: `${corner.label} · 俯角 ${Math.round(spec.elevationDeg)}°`,
      accent: corner.accent,
      azimuthDeg: corner.azimuthDeg,
      elevationDeg: spec.elevationDeg,
      viewport: rects[idx],
    };
  });

  return {
    header: { x: 0, y: 0, width: spec.width, height: headerH },
    panels,
  };
}

function drawBadge(ctx, text, x, y, color = '#eefaff', bg = 'rgba(8,18,26,0.86)', maxW = 500, fontPx = 13) {
  ctx.save();
  ctx.font = `700 ${fontPx}px "Segoe UI", "Microsoft YaHei", sans-serif`;
  ctx.textBaseline = 'middle';
  let display = text;
  while (ctx.measureText(display).width + 14 > maxW && display.length > 2) {
    display = `${display.slice(0, -2)}…`;
  }
  const w = Math.min(maxW, Math.ceil(ctx.measureText(display).width + 14));
  const h = fontPx + 10;
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = 'rgba(130, 210, 235, 0.28)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  ctx.fillStyle = color;
  ctx.fillText(display, x + 7, y + h / 2 + 0.5);
  ctx.restore();
}

function projectToTile(point, camera, origin, viewport) {
  const v = new Vector3(
    origin.toSceneX(point[0]),
    origin.toSceneY(point[1]),
    origin.toSceneZ(point[2]),
  ).project(camera);
  return {
    x: viewport.x + ((v.x + 1) * viewport.width) / 2,
    y: viewport.y + ((1 - v.y) * viewport.height) / 2,
    inFront: v.z >= -1 && v.z <= 1,
    inFrame: v.x >= -1 && v.x <= 1 && v.y >= -1 && v.y <= 1 && v.z >= -1 && v.z <= 1,
  };
}

function drawWireframeBounds(ctx, bounds, camera, origin, viewport) {
  const [x0, y0, z0, x1Raw, y1Raw, z1Raw] = bounds;
  const x1 = x1Raw + 1;
  const y1 = y1Raw + 1;
  const z1 = z1Raw + 1;
  const corners = [
    [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1],
    [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1],
  ].map((pt) => projectToTile(pt, camera, origin, viewport));

  const baseEdges = [[0, 1], [1, 2], [2, 3], [3, 0]];
  const upperEdges = [[4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];

  ctx.save();
  ctx.beginPath();
  ctx.rect(viewport.x, viewport.y, viewport.width, viewport.height);
  ctx.clip();

  // Upper wireframe (subtle cyan so architectural facades, windows, and rooflines stay completely readable)
  ctx.strokeStyle = 'rgba(109, 230, 255, 0.36)';
  ctx.lineWidth = 1.0;
  ctx.setLineDash([4, 4]);
  for (const [a, b] of upperEdges) {
    if (!corners[a].inFront || !corners[b].inFront) continue;
    ctx.beginPath();
    ctx.moveTo(corners[a].x, corners[a].y);
    ctx.lineTo(corners[b].x, corners[b].y);
    ctx.stroke();
  }

  // Ground foundation outline (warm gold, crisp & thin) — highlights foundation alignment & overhangs
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(255, 209, 102, 0.78)';
  ctx.lineWidth = 1.6;
  for (const [a, b] of baseEdges) {
    if (!corners[a].inFront || !corners[b].inFront) continue;
    ctx.beginPath();
    ctx.moveTo(corners[a].x, corners[a].y);
    ctx.lineTo(corners[b].x, corners[b].y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPlayerPin(ctx, position, camera, origin, viewport) {
  const projected = projectToTile([position.x, position.y + 1.85, position.z], camera, origin, viewport);
  if (!projected.inFrame) return projected;
  ctx.save();
  ctx.beginPath();
  ctx.arc(projected.x, projected.y, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = '#5df2e2';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#07141d';
  ctx.stroke();
  ctx.restore();
  return projected;
}

function drawCompassArrow(ctx, azimuthDeg, viewport) {
  // Show which direction is North (-Z) on screen for this perspective camera.
  const cx = viewport.x + viewport.width - 26;
  const cy = viewport.y + 26;
  const rad = (azimuthDeg * Math.PI) / 180;
  // Camera looks from (+sin(az), +cos(az)) toward origin. Screen-up projects roughly to (-sin(az), -cos(az)),
  // so North (0, -1) rotates by -az around screen center.
  const nx = -Math.sin(rad);
  const ny = -Math.cos(rad);
  ctx.save();
  ctx.fillStyle = 'rgba(8, 18, 26, 0.78)';
  ctx.beginPath();
  ctx.arc(cx, cy, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(130, 210, 235, 0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.strokeStyle = '#ff7b89';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + nx * 12, cy + ny * 12);
  ctx.stroke();
  ctx.fillStyle = '#ff9ba6';
  ctx.font = 'bold 10px "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('N', cx + nx * 13, cy + ny * 13);
  ctx.restore();
}

function drawHeader(ctx, header, spec, coverage, position, dimension) {
  ctx.save();
  ctx.fillStyle = '#0d1924';
  ctx.fillRect(header.x, header.y, header.width, header.height);
  ctx.strokeStyle = 'rgba(109, 230, 255, 0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, header.height - 0.5);
  ctx.lineTo(header.width, header.height - 0.5);
  ctx.stroke();

  const dimLabel = ({ overworld: '主世界', the_nether: '下界', the_end: '末地' })[
    String(dimension ?? '').replace(/^minecraft:/, '')
  ] ?? (dimension || '未知维度');
  const [x0, y0, z0, x1, y1, z1] = spec.bounds;
  const [sx, sy, sz] = spec.size;
  const filterTag = spec.isolate === 'cutout'
    ? '周边遮挡已裁切'
    : spec.isolate === 'ghost'
      ? '周边遮挡已透视'
      : spec.foliageFade
        ? '前景树叶已透视'
        : '';
  const leftText = spec.layout === 'rehearse' && spec.rehearsal
    ? `虚拟空间施工预演 · ${spec.rehearsal.name || spec.label}  [${x0},${y0},${z0}]..[${x1},${y1},${z1}] (${sx}×${sy}×${sz})  ${spec.rehearsal.ok ? '✓ 预演通过' : '⚠ 检出风险'} · ${spec.rehearsal.metrics.simMs}ms`
    : spec.layout === 'compare' && spec.blueprintPreview
    ? `设计对比 · ${spec.label}  [${x0},${y0},${z0}]..[${x1},${y1},${z1}] (${sx}×${sy}×${sz})  左=蓝图3D设计 | 右=同机位实景${filterTag ? ` (${filterTag})` : ''}`
    : spec.cameraAt
      ? `无人机视角 · ${spec.label}  目标(${Math.round(spec.center[0])},${Math.round(spec.center[1])},${Math.round(spec.center[2])}) · 机位(${Math.round(spec.cameraAt[0])},${Math.round(spec.cameraAt[1])},${Math.round(spec.cameraAt[2])})${filterTag ? ` · ${filterTag}` : ''}`
      : `上帝视角 · ${spec.label}  [${x0},${y0},${z0}]..[${x1},${y1},${z1}] (${sx}×${sy}×${sz})${filterTag ? ` · ${filterTag}` : ''}`;
  const rightText = `${dimLabel} · 玩家(${Math.round(position.x)},${Math.round(position.y)},${Math.round(position.z)}) · 已加载区块 ${coverage.meshed}/${coverage.total} · 纯客户端WebGL`;

  ctx.font = '700 14px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#e8f8ff';
  ctx.fillText(leftText, 12, header.height / 2 + 0.5);

  ctx.font = '600 12px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillStyle = '#9ec6d8';
  const rw = ctx.measureText(rightText).width;
  if (rw + 24 < header.width - ctx.measureText(leftText).width - 24) {
    ctx.fillText(rightText, header.width - rw - 12, header.height / 2 + 0.5);
  }
  ctx.restore();
}

/**
 * Pure client-side 3D Architectural God-View capture from already-loaded chunks.
 * Renders 1 (hero) or 4 (quad / iso_top) elevated 3D viewpoints synchronously without
 * moving the player or requiring any server permission, then restores renderer state.
 */
export function captureGodView(world, input = {}, { position, dimension, width = GODVIEW_DEFAULT_WIDTH, height = GODVIEW_DEFAULT_HEIGHT, document, cutawayUniforms = null, ensureCutawayMaterials = null }) {
  if (!world?.renderer || !world.sceneOrigin || !world.cameraWorldPos || !world.render || !position) {
    throw new Error('godview renderer unavailable');
  }
  const spec = godViewSpec(input, position, width, height);
  const { header, panels, dividerX } = godViewPanels(spec);
  const footprintBounds = {
    minX: spec.bounds[0] - 4,
    maxX: spec.bounds[3] + 5,
    minZ: spec.bounds[2] - 4,
    maxZ: spec.bounds[5] + 5,
  };
  const coverage = overviewCoverage(footprintBounds, world.finishedChunks);
  if (!coverage.meshed && spec.layout !== 'rehearse') throw new Error('godview has no meshed terrain in requested bounds');

  const minY = world.worldSizeParams?.minY ?? -64;
  const maxY = minY + (world.worldSizeParams?.worldHeight ?? 384);
  const origin = world.sceneOrigin;

  const old = {
    camera: world.camera,
    pos: { ...world.cameraWorldPos },
    origin: [origin.x, origin.y, origin.z],
    fog: world.scene?.fog ?? null,
    background: world.scene?.background ?? null,
    smartCull: world.reactiveDebugParams?.smartCull,
    render: world.renderer.render,
    entityRender: world.entities?.render,
    onRender: world.onRender,
    cutawayEnabled: cutawayUniforms?.u_lanternCutawayEnabled?.value,
    cutawayReveal: cutawayUniforms?.u_lanternReveal?.value,
    foliageMaskEnabled: cutawayUniforms?.u_lanternFoliageMaskEnabled?.value,
    godviewBoxMin: cutawayUniforms?.u_lanternGodviewBoxMin?.value?.clone?.() ?? null,
    godviewBoxMax: cutawayUniforms?.u_lanternGodviewBoxMax?.value?.clone?.() ?? null,
    godviewIsolate: cutawayUniforms?.u_lanternGodviewIsolate?.value?.clone?.() ?? null,
  };

  const objects = Object.values(world.entities?.entities ?? {});
  const entitySet = new Set([...objects, world.entities?.playerEntity].filter(Boolean));
  const visibility = new Map([...entitySet].map((obj) => [obj, obj.visible]));
  const extraHidden = [];
  if (world.scene?.traverse) {
    world.scene.traverse((obj) => {
      if (!obj || obj.visible === false) return;
      if (obj.userData?.lanternCutawayCap === true || obj.userData?.lanternTransparencyOverlay === true) {
        extraHidden.push([obj, obj.visible]);
      }
    });
  }
  const skyHidden = [];
  if (spec.isolate === 'cutout') {
    for (const skyObj of [
      world.skyboxRenderer?.mesh,
      world.skyboxRenderer?.skyMesh,
      world.skyboxRenderer?.voidMesh,
      world.starField?.mesh,
      world.starfield?.mesh,
    ]) {
      if (skyObj && skyObj.visible !== false) skyHidden.push([skyObj, skyObj.visible]);
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = spec.width;
  canvas.height = spec.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('godview canvas unavailable');

  let activeCamera = null;
  let activePerspectiveFov = null;
  let activePerspectiveAspect = null;
  let activeFocusFog = null;
  let activeStudioBg = null;
  let metadata;
  let bpBundle = null;
  const rehearsalBundles = new Map();
  const resolvedDimension = spec.dimension || dimension || null;
  const studioSlateBg = new Color(0x131f2e);
  const focusFogColor = spec.isolate === 'cutout'
    ? studioSlateBg.clone()
    : (old.fog?.color?.clone?.()
      ?? (world.scene?.background?.isColor ? world.scene.background.clone() : null)
      ?? new Color(0x0c1622));
  const useShaderCutaway = spec.foliageFade || spec.isolate !== 'off';
  const isolateModeNum = spec.isolate === 'cutout' ? 1 : spec.isolate === 'ghost' ? 2 : 0;
  const isolateApronXZ = spec.isolateMargin + 0.05;
  const isolateApronCeiling = Math.max(2.05, Math.min(3.05, spec.size[1] * 0.45 + 0.05));
  const isolateDepthBelow = 2.05;

  try {
    if (useShaderCutaway) {
      if (ensureCutawayMaterials) {
        try { ensureCutawayMaterials(); } catch {}
      }
      if (spec.foliageFade) {
        syncFoliageTileMask(cutawayUniforms, world.resourcesManager?.currentResources?.blocksAtlasJson);
      } else if (cutawayUniforms?.u_lanternFoliageMaskEnabled) {
        cutawayUniforms.u_lanternFoliageMaskEnabled.value = 0;
      }
    }
    if (spec.layout === 'compare' && spec.blueprintPreview) {
      bpBundle = createBlueprintPreviewScene(spec.blueprintPreview);
    }
    if (spec.layout === 'rehearse' && spec.rehearsal) {
      for (const phase of ['clear', 'foundation', 'mid_build', 'finished']) {
        rehearsalBundles.set(phase, createRehearsalPhaseScene(spec.rehearsal, phase));
      }
    }
    if (cutawayUniforms?.u_lanternCutawayEnabled) cutawayUniforms.u_lanternCutawayEnabled.value = 0;
    if (cutawayUniforms?.u_lanternReveal) cutawayUniforms.u_lanternReveal.value = 0;
    if (cutawayUniforms?.u_lanternGodviewIsolate) cutawayUniforms.u_lanternGodviewIsolate.value.set(0, 0, 0, 0);
    if (!spec.showPlayer) {
      for (const obj of visibility.keys()) obj.visible = false;
    } else if (spec.isolate === 'cutout') {
      const [bx0, by0, bz0, bx1, by1, bz1] = spec.bounds;
      const m = spec.isolateMargin + 0.5;
      for (const obj of visibility.keys()) {
        if (obj === world.entities?.playerEntity) continue;
        const p = obj.position;
        if (!p) continue;
        const wx = origin.toWorldX ? origin.toWorldX(p.x) : (p.x + origin.x);
        const wy = origin.toWorldY ? origin.toWorldY(p.y) : (p.y + origin.y);
        const wz = origin.toWorldZ ? origin.toWorldZ(p.z) : (p.z + origin.z);
        if (wx < bx0 - m || wx > bx1 + 1 + m || wz < bz0 - m || wz > bz1 + 1 + m || wy < by0 - 2.5 || wy > by1 + 2.5) {
          obj.visible = false;
        }
      }
    }
    for (const [obj] of extraHidden) obj.visible = false;
    for (const [obj] of skyHidden) obj.visible = false;
    if (world.entities) world.entities.render = () => {};
    world.onRender = [];
    if (world.reactiveDebugParams) world.reactiveDebugParams.smartCull = false;
    world.renderer.render = function (scene, camera) {
      if (camera === activeCamera) {
        if (scene) {
          scene.fog = activeFocusFog;
          if (activeStudioBg) {
            scene.background = activeStudioBg;
            for (const [obj] of skyHidden) obj.visible = false;
          }
        }
        for (const [obj] of extraHidden) obj.visible = false;
        // minecraft-renderer overwrites camera.fov inside world.render() from
        // viewer.inWorldRenderingConfig.fov (120deg photo FOV). Enforce our exact
        // architectural close-up FOV and tile aspect right at the draw boundary!
        if (camera.isPerspectiveCamera && activePerspectiveFov !== null && activePerspectiveAspect !== null) {
          camera.fov = activePerspectiveFov;
          camera.aspect = activePerspectiveAspect;
          camera.updateProjectionMatrix();
        }
      }
      return old.render.call(this, scene, camera);
    };

    ctx.fillStyle = '#081018';
    ctx.fillRect(0, 0, spec.width, spec.height);

    const renderedPanels = [];
    const resolvedAngleCam = new Map();
    let cameraAdjusted = false;

    for (const panel of panels) {
      const vp = panel.viewport;
      const aspect = vp.width / vp.height;

      if (panel.kind === 'ortho_top') {
        const span = Math.max(12, Math.max(spec.size[0], spec.size[2] * aspect) * 1.45);
        const depth = span / aspect;
        const orthoSpec = {
          center: [spec.center[0], spec.center[2]],
          span,
          bounds: {
            minX: spec.center[0] - span / 2,
            maxX: spec.center[0] + span / 2,
            minZ: spec.center[2] - depth / 2,
            maxZ: spec.center[2] + depth / 2,
          },
        };
        const at = [spec.center[0], maxY + 8, spec.center[2]];
        origin.update(...at);
        const view = overviewCamera(orthoSpec, origin, minY, maxY);
        activePerspectiveFov = null;
        activePerspectiveAspect = null;
        activeFocusFog = null;
        activeStudioBg = spec.isolate === 'cutout' ? studioSlateBg : null;
        if (useShaderCutaway && cutawayUniforms?.u_lanternCutawayEnabled && cutawayUniforms?.u_lanternGodviewBoxMin && cutawayUniforms?.u_lanternGodviewBoxMax) {
          const [bx0, by0, bz0, bx1, by1, bz1] = spec.bounds;
          cutawayUniforms.u_lanternGodviewBoxMin.value.set(origin.toSceneX(bx0), origin.toSceneY(by0), origin.toSceneZ(bz0));
          cutawayUniforms.u_lanternGodviewBoxMax.value.set(origin.toSceneX(bx1 + 1), origin.toSceneY(by1 + 1), origin.toSceneZ(bz1 + 1));
          if (cutawayUniforms.u_lanternGodviewIsolate) {
            cutawayUniforms.u_lanternGodviewIsolate.value.set(isolateModeNum, isolateApronXZ, isolateApronCeiling, isolateDepthBelow);
          }
          cutawayUniforms.u_lanternCutawayEnabled.value = 5;
          if (cutawayUniforms.u_lanternReveal) cutawayUniforms.u_lanternReveal.value = 1;
          view.camera.userData = { ...(view.camera.userData ?? {}), offscreenTerrain: true, preserveGodviewCutaway: true };
        } else {
          if (cutawayUniforms?.u_lanternCutawayEnabled) cutawayUniforms.u_lanternCutawayEnabled.value = 0;
          if (cutawayUniforms?.u_lanternReveal) cutawayUniforms.u_lanternReveal.value = 0;
          if (cutawayUniforms?.u_lanternGodviewIsolate) cutawayUniforms.u_lanternGodviewIsolate.value.set(0, 0, 0, 0);
        }
        world.camera = activeCamera = view.camera;
        Object.assign(world.cameraWorldPos, { x: at[0], y: at[1], z: at[2] });
        if (world.scene) world.scene.fog = null;
        world.render();
        ctx.drawImage(world.renderer.domElement, vp.x, vp.y, vp.width, vp.height);

        if (spec.showBounds) {
          const tl = overviewProject([spec.bounds[0], spec.bounds[1], spec.bounds[2]], view.camera, origin, vp.width, vp.height).pixel;
          const br = overviewProject([spec.bounds[3] + 1, spec.bounds[1], spec.bounds[5] + 1], view.camera, origin, vp.width, vp.height).pixel;
          ctx.save();
          ctx.strokeStyle = '#ffd166';
          ctx.lineWidth = 2.2;
          ctx.strokeRect(vp.x + tl[0], vp.y + tl[1], br[0] - tl[0], br[1] - tl[1]);
          ctx.restore();
        }
        if (spec.showPlayer) {
          const p = overviewProject([position.x, position.y, position.z], view.camera, origin, vp.width, vp.height);
          if (p.inFrame) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(vp.x + p.pixel[0], vp.y + p.pixel[1], 4.5, 0, Math.PI * 2);
            ctx.fillStyle = '#5df2e2';
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = '#07141d';
            ctx.stroke();
            ctx.restore();
          }
        }
        renderedPanels.push({
          id: panel.id,
          kind: panel.kind,
          label: panel.label,
          azimuthDeg: 0,
          elevationDeg: 90,
          distance: Math.round(span * 10) / 10,
          viewport: vp,
        });
      } else {
        const cachedAngle = panel.angleKey ? resolvedAngleCam.get(panel.angleKey) : null;
        let dist;
        let camPos;
        if (cachedAngle) {
          dist = cachedAngle.dist;
          camPos = [...cachedAngle.camPos];
        } else {
          const fitSize = panel.source === 'rehearsal'
            ? [spec.size[0] + 2.4, spec.size[1] + 1.2, spec.size[2] + 2.4]
            : spec.size;
          dist = spec.distance ?? godViewFitDistance(fitSize, spec.fov, aspect, 0.4, panel.elevationDeg, panel.azimuthDeg);
          camPos = spec.cameraAt && (panel.id === 'hero' || panel.angleKey === 'hero')
            ? [...spec.cameraAt]
            : godViewCameraPosition(spec.center, dist, panel.azimuthDeg, panel.elevationDeg);
          if (panel.source === 'rehearsal') {
            if (panel.angleKey) resolvedAngleCam.set(panel.angleKey, { dist, camPos: [...camPos] });
          } else {
          // Anti-X-ray / foreground-canopy avoidance: keep both lens AND first few blocks of sightline clear of tree trunks/leaves!
          const isSolid = (x, y, z) => world.cameraCollisionBlockCache?.isSolidBlock?.(x, y, z) === true;
          const isOpen = (p) => !isSolid(Math.floor(p[0]), Math.floor(p[1]), Math.floor(p[2]))
            && !isSolid(Math.floor(p[0]), Math.floor(p[1] + 1), Math.floor(p[2]));
          const foregroundBlocked = (p) => {
            if (!isOpen(p)) return 99;
            const dx = spec.center[0] - p[0];
            const dy = spec.center[1] - p[1];
            const dz = spec.center[2] - p[2];
            const len = Math.max(1e-4, Math.hypot(dx, dy, dz));
            const maxProbe = Math.max(0, Math.min(len - Math.max(spec.size[0], spec.size[2]) * 0.55, 7));
            let hits = 0;
            for (let t = 0.8; t <= maxProbe; t += 1.0) {
              const px = p[0] + (dx / len) * t;
              const py = p[1] + (dy / len) * t;
              const pz = p[2] + (dz / len) * t;
              if (isSolid(Math.floor(px), Math.floor(py), Math.floor(pz))) hits += 1;
            }
            return hits;
          };
          if (spec.cameraAt && (panel.id === 'hero' || panel.angleKey === 'hero')) {
            if (isSolid(Math.floor(camPos[0]), Math.floor(camPos[1]), Math.floor(camPos[2]))) {
              let escaped = false;
              const rayX = spec.center[0] - camPos[0];
              const rayY = spec.center[1] - camPos[1];
              const rayZ = spec.center[2] - camPos[2];
              const rayLen = Math.max(1e-4, Math.hypot(rayX, rayY, rayZ));
              for (let step = 1; step <= Math.min(6, Math.floor(rayLen - 1)); step += 1) {
                const tx = camPos[0] + (rayX / rayLen) * step;
                const ty = camPos[1] + (rayY / rayLen) * step;
                const tz = camPos[2] + (rayZ / rayLen) * step;
                if (!isSolid(Math.floor(tx), Math.floor(ty), Math.floor(tz))) {
                  camPos[0] = tx; camPos[1] = ty; camPos[2] = tz;
                  cameraAdjusted = true;
                  escaped = true;
                  break;
                }
              }
              if (!escaped) {
                for (let lift = 1; lift <= 12; lift += 1) {
                  if (!isSolid(Math.floor(camPos[0]), Math.floor(camPos[1] + lift), Math.floor(camPos[2]))) {
                    camPos[1] += lift + 0.35;
                    cameraAdjusted = true;
                    break;
                  }
                }
              }
            }
          } else if (spec.isolate === 'off' ? foregroundBlocked(camPos) > 0 : !isOpen(camPos)) {
            if (spec.isolate !== 'off') {
              // Foreground walls are cleanly cut away by GPU shader; only lift if the lens itself is buried inside a block.
              for (let lift = 1; lift <= 8; lift += 1) {
                if (isOpen([camPos[0], camPos[1] + lift, camPos[2]])) {
                  camPos[1] += lift + 0.4;
                  cameraAdjusted = true;
                  break;
                }
              }
            } else {
            // Try stepping closer, nudging azimuth slightly, or lifting elevation gently to peek cleanly past foreground jungle trees.
            const minHoriz = Math.hypot(spec.size[0], spec.size[2]) / 2 + 1.8;
            const candidates = [
              ...(dist - 2.0 >= minHoriz ? [godViewCameraPosition(spec.center, dist - 2.0, panel.azimuthDeg, panel.elevationDeg)] : []),
              ...(dist - 4.0 >= minHoriz ? [godViewCameraPosition(spec.center, dist - 4.0, panel.azimuthDeg, panel.elevationDeg)] : []),
              godViewCameraPosition(spec.center, dist, panel.azimuthDeg + 12, panel.elevationDeg),
              godViewCameraPosition(spec.center, dist, panel.azimuthDeg - 12, panel.elevationDeg),
              godViewCameraPosition(spec.center, dist, panel.azimuthDeg, Math.min(58, panel.elevationDeg + 14)),
              godViewCameraPosition(spec.center, dist, panel.azimuthDeg + 22, Math.min(58, panel.elevationDeg + 10)),
              godViewCameraPosition(spec.center, dist, panel.azimuthDeg - 22, Math.min(58, panel.elevationDeg + 10)),
              godViewCameraPosition(spec.center, Math.max(minHoriz, dist - 2.5), panel.azimuthDeg, Math.min(62, panel.elevationDeg + 22)),
              godViewCameraPosition(spec.center, dist, panel.azimuthDeg, Math.min(68, panel.elevationDeg + 30)),
            ];
            let bestPos = camPos;
            let bestScore = foregroundBlocked(camPos);
            for (const candidate of candidates) {
              const score = foregroundBlocked(candidate);
              if (score < bestScore) {
                bestScore = score;
                bestPos = candidate;
                if (score === 0) break;
              }
            }
            if (bestPos !== camPos) {
              camPos[0] = bestPos[0]; camPos[1] = bestPos[1]; camPos[2] = bestPos[2];
              cameraAdjusted = true;
            } else if (!isOpen(camPos)) {
              for (let lift = 1; lift <= 8; lift += 1) {
                const probe = [camPos[0], camPos[1] + lift, camPos[2]];
                if (isOpen(probe)) {
                  camPos[1] += lift + 0.6;
                  cameraAdjusted = true;
                  break;
                }
              }
            }
            }
          }
          if (panel.angleKey) {
            resolvedAngleCam.set(panel.angleKey, { dist, camPos: [...camPos] });
          }
          }
        }
        // Studio depth-focus fog: keep the entire building + immediate yard 100% sharp while softening messy far jungle & chunk walls.
        const backRadius = Math.hypot(spec.size[0], spec.size[1], spec.size[2]) / 2;
        const actualDist = Math.hypot(camPos[0] - spec.center[0], camPos[1] - spec.center[1], camPos[2] - spec.center[2]);
        let camFar = 260;
        if (spec.focusFade && actualDist <= 48 && panel.source !== 'blueprint') {
          const pad = spec.isolate === 'cutout' ? spec.isolateMargin + 6 : 3.5;
          const fogNear = Math.max(8, actualDist + backRadius + pad);
          const fogFar = fogNear + Math.max(12, Math.min(24, backRadius * 1.15 + 9));
          activeFocusFog = new Fog(focusFogColor, fogNear, fogFar);
          camFar = fogFar + 8;
        } else {
          activeFocusFog = null;
        }
        activeStudioBg = panel.source !== 'blueprint' && spec.isolate === 'cutout' ? studioSlateBg : null;
        // Floating origin MUST sit at camPos (matching world.cameraWorldPos & camera.position=(0,0,0))
        // so chunk vertex transforms align pixel-for-pixel with perspective projection and wireframe overlays!
        origin.update(camPos[0], camPos[1], camPos[2]);
        const cam = new PerspectiveCamera(spec.fov, aspect, 0.2, camFar);
        cam.userData = {
          ...(cam.userData ?? {}),
          offscreenTerrain: true,
          ...(panel.source !== 'blueprint' && useShaderCutaway ? { preserveGodviewCutaway: true } : {}),
        };
        cam.position.set(0, 0, 0);
        cam.up.set(0, 1, 0);
        cam.lookAt(
          origin.toSceneX(spec.center[0]),
          origin.toSceneY(spec.center[1]),
          origin.toSceneZ(spec.center[2]),
        );
        cam.updateProjectionMatrix();
        cam.updateMatrixWorld(true);

        if (panel.source === 'rehearsal' && spec.rehearsal && rehearsalBundles.has(panel.rehearsalPhase)) {
          const rBundle = rehearsalBundles.get(panel.rehearsalPhase);
          const [ax, ay, az] = spec.rehearsal.anchor;
          rBundle.group.position.set(origin.toSceneX(ax), origin.toSceneY(ay), origin.toSceneZ(az));
          rBundle.group.updateMatrixWorld(true);
          activeCamera = null;
          activePerspectiveFov = null;
          activePerspectiveAspect = null;
          const prevAutoClear = world.renderer.autoClear;
          if (typeof prevAutoClear === 'boolean') world.renderer.autoClear = true;
          world.renderer.setScissorTest?.(false);
          world.renderer.clear?.();
          old.render.call(world.renderer, rBundle.scene, cam);
          if (typeof prevAutoClear === 'boolean') world.renderer.autoClear = prevAutoClear;
          ctx.drawImage(world.renderer.domElement, vp.x, vp.y, vp.width, vp.height);
          if (spec.showBounds) drawWireframeBounds(ctx, spec.bounds, cam, origin, vp);
          drawCompassArrow(ctx, panel.azimuthDeg, vp);
        } else if (panel.source === 'blueprint' && bpBundle && spec.blueprintPreview) {
          const [ax, ay, az] = spec.blueprintPreview.anchor;
          bpBundle.group.position.set(origin.toSceneX(ax), origin.toSceneY(ay), origin.toSceneZ(az));
          bpBundle.group.updateMatrixWorld(true);
          activeCamera = null;
          activePerspectiveFov = null;
          activePerspectiveAspect = null;
          const prevAutoClear = world.renderer.autoClear;
          if (typeof prevAutoClear === 'boolean') world.renderer.autoClear = true;
          world.renderer.setScissorTest?.(false);
          world.renderer.clear?.();
          old.render.call(world.renderer, bpBundle.scene, cam);
          if (typeof prevAutoClear === 'boolean') world.renderer.autoClear = prevAutoClear;
          ctx.drawImage(world.renderer.domElement, vp.x, vp.y, vp.width, vp.height);
          if (spec.showBounds) drawWireframeBounds(ctx, spec.bounds, cam, origin, vp);
          drawCompassArrow(ctx, panel.azimuthDeg, vp);
        } else {
          if (useShaderCutaway && cutawayUniforms?.u_lanternCutawayEnabled && cutawayUniforms?.u_lanternGodviewBoxMin && cutawayUniforms?.u_lanternGodviewBoxMax) {
            const [bx0, by0, bz0, bx1, by1, bz1] = spec.bounds;
            cutawayUniforms.u_lanternGodviewBoxMin.value.set(origin.toSceneX(bx0), origin.toSceneY(by0), origin.toSceneZ(bz0));
            cutawayUniforms.u_lanternGodviewBoxMax.value.set(origin.toSceneX(bx1 + 1), origin.toSceneY(by1 + 1), origin.toSceneZ(bz1 + 1));
            if (cutawayUniforms.u_lanternGodviewIsolate) {
              cutawayUniforms.u_lanternGodviewIsolate.value.set(isolateModeNum, isolateApronXZ, isolateApronCeiling, isolateDepthBelow);
            }
            cutawayUniforms.u_lanternCutawayEnabled.value = 4;
            if (cutawayUniforms.u_lanternReveal) cutawayUniforms.u_lanternReveal.value = 1;
          } else {
            if (cutawayUniforms?.u_lanternCutawayEnabled) cutawayUniforms.u_lanternCutawayEnabled.value = 0;
            if (cutawayUniforms?.u_lanternReveal) cutawayUniforms.u_lanternReveal.value = 0;
            if (cutawayUniforms?.u_lanternGodviewIsolate) cutawayUniforms.u_lanternGodviewIsolate.value.set(0, 0, 0, 0);
          }
          activePerspectiveFov = spec.fov;
          activePerspectiveAspect = aspect;
          world.camera = activeCamera = cam;
          Object.assign(world.cameraWorldPos, { x: camPos[0], y: camPos[1], z: camPos[2] });
          if (world.scene) world.scene.fog = activeFocusFog;
          world.render();
          cam.fov = spec.fov;
          cam.aspect = aspect;
          cam.updateProjectionMatrix();
          cam.updateMatrixWorld(true);
          ctx.drawImage(world.renderer.domElement, vp.x, vp.y, vp.width, vp.height);

          if (spec.showBounds) drawWireframeBounds(ctx, spec.bounds, cam, origin, vp);
          if (spec.showPlayer) drawPlayerPin(ctx, position, cam, origin, vp);
          drawCompassArrow(ctx, panel.azimuthDeg, vp);
        }

        renderedPanels.push({
          id: panel.id,
          kind: panel.kind,
          ...(panel.source ? { source: panel.source } : {}),
          label: panel.label,
          azimuthDeg: panel.azimuthDeg,
          elevationDeg: panel.elevationDeg,
          distance: dist,
          cameraAt: camPos.map((n) => Math.round(n * 10) / 10),
          viewport: vp,
        });
      }

      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1;
      ctx.strokeRect(vp.x + 0.5, vp.y + 0.5, vp.width - 1, vp.height - 1);
      ctx.restore();
      drawBadge(ctx, panel.label, vp.x + 8, vp.y + 8, panel.accent, 'rgba(8,18,26,0.84)', vp.width - 56, 12);
    }

    if (dividerX) {
      ctx.save();
      ctx.strokeStyle = 'rgba(109, 230, 255, 0.65)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(dividerX, header.height);
      ctx.lineTo(dividerX, spec.height);
      ctx.stroke();
      ctx.restore();
    }

    drawHeader(ctx, header, spec, coverage, position, resolvedDimension);

    metadata = {
      schema: GODVIEW_SCHEMA,
      capturedAt: new Date().toISOString(),
      dimension: resolvedDimension,
      width: spec.width,
      height: spec.height,
      layout: spec.layout,
      cameraMode: spec.cameraMode,
      ...(bpBundle ? { hasBlueprintCompare: true } : {}),
      ...(spec.layout === 'rehearse' && spec.rehearsal ? { hasRehearsalStoryboard: true, rehearsalOk: spec.rehearsal.ok } : {}),
      ...(spec.foliageFade ? { foliageFade: true } : {}),
      ...(spec.isolate !== 'off' ? { isolate: spec.isolate } : {}),
      ...(cameraAdjusted ? { cameraAdjusted: true } : {}),
      fov: spec.fov,
      elevationDeg: spec.elevationDeg,
      target: {
        label: spec.label,
        bounds: spec.bounds,
        center: spec.center.map((n) => Math.round(n * 100) / 100),
        size: spec.size,
        explicitBounds: spec.explicitBounds,
      },
      player: {
        at: [
          Math.round(position.x * 100) / 100,
          Math.round(position.y * 100) / 100,
          Math.round(position.z * 100) / 100,
        ],
      },
      coverage: { meshed: coverage.meshed, total: coverage.total },
      panels: renderedPanels,
      source: 'client-loaded-world',
      layers: 'full-3d-exterior',
    };
  } finally {
    bpBundle?.dispose();
    for (const rb of rehearsalBundles.values()) rb?.dispose();
    if (cutawayUniforms?.u_lanternCutawayEnabled && old.cutawayEnabled !== undefined) {
      cutawayUniforms.u_lanternCutawayEnabled.value = old.cutawayEnabled;
    }
    if (cutawayUniforms?.u_lanternReveal && old.cutawayReveal !== undefined) {
      cutawayUniforms.u_lanternReveal.value = old.cutawayReveal;
    }
    if (cutawayUniforms?.u_lanternFoliageMaskEnabled && old.foliageMaskEnabled !== undefined) {
      cutawayUniforms.u_lanternFoliageMaskEnabled.value = old.foliageMaskEnabled;
    }
    if (cutawayUniforms?.u_lanternGodviewBoxMin && old.godviewBoxMin) {
      cutawayUniforms.u_lanternGodviewBoxMin.value.copy(old.godviewBoxMin);
    }
    if (cutawayUniforms?.u_lanternGodviewBoxMax && old.godviewBoxMax) {
      cutawayUniforms.u_lanternGodviewBoxMax.value.copy(old.godviewBoxMax);
    }
    if (cutawayUniforms?.u_lanternGodviewIsolate && old.godviewIsolate) {
      cutawayUniforms.u_lanternGodviewIsolate.value.copy(old.godviewIsolate);
    }
    world.renderer.render = old.render;
    world.camera = old.camera;
    Object.assign(world.cameraWorldPos, old.pos);
    origin.update(...old.origin);
    if (world.scene) {
      world.scene.fog = old.fog;
      world.scene.background = old.background;
    }
    if (world.reactiveDebugParams) world.reactiveDebugParams.smartCull = old.smartCull;
    if (world.entities) world.entities.render = old.entityRender;
    world.onRender = old.onRender;
    for (const [obj, vis] of visibility) obj.visible = vis;
    for (const [obj, vis] of extraHidden) obj.visible = vis;
    for (const [obj, vis] of skyHidden) obj.visible = vis;
    world.render();
  }

  return { png: canvas.toDataURL('image/png'), metadata };
}
