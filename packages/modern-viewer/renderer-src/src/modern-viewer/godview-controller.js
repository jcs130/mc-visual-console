import { BufferGeometry, Color, Float32BufferAttribute, Fog, Group, LineBasicMaterial, LineSegments } from 'three';
import { Vec3 } from 'vec3';
import {
  GODVIEW_CORNERS,
  GODVIEW_DEFAULT_AZIMUTH_DEG,
  GODVIEW_DEFAULT_ELEVATION_DEG,
  GODVIEW_DEFAULT_FOV,
  godViewCameraPosition,
  godViewFitDistance,
} from './godview-capture.js';
import { createLiveRehearsalGroup } from './blueprint-3d-preview.js';

const STORAGE_KEY = 'minecraft.viewer.godview.v2';
const clamp = (v, lo, hi, fallback) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback);

export function normalizeGodViewPrefs(value) {
  const v = value && typeof value === 'object' ? value : {};
  return {
    version: 2,
    preset: ['orbit', 'iso', 'top', 'free'].includes(v.preset) ? v.preset : 'orbit',
    azimuthDeg: clamp(v.azimuthDeg, -3600, 3600, GODVIEW_DEFAULT_AZIMUTH_DEG),
    elevationDeg: clamp(v.elevationDeg, 8, 86, GODVIEW_DEFAULT_ELEVATION_DEG),
    distance: v.distance === null ? null : clamp(v.distance, 4, 92, 18),
    autoDistance: v.autoDistance !== false,
    orbitSpeed: clamp(v.orbitSpeed, 0, 45, 12),
    fov: clamp(v.fov, 28, 85, GODVIEW_DEFAULT_FOV),
    showBounds: v.showBounds !== false,
    focusFade: v.focusFade !== false,
    selectedKey: typeof v.selectedKey === 'string' && v.selectedKey.length <= 64 ? v.selectedKey : 'auto',
  };
}

function sanitizeBuilding(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const key = typeof raw.key === 'string' ? raw.key.trim().slice(0, 48) : '';
  if (!key) return null;
  const anchor = Array.isArray(raw.anchor) && raw.anchor.length === 3 && raw.anchor.every(Number.isFinite) ? raw.anchor : null;
  const size = Array.isArray(raw.size) && raw.size.length === 3 && raw.size.every((n) => Number.isFinite(n) && n > 0) ? raw.size : null;
  const bounds = Array.isArray(raw.bounds) && raw.bounds.length === 6 && raw.bounds.every(Number.isFinite)
    ? [...raw.bounds]
    : anchor && size
      ? [anchor[0], anchor[1], anchor[2], anchor[0] + size[0] - 1, anchor[1] + size[1] - 1, anchor[2] + size[2] - 1]
      : null;
  if (!bounds) return null;
  const resolvedSize = [bounds[3] - bounds[0] + 1, bounds[4] - bounds[1] + 1, bounds[5] - bounds[2] + 1];
  const center = [
    (bounds[0] + bounds[3] + 1) / 2,
    (bounds[1] + bounds[4] + 1) / 2,
    (bounds[2] + bounds[5] + 1) / 2,
  ];
  const cursor = Number.isFinite(raw.cursor) ? Math.max(0, Math.floor(raw.cursor)) : null;
  const total = Number.isFinite(raw.total) && raw.total > 0 ? Math.floor(raw.total) : null;
  const matchedCells = Number.isFinite(raw.matchedCells) ? Math.max(0, Math.floor(raw.matchedCells)) : null;
  const totalCells = Number.isFinite(raw.totalCells) && raw.totalCells > 0 ? Math.floor(raw.totalCells) : null;
  const explicitPct = Number.isFinite(raw.pct) ? Math.max(0, Math.min(100, Math.round(raw.pct))) : null;
  const fallbackPct = cursor !== null && total
    ? (cursor >= total ? 100 : Math.min(99, Math.max(0, Math.round((cursor / total) * 100))))
    : null;
  return {
    key,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 36) : key,
    bounds,
    size: resolvedSize,
    center,
    cursor,
    total,
    matchedCells,
    totalCells,
    active: raw.active === true,
    pct: explicitPct !== null ? explicitPct : fallbackPct,
  };
}

function buildWireframeGroup(bounds) {
  const [x0, y0, z0, x1Raw, y1Raw, z1Raw] = bounds;
  const sx = x1Raw - x0 + 1;
  const sy = y1Raw - y0 + 1;
  const sz = z1Raw - z0 + 1;
  const group = new Group();
  group.name = 'godview-building-bounds';

  // Upper wireframe (cyan)
  const upperVerts = new Float32Array([
    0, sy, 0, sx, sy, 0, sx, sy, 0, sx, sy, sz, sx, sy, sz, 0, sy, sz, 0, sy, sz, 0, sy, 0,
    0, 0, 0, 0, sy, 0, sx, 0, 0, sx, sy, 0, sx, 0, sz, sx, sy, sz, 0, 0, sz, 0, sy, sz,
  ]);
  const upperGeo = new BufferGeometry();
  upperGeo.setAttribute('position', new Float32BufferAttribute(upperVerts, 3));
  const upperMat = new LineBasicMaterial({ color: 0x6de6ff, transparent: true, opacity: 0.36, depthTest: true });
  group.add(new LineSegments(upperGeo, upperMat));

  // Ground foundation outline (warm gold, subtle)
  const baseVerts = new Float32Array([
    0, 0.04, 0, sx, 0.04, 0, sx, 0.04, 0, sx, 0.04, sz,
    sx, 0.04, sz, 0, 0.04, sz, 0, 0.04, sz, 0, 0.04, 0,
  ]);
  const baseGeo = new BufferGeometry();
  baseGeo.setAttribute('position', new Float32BufferAttribute(baseVerts, 3));
  const baseMat = new LineBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.78, depthTest: true });
  group.add(new LineSegments(baseGeo, baseMat));
  const baseGhost = new LineSegments(baseGeo, new LineBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.18, depthTest: false }));
  baseGhost.renderOrder = 10;
  group.add(baseGhost);

  group.userData = { originWorld: [x0, y0, z0], key: bounds.join(',') };
  return group;
}

function disposeGroup(group) {
  if (!group) return;
  group.parent?.remove(group);
  for (const child of group.children) {
    child.geometry?.dispose?.();
    child.material?.dispose?.();
  }
}

/**
 * Interactive pure-client 3D God-View camera & architectural showcase panel.
 * Operates exclusively on client-loaded Three.js chunks; never sends game controls.
 */
export function installGodViewController({
  document,
  window,
  getWorld,
  getViewer,
  getPlayerPosition,
  setObserverFov,
  captureGodViewFn,
  maxRadius = 72,
  hidden = false,
}) {
  let saved = null;
  try { saved = JSON.parse(window.localStorage?.getItem(STORAGE_KEY) || 'null'); } catch {}
  let prefs = normalizeGodViewPrefs(saved);
  let buildings = [];
  let showcaseOverride = null; // { key, name, bounds, center, size, expiresAt }
  let paused = false;
  let disposed = false;
  let lastFrameAt = null;
  let smoothTarget = null;
  let smoothDistance = null;
  let smoothElevation = null;
  let manualOffset = { x: 0, y: 0, z: 0 };
  let rafId = null;
  let wireframeGroup = null;
  let wireframeKey = '';
  let liveRehearsal = null; // { ctrl, payload, playing, speed, stepFloat }
  let rehearsalBar = null;
  let rehearsalTitleEl = null;
  let rehearsalPhaseEl = null;
  let rehearsalPlayBtn = null;
  let rehearsalSpeedBtn = null;
  let rehearsalSlider = null;
  let rehearsalCounterEl = null;
  let patchedRenderer = null;
  let originalRender = null;
  let fogRender = null;

  let liveFocusRange = null; // { near, far } when focusFade is active

  function detachFogLift() {
    if (patchedRenderer?.render === fogRender && originalRender) patchedRenderer.render = originalRender;
    patchedRenderer = null;
    originalRender = null;
    fogRender = null;
  }

  function ensureFogLift(world) {
    const renderer = world?.renderer;
    if (!renderer || typeof renderer.render !== 'function' || patchedRenderer === renderer) return;
    detachFogLift();
    patchedRenderer = renderer;
    const render = originalRender = renderer.render;
    fogRender = renderer.render = function (scene, camera) {
      const savedFog = scene?.fog;
      const savedFar = camera?.isPerspectiveCamera ? camera.far : null;
      let changedCamera = false;
      if (scene && !camera?.userData?.offscreenTerrain) {
        if (prefs.focusFade && liveFocusRange) {
          const fogColor = savedFog?.color?.clone?.()
            ?? (scene.background?.isColor ? scene.background.clone() : null)
            ?? new Color(0x88b4e6);
          scene.fog = new Fog(fogColor, liveFocusRange.near, liveFocusRange.far);
          if (savedFar !== null && camera.far > liveFocusRange.far + 8) {
            camera.far = liveFocusRange.far + 8;
            camera.updateProjectionMatrix();
            changedCamera = true;
          }
        } else if (savedFog) {
          scene.fog = null;
        }
      }
      try {
        return render.call(this, scene, camera);
      } finally {
        if (scene && !camera?.userData?.offscreenTerrain) scene.fog = savedFog;
        if (changedCamera && savedFar !== null) {
          camera.far = savedFar;
          camera.updateProjectionMatrix();
        }
      }
    };
  }

  const listeners = [];
  const listen = (el, event, fn, opts) => { el.addEventListener(event, fn, opts); listeners.push([el, event, fn, opts]); };

  function savePrefs() {
    try { window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(prefs)); } catch {}
  }

  let lastAutoKey = null;
  function resolveActiveBuilding(playerPos) {
    const now = Date.now();
    if (showcaseOverride && (!showcaseOverride.expiresAt || showcaseOverride.expiresAt > now)) {
      return showcaseOverride;
    }
    showcaseOverride = null;
    if (prefs.selectedKey === 'self') return null;
    if (prefs.selectedKey !== 'auto') {
      const exact = buildings.find((b) => b.key === prefs.selectedKey);
      if (exact) return exact;
    }
    if (!buildings.length || !playerPos) return null;
    const distOf = (b) => Math.hypot(b.center[0] - playerPos.x, b.center[2] - playerPos.z);
    // 1. 优先锁定当前活跃在建蓝图（96 格内），防止去补给箱拿料时自动跳到旁边旧房造成「来回切蓝图」错觉。
    let activePick = null;
    let activeDist = Infinity;
    for (const b of buildings) {
      if (!b.active) continue;
      const d = distOf(b);
      if (d <= Math.max(96, maxRadius) && d < activeDist) {
        activeDist = d;
        activePick = b;
      }
    }
    if (activePick) {
      lastAutoKey = activePick.key;
      return activePick;
    }
    // 2. 否则按距离最近挑选，并保留 12 格滞后防边界来回抖动。
    let nearest = null;
    let bestDist = Infinity;
    for (const b of buildings) {
      const d = distOf(b);
      if (d <= Math.max(64, maxRadius) && d < bestDist) {
        bestDist = d;
        nearest = b;
      }
    }
    if (lastAutoKey && nearest && lastAutoKey !== nearest.key) {
      const prev = buildings.find((b) => b.key === lastAutoKey);
      if (prev) {
        const prevDist = distOf(prev);
        if (prevDist <= Math.max(64, maxRadius) && prevDist <= bestDist + 12) {
          return prev;
        }
      }
    }
    lastAutoKey = nearest?.key ?? null;
    return nearest;
  }

  // --- Floating Architectural Showcase Badge (bottom-left) ---
  let badge = null;
  let badgeTitle = null;
  let badgeMeta = null;
  // --- Toolbar Controls Panel ---
  let root = null;
  let targetSelect = null;
  let presetButtons = new Map();
  let pauseBtn = null;
  let boundsCheck = null;
  let focusFadeCheck = null;
  let autoDistCheck = null;
  let sliders = new Map();
  let statusOutput = null;

  if (!hidden) {
    const make = (tag, parent, text, className) => {
      const el = document.createElement(tag);
      if (text) el.textContent = text;
      if (className) el.className = className;
      parent.append(el);
      return el;
    };

    badge = make('aside', document.body, '', 'godview-showcase-badge');
    badge.setAttribute('aria-live', 'polite');
    badgeTitle = make('strong', badge, '上帝视角 · 建筑展示');
    badgeMeta = make('small', badge, '纯客户端 3D 鸟瞰');

    rehearsalBar = make('section', document.body, '', 'godview-rehearsal-bar');
    rehearsalBar.hidden = true;
    rehearsalBar.setAttribute('aria-label', '施工预演三维播放器');
    const rTop = make('div', rehearsalBar, '', 'godview-rehearsal-head');
    rehearsalTitleEl = make('strong', rTop, '施工预演');
    rehearsalPhaseEl = make('span', rTop, '', 'godview-rehearsal-phase');
    rehearsalCounterEl = make('output', rTop, '0 / 0');
    const rClose = make('button', rTop, '✕', 'godview-rehearsal-close');
    rClose.type = 'button';
    rClose.title = '关闭三维施工预演';
    listen(rClose, 'click', () => clearRehearsal());

    const rMid = make('div', rehearsalBar, '', 'godview-rehearsal-controls');
    rehearsalPlayBtn = make('button', rMid, '暂停');
    rehearsalPlayBtn.type = 'button';
    listen(rehearsalPlayBtn, 'click', () => {
      if (!liveRehearsal) return;
      if (!liveRehearsal.playing && liveRehearsal.stepFloat >= liveRehearsal.ctrl.totalSteps) {
        liveRehearsal.stepFloat = 0;
      }
      liveRehearsal.playing = !liveRehearsal.playing;
      syncRehearsalUi();
      scheduleTick();
    });
    rehearsalSlider = make('input', rMid);
    rehearsalSlider.type = 'range';
    rehearsalSlider.min = '0';
    rehearsalSlider.max = '100';
    rehearsalSlider.step = '1';
    rehearsalSlider.value = '0';
    rehearsalSlider.setAttribute('aria-label', '预演进度');
    listen(rehearsalSlider, 'input', () => {
      if (!liveRehearsal) return;
      liveRehearsal.playing = false;
      liveRehearsal.stepFloat = Number(rehearsalSlider.value) || 0;
      liveRehearsal.ctrl.setStep(liveRehearsal.stepFloat);
      syncRehearsalUi();
      scheduleTick();
    });
    rehearsalSpeedBtn = make('button', rMid, '4x');
    rehearsalSpeedBtn.type = 'button';
    rehearsalSpeedBtn.title = '切换预演倍速';
    const speedTiers = [1, 4, 12];
    listen(rehearsalSpeedBtn, 'click', () => {
      if (!liveRehearsal) return;
      const idx = speedTiers.indexOf(liveRehearsal.speed);
      liveRehearsal.speed = speedTiers[(idx + 1) % speedTiers.length];
      syncRehearsalUi();
    });

    const rPhases = make('div', rehearsalBar, '', 'godview-rehearsal-jumps');
    for (const [phaseKey, label] of [
      ['clear', '① 清场'],
      ['foundation', '② 托底'],
      ['build', '③ 施工+脚手架'],
      ['teardown', '④ 拆架'],
      ['done', '✓ 完工'],
    ]) {
      const btn = make('button', rPhases, label);
      btn.type = 'button';
      listen(btn, 'click', () => {
        if (!liveRehearsal) return;
        liveRehearsal.playing = false;
        const targetStep = liveRehearsal.ctrl.phaseStarts?.[phaseKey] ?? 0;
        liveRehearsal.stepFloat = targetStep;
        liveRehearsal.ctrl.setStep(targetStep);
        syncRehearsalUi();
        scheduleTick();
      });
    }

    root = make('details', document.body, '', 'viewer-scene-settings viewer-camera-settings viewer-godview-settings');
    const summary = make('summary', root, '上帝视角设置');
    const panel = make('div', root, '', 'viewer-scene-panel camera-panel godview-panel');

    make('strong', panel, '聚焦建筑');
    targetSelect = make('select', panel, '', 'godview-target-select');
    targetSelect.setAttribute('aria-label', '聚焦目标建筑');
    listen(targetSelect, 'change', () => {
      showcaseOverride = null;
      prefs.selectedKey = targetSelect.value;
      manualOffset = { x: 0, y: 0, z: 0 };
      savePrefs();
      syncUi();
      scheduleTick();
    });

    make('strong', panel, '展示模式');
    const modeGrid = make('div', panel, '', 'camera-mode-grid');
    for (const [id, title] of [
      ['orbit', '360° 环绕'],
      ['iso', '等轴固定'],
      ['top', '正顶俯瞰'],
      ['free', '自由航拍'],
    ]) {
      const btn = make('button', modeGrid, title);
      btn.type = 'button';
      btn.dataset.godviewPreset = id;
      presetButtons.set(id, btn);
      listen(btn, 'click', () => {
        prefs.preset = id;
        paused = false;
        if (id === 'top') prefs.elevationDeg = 82;
        else if (prefs.elevationDeg > 70) prefs.elevationDeg = GODVIEW_DEFAULT_ELEVATION_DEG;
        if (id !== 'free') manualOffset = { x: 0, y: 0, z: 0 };
        savePrefs();
        syncUi();
        scheduleTick();
      });
    }

    make('strong', panel, '四向快速切换');
    const cornerGrid = make('div', panel, '', 'godview-corner-grid');
    for (const corner of GODVIEW_CORNERS) {
      const btn = make('button', cornerGrid, corner.label);
      btn.type = 'button';
      listen(btn, 'click', () => {
        prefs.preset = 'iso';
        prefs.azimuthDeg = corner.azimuthDeg;
        if (prefs.elevationDeg > 70) prefs.elevationDeg = GODVIEW_DEFAULT_ELEVATION_DEG;
        manualOffset = { x: 0, y: 0, z: 0 };
        savePrefs();
        syncUi();
        scheduleTick();
      });
    }

    const framing = make('section', panel, '', 'camera-framing');
    const addSlider = (key, title, min, max, step, unit) => {
      const label = make('label', framing, '', 'camera-range');
      const cap = make('span', label, title);
      const out = make('output', cap);
      const input = make('input', label);
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.setAttribute('aria-label', title);
      sliders.set(key, { input, out, unit });
      listen(input, 'input', () => {
        const val = Number(input.value);
        prefs[key] = val;
        if (key === 'distance') prefs.autoDistance = false;
        savePrefs();
        syncUi();
        scheduleTick();
      });
    };
    addSlider('elevationDeg', '俯仰角度', 8, 86, 1, '°');
    addSlider('distance', '观察距离', 4, 88, 0.5, '格');
    addSlider('orbitSpeed', '环绕速度', 0, 40, 1, '°/秒');
    addSlider('fov', '建筑焦距(FOV)', 28, 85, 1, '°');

    const toggleRow = make('div', panel, '', 'godview-toggle-row');
    const autoLabel = make('label', toggleRow);
    autoDistCheck = make('input', autoLabel);
    autoDistCheck.type = 'checkbox';
    make('span', autoLabel, '自动适配建筑尺寸');
    listen(autoDistCheck, 'change', () => {
      prefs.autoDistance = autoDistCheck.checked;
      savePrefs();
      syncUi();
      scheduleTick();
    });

    const boundsLabel = make('label', toggleRow);
    boundsCheck = make('input', boundsLabel);
    boundsCheck.type = 'checkbox';
    make('span', boundsLabel, '显示建筑轮廓框');
    listen(boundsCheck, 'change', () => {
      prefs.showBounds = boundsCheck.checked;
      savePrefs();
      syncUi();
      scheduleTick();
    });

    const fadeLabel = make('label', toggleRow);
    focusFadeCheck = make('input', fadeLabel);
    focusFadeCheck.type = 'checkbox';
    make('span', fadeLabel, '虚化远景杂物');
    listen(focusFadeCheck, 'change', () => {
      prefs.focusFade = focusFadeCheck.checked;
      savePrefs();
      syncUi();
      scheduleTick();
    });

    const actions = make('div', panel, '', 'camera-shot-grid');
    pauseBtn = make('button', actions, '暂停环绕');
    pauseBtn.type = 'button';
    listen(pauseBtn, 'click', () => {
      paused = !paused;
      syncUi();
      scheduleTick();
    });

    const snapBtn = make('button', actions, '导出四向图');
    snapBtn.type = 'button';
    listen(snapBtn, 'click', () => {
      try {
        const playerPos = getPlayerPosition();
        const active = resolveActiveBuilding(playerPos);
        const result = captureGodViewFn?.({
          ...(active ? { bounds: active.bounds, label: active.name } : {}),
          layout: 'quad',
          elevationDeg: Math.min(55, Math.max(12, prefs.elevationDeg)),
          fov: prefs.fov,
          showBounds: prefs.showBounds,
          focusFade: prefs.focusFade,
        });
        if (!result?.png) return;
        const a = document.createElement('a');
        a.href = result.png;
        const safeName = (active?.key || 'scene').replace(/[^a-z0-9_-]/gi, '_');
        a.download = `godview-${safeName}-${Date.now()}.png`;
        a.click();
        if (statusOutput) statusOutput.textContent = '已导出四向建筑高清 PNG';
      } catch (err) {
        if (statusOutput) statusOutput.textContent = `导出失败：${err?.message || '画面未就绪'}`;
      }
    });

    const resetBtn = make('button', actions, '重置视角');
    resetBtn.type = 'button';
    listen(resetBtn, 'click', () => {
      showcaseOverride = null;
      prefs = normalizeGodViewPrefs(null);
      manualOffset = { x: 0, y: 0, z: 0 };
      paused = false;
      savePrefs();
      syncUi();
      scheduleTick();
    });

    statusOutput = make('output', panel, '', 'camera-status');

    const place = () => {
      if (!root.open || typeof summary.getBoundingClientRect !== 'function') return;
      const btn = summary.getBoundingClientRect();
      const w = Math.min(360, window.innerWidth - 24);
      panel.style.setProperty('--camera-panel-left', `${Math.max(12, Math.min(btn.left, window.innerWidth - w - 12))}px`);
      panel.style.setProperty('--camera-panel-top', `${Math.max(12, Math.min(btn.bottom + 8, window.innerHeight - 180))}px`);
    };
    listen(root, 'toggle', place);
    listen(window, 'resize', place);
    listen(window, 'keydown', (e) => { if (e.code === 'Escape') root.open = false; });
  }

  function rebuildTargetOptions() {
    if (!targetSelect) return;
    const prev = prefs.selectedKey;
    targetSelect.replaceChildren();
    const addOpt = (value, text) => {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      targetSelect.append(opt);
    };
    addOpt('auto', buildings.length ? `自动聚焦在建/最近建筑 (${buildings.length} 处)` : '自动聚焦（暂无蓝图，跟随主角）');
    addOpt('self', '跟随主角（高空俯瞰）');
    for (const b of buildings) {
      const pct = b.pct !== null ? ` · ${b.pct}%` : '';
      const tag = b.active ? ' [在建]' : '';
      addOpt(b.key, `${b.name}${tag} (${b.size.join('×')}${pct})`);
    }
    targetSelect.value = [...targetSelect.options].some((o) => o.value === prev) ? prev : 'auto';
  }

  function syncUi() {
    if (!root) return;
    for (const [id, btn] of presetButtons) {
      btn.setAttribute('aria-pressed', String(prefs.preset === id));
    }
    for (const [key, row] of sliders) {
      const val = key === 'distance' && prefs.autoDistance && Number.isFinite(smoothDistance)
        ? smoothDistance
        : prefs[key];
      row.input.value = String(val);
      row.out.textContent = `${Number(Number(val).toFixed(1))}${row.unit}`;
    }
    if (autoDistCheck) autoDistCheck.checked = prefs.autoDistance;
    if (boundsCheck) boundsCheck.checked = prefs.showBounds;
    if (focusFadeCheck) focusFadeCheck.checked = prefs.focusFade;
    if (pauseBtn) {
      pauseBtn.textContent = paused ? '继续环绕' : '暂停环绕';
      pauseBtn.disabled = prefs.preset !== 'orbit';
    }
  }

  function syncRehearsalUi() {
    if (!rehearsalBar) return;
    if (!liveRehearsal) {
      rehearsalBar.hidden = true;
      return;
    }
    rehearsalBar.hidden = false;
    const total = liveRehearsal.ctrl.totalSteps;
    const step = Math.max(0, Math.min(total, Math.floor(liveRehearsal.stepFloat)));
    const pct = total > 0 ? Math.round((step / total) * 100) : 100;
    if (rehearsalTitleEl) {
      rehearsalTitleEl.textContent = `施工预演 · ${liveRehearsal.payload.name || liveRehearsal.payload.key}`;
    }
    if (rehearsalPhaseEl) {
      rehearsalPhaseEl.textContent = liveRehearsal.ctrl.getPhaseLabel(step);
    }
    if (rehearsalCounterEl) {
      rehearsalCounterEl.textContent = `${step}/${total} (${pct}%)`;
    }
    if (rehearsalSlider) {
      rehearsalSlider.max = String(total);
      rehearsalSlider.value = String(step);
    }
    if (rehearsalPlayBtn) {
      rehearsalPlayBtn.textContent = liveRehearsal.playing ? '暂停' : step >= total ? '重播' : '播放';
    }
    if (rehearsalSpeedBtn) {
      rehearsalSpeedBtn.textContent = `${liveRehearsal.speed}x`;
    }
  }

  function clearRehearsal() {
    if (liveRehearsal) {
      liveRehearsal.ctrl.dispose();
      liveRehearsal = null;
    }
    syncRehearsalUi();
    scheduleTick();
  }

  function mountRehearsal(rehearsalPayload) {
    clearRehearsal();
    if (!rehearsalPayload || rehearsalPayload.schema !== 'mc-rehearsal/v1') return;
    const ctrl = createLiveRehearsalGroup(rehearsalPayload);
    liveRehearsal = {
      ctrl,
      payload: rehearsalPayload,
      playing: true,
      speed: 4,
      stepFloat: 0,
    };
    const world = getWorld();
    if (world?.scene && ctrl.group.parent !== world.scene) {
      world.scene.add(ctrl.group);
    }
    syncRehearsalUi();
  }

  function updateRehearsalOverlay(world, dt) {
    if (!liveRehearsal || !world?.scene || !world.sceneOrigin) return;
    const { ctrl } = liveRehearsal;
    if (ctrl.group.parent !== world.scene) {
      world.scene.add(ctrl.group);
    }
    if (liveRehearsal.playing && ctrl.totalSteps > 0) {
      const stepsPerSec = 6 * liveRehearsal.speed;
      liveRehearsal.stepFloat = Math.min(ctrl.totalSteps, liveRehearsal.stepFloat + stepsPerSec * dt);
      ctrl.setStep(liveRehearsal.stepFloat);
      if (liveRehearsal.stepFloat >= ctrl.totalSteps) {
        liveRehearsal.playing = false;
      }
      syncRehearsalUi();
    }
    const [ax, ay, az] = ctrl.anchor;
    ctrl.group.position.set(
      world.sceneOrigin.toSceneX(ax),
      world.sceneOrigin.toSceneY(ay),
      world.sceneOrigin.toSceneZ(az),
    );
  }

  function updateWireframe(world, active) {
    if (!world?.scene || !world.sceneOrigin) return;
    const desiredKey = prefs.showBounds && active ? active.bounds.join(',') : '';
    if (!desiredKey) {
      if (wireframeGroup) {
        disposeGroup(wireframeGroup);
        wireframeGroup = null;
        wireframeKey = '';
      }
      return;
    }
    if (wireframeKey !== desiredKey) {
      disposeGroup(wireframeGroup);
      wireframeGroup = buildWireframeGroup(active.bounds);
      world.scene.add(wireframeGroup);
      wireframeKey = desiredKey;
    }
    if (wireframeGroup) {
      const [ox, oy, oz] = wireframeGroup.userData.originWorld;
      wireframeGroup.position.set(
        world.sceneOrigin.toSceneX(ox),
        world.sceneOrigin.toSceneY(oy),
        world.sceneOrigin.toSceneZ(oz),
      );
    }
  }

  // --- Mouse / Touch / Keyboard Controls for God-View ---
  const canvas = document.getElementById('viewer-canvas');
  let drag = null;
  const activeKeys = new Set();
  if (canvas && !hidden) {
    canvas.tabIndex = 0;
    canvas.style.cursor = 'grab';
    canvas.style.touchAction = 'none';
    listen(canvas, 'pointerdown', (e) => {
      if (e.pointerType === 'mouse' && ![0, 1, 2].includes(e.button)) return;
      e.preventDefault();
      canvas.focus({ preventScroll: true });
      const mode = e.button === 1 || e.button === 2 || e.shiftKey ? 'pan' : 'rotate';
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, mode };
      canvas.setPointerCapture?.(e.pointerId);
      canvas.style.cursor = mode === 'pan' ? 'move' : 'grabbing';
      if (prefs.preset === 'orbit') {
        prefs.preset = mode === 'pan' ? 'free' : 'iso';
        savePrefs();
        syncUi();
      }
    });
    listen(canvas, 'pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (drag.mode === 'pan') {
        const az = (prefs.azimuthDeg * Math.PI) / 180;
        const scale = Math.max(0.02, (smoothDistance ?? prefs.distance ?? 24) * 0.0028);
        // Right vector along camera screen X, forward along -camera look horizontal
        const rx = Math.cos(az);
        const rz = -Math.sin(az);
        const fx = -Math.sin(az);
        const fz = -Math.cos(az);
        manualOffset.x = clamp(manualOffset.x + (-dx * rx + dy * fx) * scale, -maxRadius, maxRadius, 0);
        manualOffset.z = clamp(manualOffset.z + (-dx * rz + dy * fz) * scale, -maxRadius, maxRadius, 0);
        prefs.preset = 'free';
      } else {
        prefs.azimuthDeg = ((prefs.azimuthDeg - dx * 0.35) % 360 + 360) % 360;
        prefs.elevationDeg = clamp(prefs.elevationDeg + dy * 0.28, 8, 86, GODVIEW_DEFAULT_ELEVATION_DEG);
      }
      scheduleTick();
    });
    const endDrag = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      canvas.style.cursor = 'grab';
      savePrefs();
      syncUi();
    };
    listen(canvas, 'pointerup', endDrag);
    listen(canvas, 'pointercancel', endDrag);
    listen(canvas, 'contextmenu', (e) => e.preventDefault());
    listen(canvas, 'wheel', (e) => {
      e.preventDefault();
      const d = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 120 : 1);
      const base = smoothDistance ?? prefs.distance ?? 24;
      prefs.autoDistance = false;
      prefs.distance = clamp(base * Math.exp(clamp(d, -240, 240, 0) * 0.0016), 6, 92, 24);
      savePrefs();
      syncUi();
      scheduleTick();
    }, { passive: false });
    listen(canvas, 'dblclick', () => {
      manualOffset = { x: 0, y: 0, z: 0 };
      prefs.preset = 'orbit';
      prefs.autoDistance = true;
      paused = false;
      savePrefs();
      syncUi();
      scheduleTick();
    });
    const flyKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'Space', 'ShiftLeft', 'ShiftRight', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);
    listen(canvas, 'keydown', (e) => {
      if (!flyKeys.has(e.code)) return;
      e.preventDefault();
      activeKeys.add(e.code);
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'Space'].includes(e.code)) {
        prefs.preset = 'free';
        syncUi();
      }
      scheduleTick();
    });
    listen(window, 'keyup', (e) => activeKeys.delete(e.code));
    listen(window, 'blur', () => activeKeys.clear());
  }

  function applyFrame(now = performance.now()) {
    if (disposed) return false;
    const world = getWorld();
    const viewer = getViewer();
    const playerPos = getPlayerPosition();
    if (!world?.camera || !viewer || !playerPos) return false;

    const dt = lastFrameAt === null ? 1 / 60 : Math.max(0.001, Math.min(0.08, (now - lastFrameAt) / 1000));
    lastFrameAt = now;

    // Keyboard aerial flyover
    if (activeKeys.size > 0) {
      const fast = activeKeys.has('ShiftLeft') || activeKeys.has('ShiftRight');
      const speed = (fast ? 34 : 14) * dt;
      const az = (prefs.azimuthDeg * Math.PI) / 180;
      const forward = (activeKeys.has('KeyW') ? 1 : 0) - (activeKeys.has('KeyS') ? 1 : 0);
      const side = (activeKeys.has('KeyD') ? 1 : 0) - (activeKeys.has('KeyA') ? 1 : 0);
      const vert = (activeKeys.has('Space') || activeKeys.has('KeyE') ? 1 : 0) - (activeKeys.has('KeyQ') ? 1 : 0);
      if (forward || side || vert) {
        manualOffset.x = clamp(manualOffset.x + (-Math.sin(az) * forward + Math.cos(az) * side) * speed, -maxRadius, maxRadius, 0);
        manualOffset.z = clamp(manualOffset.z + (-Math.cos(az) * forward - Math.sin(az) * side) * speed, -maxRadius, maxRadius, 0);
        manualOffset.y = clamp(manualOffset.y + vert * speed, -24, 48, 0);
      }
      if (activeKeys.has('ArrowLeft')) prefs.azimuthDeg = (prefs.azimuthDeg - 55 * dt + 360) % 360;
      if (activeKeys.has('ArrowRight')) prefs.azimuthDeg = (prefs.azimuthDeg + 55 * dt) % 360;
      if (activeKeys.has('ArrowUp')) prefs.elevationDeg = clamp(prefs.elevationDeg + 40 * dt, 12, 86, 34);
      if (activeKeys.has('ArrowDown')) prefs.elevationDeg = clamp(prefs.elevationDeg - 40 * dt, 12, 86, 34);
    }

    if (prefs.preset === 'orbit' && !paused && !drag) {
      prefs.azimuthDeg = (prefs.azimuthDeg + prefs.orbitSpeed * dt) % 360;
    }

    const active = resolveActiveBuilding(playerPos);
    const isDroneFollow = Boolean(active?.drone && Array.isArray(active.cameraAt) && Array.isArray(active.target));
    const desiredCenter = isDroneFollow
      ? [active.target[0] + manualOffset.x, active.target[1] + manualOffset.y, active.target[2] + manualOffset.z]
      : active
        ? [active.center[0] + manualOffset.x, active.center[1] + manualOffset.y, active.center[2] + manualOffset.z]
        : [playerPos.x + manualOffset.x, playerPos.y + 2.2 + manualOffset.y, playerPos.z + manualOffset.z];
    const aspect = world.camera.aspect || (window.innerWidth / Math.max(1, window.innerHeight));
    const desiredElev = isDroneFollow
      ? active.droneElevation
      : prefs.preset === 'top' ? Math.max(76, prefs.elevationDeg) : prefs.elevationDeg;
    const desiredDist = isDroneFollow
      ? active.droneDistance
      : prefs.autoDistance
        ? godViewFitDistance(active ? active.size : [12, 9, 12], prefs.fov, aspect, 0.4, desiredElev, 45)
        : (prefs.distance ?? 18);

    const alpha = 1 - Math.exp(-dt / 0.28);
    if (!smoothTarget) {
      smoothTarget = [...desiredCenter];
      smoothDistance = desiredDist;
      smoothElevation = desiredElev;
    } else {
      smoothTarget[0] += (desiredCenter[0] - smoothTarget[0]) * alpha;
      smoothTarget[1] += (desiredCenter[1] - smoothTarget[1]) * alpha;
      smoothTarget[2] += (desiredCenter[2] - smoothTarget[2]) * alpha;
      smoothDistance += (desiredDist - smoothDistance) * alpha;
      smoothElevation += (desiredElev - smoothElevation) * alpha;
    }

    const camPos = godViewCameraPosition(smoothTarget, smoothDistance, prefs.azimuthDeg, smoothElevation);
    // Avoid sitting inside tall jungle tree canopies or foliage right in front of the lens
    const isSolid = (x, y, z) => world.cameraCollisionBlockCache?.isSolidBlock?.(x, y, z) === true;
    const isClearCameraBubble = (x, y, z) => {
      const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          if (isSolid(bx + dx, by, bz + dz) || isSolid(bx + dx, by + 1, bz + dz)) return false;
        }
      }
      return !isSolid(bx, by - 1, bz);
    };
    let lift = 0;
    while (lift < 7) {
      const cy = camPos[1] + lift;
      const sample1 = isClearCameraBubble(camPos[0], cy, camPos[2]);
      const sample2 = isClearCameraBubble(
        camPos[0] + (smoothTarget[0] - camPos[0]) * 0.18,
        cy + (smoothTarget[1] - cy) * 0.18,
        camPos[2] + (smoothTarget[2] - camPos[2]) * 0.18,
      );
      if (sample1 && sample2) break;
      lift += 1.0;
    }
    if (lift > 0) camPos[1] += lift + 0.8;
    const activeSize = active ? active.size : [12, 9, 12];
    const backRadius = Math.hypot(activeSize[0], activeSize[1], activeSize[2]) / 2;
    const actualDist = Math.hypot(camPos[0] - smoothTarget[0], camPos[1] - smoothTarget[1], camPos[2] - smoothTarget[2]);
    if (prefs.focusFade && prefs.preset !== 'top' && actualDist <= 48) {
      const fogNear = Math.max(8, actualDist + backRadius + 4.0);
      const fogFar = fogNear + Math.max(14, Math.min(26, backRadius * 1.2 + 10));
      liveFocusRange = { near: fogNear, far: fogFar };
    } else {
      liveFocusRange = null;
    }
    const dx = smoothTarget[0] - camPos[0];
    const dy = smoothTarget[1] - camPos[1];
    const dz = smoothTarget[2] - camPos[2];
    const flat = Math.hypot(dx, dz);
    const yaw = Math.atan2(-dx, -dz);
    const pitch = Math.atan2(dy, Math.max(1e-4, flat));
    const eye = viewer.playerState?.reactive?.eyeHeight ?? 1.62;

    if (world.reactiveDebugParams) world.reactiveDebugParams.smartCull = false;
    ensureFogLift(world);
    if (world.scene && world.scene.fog) world.scene.fog = null;

    viewer.updateCamera(new Vec3(camPos[0], camPos[1] - eye, camPos[2]), yaw, pitch, { instant: true });
    world.camera.position.set(0, 0, 0);
    setObserverFov?.(prefs.fov);
    world.camera.updateMatrixWorld(true);

    updateWireframe(world, active);
    updateRehearsalOverlay(world, dt);

    if (badgeTitle && badgeMeta) {
      const titleText = isDroneFollow
        ? `无人机侦察 · ${active.name}`
        : active
          ? `上帝视角 · ${active.name}${active.pct !== null ? ` (${active.pct}%)` : ''}`
          : '上帝视角 · 周边鸟瞰';
      const metaText = isDroneFollow
        ? `机位(${Math.round(active.cameraAt[0])},${Math.round(active.cameraAt[1])},${Math.round(active.cameraAt[2])}) → 目标(${Math.round(active.target[0])},${Math.round(active.target[1])},${Math.round(active.target[2])}) · 距离 ${smoothDistance.toFixed(1)} 格`
        : active
          ? `${active.size.join('×')} 格 · 距离 ${smoothDistance.toFixed(1)} 格 · 俯角 ${Math.round(smoothElevation)}°`
          : `主角附近 · 距离 ${smoothDistance.toFixed(1)} 格 · 俯角 ${Math.round(smoothElevation)}°`;
      if (badgeTitle.textContent !== titleText) badgeTitle.textContent = titleText;
      if (badgeMeta.textContent !== metaText) badgeMeta.textContent = metaText;
    }

    if (statusOutput) {
      const modeName = { orbit: '360°环绕', iso: '等轴固定', top: '正顶俯瞰', free: '自由航拍' }[prefs.preset] || prefs.preset;
      const line = `${modeName}${paused && prefs.preset === 'orbit' ? '(暂停)' : ''} · 距离 ${smoothDistance.toFixed(1)} 格 · 俯角 ${Math.round(smoothElevation)}°`;
      if (statusOutput.textContent !== line) statusOutput.textContent = line;
    }

    return true;
  }

  function tick(now) {
    rafId = null;
    if (disposed || document.hidden) return;
    applyFrame(now);
    const needsLoop = (prefs.preset === 'orbit' && !paused) || activeKeys.size > 0 || drag !== null
      || (smoothTarget !== null) || Boolean(liveRehearsal?.playing);
    if (needsLoop) rafId = window.requestAnimationFrame(tick);
  }

  function scheduleTick() {
    if (disposed || rafId !== null || document.hidden) return;
    rafId = window.requestAnimationFrame(tick);
  }

  listen(document, 'visibilitychange', () => {
    if (!document.hidden) {
      lastFrameAt = null;
      scheduleTick();
    }
  });

  function setBuildings(list) {
    buildings = Array.isArray(list) ? list.map(sanitizeBuilding).filter(Boolean) : [];
    rebuildTargetOptions();
    syncUi();
    scheduleTick();
  }

  function applyShowcase(event) {
    const parsed = sanitizeBuilding(event);
    const hasDrone = Array.isArray(event?.cameraAt) && event.cameraAt.length === 3 && event.cameraAt.every(Number.isFinite)
      && Array.isArray(event?.target) && event.target.length === 3 && event.target.every(Number.isFinite);
    if (!parsed && !hasDrone) return;
    if (hasDrone) {
      const target = [...event.target];
      const cameraAt = [...event.cameraAt];
      const dx = cameraAt[0] - target[0];
      const dy = cameraAt[1] - target[1];
      const dz = cameraAt[2] - target[2];
      const droneDistance = Math.max(2, Math.min(96, Math.hypot(dx, dy, dz)));
      const droneAzimuth = (Math.atan2(dx, dz) * 180) / Math.PI;
      const droneElevation = clamp((Math.atan2(dy, Math.max(1e-4, Math.hypot(dx, dz))) * 180) / Math.PI, -80, 86, 35);
      const b = parsed?.bounds ?? [
        Math.floor(target[0]) - 4, Math.floor(target[1]) - 2, Math.floor(target[2]) - 4,
        Math.floor(target[0]) + 4, Math.floor(target[1]) + 4, Math.floor(target[2]) + 4,
      ];
      showcaseOverride = {
        key: parsed?.key ?? 'drone',
        name: (typeof event?.focus === 'string' && event.focus.trim() ? event.focus.trim().slice(0, 32) : parsed?.name) || '指定视角',
        bounds: b,
        size: parsed?.size ?? [9, 7, 9],
        center: target,
        cursor: null,
        total: null,
        pct: null,
        drone: true,
        cameraAt,
        target,
        droneDistance,
        droneElevation,
        expiresAt: Date.now() + (Number.isFinite(event?.durationMs) && event.durationMs > 0
          ? Math.min(180_000, Math.max(8_000, event.durationMs)) : 25_000),
      };
      manualOffset = { x: 0, y: 0, z: 0 };
      prefs.preset = 'iso';
      prefs.azimuthDeg = droneAzimuth;
      prefs.elevationDeg = clamp(droneElevation, 12, 86, 35);
      paused = false;
      syncUi();
      scheduleTick();
      return;
    }
    if (event?.rehearsal?.schema === 'mc-rehearsal/v1') {
      mountRehearsal(event.rehearsal);
    }
    showcaseOverride = {
      ...parsed,
      expiresAt: Number.isFinite(event?.durationMs) && event.durationMs > 0
        ? Date.now() + Math.min(180_000, Math.max(5_000, event.durationMs))
        : null,
    };
    manualOffset = { x: 0, y: 0, z: 0 };
    if (['orbit', 'iso', 'top'].includes(event?.preset)) prefs.preset = event.preset;
    else prefs.preset = 'orbit';
    paused = false;
    prefs.autoDistance = true;
    syncUi();
    scheduleTick();
  }

  function resetScene() {
    showcaseOverride = null;
    lastAutoKey = null;
    smoothTarget = null;
    smoothDistance = null;
    smoothElevation = null;
    manualOffset = { x: 0, y: 0, z: 0 };
    liveFocusRange = null;
    clearRehearsal();
    disposeGroup(wireframeGroup);
    wireframeGroup = null;
    wireframeKey = '';
    setBuildings([]);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (rafId !== null) window.cancelAnimationFrame(rafId);
    rafId = null;
    disposeGroup(wireframeGroup);
    wireframeGroup = null;
    if (liveRehearsal) {
      liveRehearsal.ctrl.dispose();
      liveRehearsal = null;
    }
    detachFogLift();
    for (const [el, event, fn, opts] of listeners) el.removeEventListener(event, fn, opts);
    root?.remove();
    badge?.remove();
    rehearsalBar?.remove();
  }

  rebuildTargetOptions();
  syncUi();
  window.addEventListener('pagehide', dispose, { once: true });

  return {
    applyFrame,
    scheduleTick,
    setBuildings,
    applyShowcase,
    resetScene,
    setRehearsalStep: (step) => {
      if (!liveRehearsal) return false;
      liveRehearsal.playing = false;
      liveRehearsal.stepFloat = Number(step) || 0;
      liveRehearsal.ctrl.setStep(liveRehearsal.stepFloat);
      syncRehearsalUi();
      scheduleTick();
      return true;
    },
    clearRehearsal,
    getState: () => {
      const active = resolveActiveBuilding(getPlayerPosition());
      return {
        preset: prefs.preset,
        azimuthDeg: prefs.azimuthDeg,
        elevationDeg: prefs.elevationDeg,
        distance: smoothDistance ?? prefs.distance,
        fov: prefs.fov,
        paused,
        showBounds: prefs.showBounds,
        buildings: buildings.length,
        activeBuildingKey: active?.key ?? null,
        activeBuildingPct: active?.pct ?? null,
        rehearsalActive: Boolean(liveRehearsal),
        rehearsalStep: liveRehearsal ? Math.floor(liveRehearsal.stepFloat) : null,
        rehearsalTotal: liveRehearsal ? liveRehearsal.ctrl.totalSteps : null,
      };
    },
    dispose,
  };
}
