/** Read-only RTS style cues: green is planned movement, red is an actual attack command. */
function cortiInstallTacticalOverlay(socket) {
  const canvas = document.getElementById('corti-tactical-canvas');
  const legend = document.getElementById('corti-tactical-legend');
  if (!canvas || !legend) return;
  const context = canvas.getContext('2d');
  if (!context) return;
  let route = { points: [], goal: null, status: 'done' };
  let attack = null;
  let legendKey = '';
  let rafId = 0;
  let lastDrawAt = 0;
  let canvasActive = false;
  let scratchVec = null;
  const finitePoint = (value) => value && ['x', 'y', 'z'].every(axis => Number.isFinite(value[axis]));
  const hasOverlayContent = () => (Array.isArray(route.points) && route.points.length > 1) || finitePoint(route.goal) || Boolean(attack);
  const updateLegend = () => {
    const self = pendingAvatarState?.entity?.pos || latestPosition?.pos;
    const goal = finitePoint(route.goal) ? route.goal : null;
    const distance = goal && finitePoint(self)
      ? Math.round(Math.hypot(goal.x - self.x, goal.z - self.z)) : null;
    const moveLabel = goal ? `● 前往 ${Math.round(goal.x)}, ${Math.round(goal.z)}${distance === null ? '' : ` · ${distance} 格`}`
      : route.points.length > 1 ? '● 正在规划路线' : '';
    const attackLabel = attack ? `◎ 攻击 ${String(attack.name || '目标').slice(0, 32)}` : '';
    const nextLegendKey = `${moveLabel}|${attackLabel}`;
    if (nextLegendKey !== legendKey) {
      legendKey = nextLegendKey;
      legend.replaceChildren();
      if (moveLabel) {
        const line = document.createElement('span');
        line.className = 'corti-tactical-move'; line.textContent = moveLabel; legend.append(line);
      }
      if (attackLabel) {
        const line = document.createElement('span');
        line.className = 'corti-tactical-attack'; line.textContent = attackLabel; legend.append(line);
      }
      legend.hidden = !legend.childElementCount;
    }
  };
  const sleepCanvas = () => {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    if (canvasActive || canvas.width > 1 || canvas.height > 1) {
      canvas.width = 1;
      canvas.height = 1;
      canvas.style.display = 'none';
      canvasActive = false;
    }
  };
  const wakeDraw = () => {
    updateLegend();
    if (!hasOverlayContent()) {
      sleepCanvas();
      return;
    }
    if (!canvasActive) {
      canvas.style.display = '';
      canvasActive = true;
    }
    lastDrawAt = 0;
    if (!rafId) rafId = requestAnimationFrame(draw);
  };
  const onRoute = (value) => {
    route = value && Array.isArray(value.points) && value.points.length <= 64
      ? value : { points: [], goal: null, status: 'done' };
    wakeDraw();
  };
  const onAttack = (value) => {
    if (!Number.isSafeInteger(value?.id) || !finitePoint(value.position)) return;
    attack = { ...value, at: performance.now() };
    wakeDraw();
  };
  socket.on('tacticalRoute', onRoute);
  socket.on('tacticalAttack', onAttack);
  socket.on('connect', () => { route = { points: [], goal: null, status: 'done' }; attack = null; wakeDraw(); });

  const project = (point, world, three, width, height) => {
    if (!finitePoint(point)) return null;
    const origin = world.sceneOrigin;
    if (!scratchVec) scratchVec = new three.Vector3();
    scratchVec.set(origin.toSceneX(point.x), origin.toSceneY(point.y), origin.toSceneZ(point.z)).project(world.camera);
    if (scratchVec.z < -1 || scratchVec.z > 1 || Math.abs(scratchVec.x) > 1.5 || Math.abs(scratchVec.y) > 1.5) return null;
    return { x: (scratchVec.x + 1) * width / 2, y: (1 - scratchVec.y) * height / 2 };
  };
  const draw = (now = performance.now()) => {
    rafId = 0;
    if (attack && now - attack.at > 1_650) attack = null;
    updateLegend();
    if (!hasOverlayContent()) {
      sleepCanvas();
      return;
    }
    rafId = requestAnimationFrame(draw);
    // Throttle tactical overlay redraws to ~20Hz so the full-screen 2D canvas does not starve WebGL compositing.
    if (lastDrawAt && now - lastDrawAt < 50) return;
    lastDrawAt = now;
    const width = window.innerWidth, height = window.innerHeight;
    const scale = Math.min(1.25, window.devicePixelRatio || 1);
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW; canvas.height = targetH;
    }
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.clearRect(0, 0, width, height);
    const world = globalThis.world, three = globalThis.THREE;
    const self = pendingAvatarState?.entity?.pos || latestPosition?.pos;
    const goal = finitePoint(route.goal) ? route.goal : null;
    if (!world?.camera || !world.sceneOrigin || !three?.Vector3) return;
    world.camera.updateMatrixWorld?.();
    const points = route.points.map(point => project({ ...point, y: point.y + .22 }, world, three, width, height));
    if (points.length > 1) {
      context.beginPath();
      let drawing = false;
      for (const point of points) {
        if (!point) { drawing = false; continue; }
        if (drawing) context.lineTo(point.x, point.y);
        else context.moveTo(point.x, point.y);
        drawing = true;
      }
      context.lineJoin = 'round';
      context.strokeStyle = 'rgba(12, 243, 152, 0.28)';
      context.lineWidth = 7;
      context.stroke();
      context.strokeStyle = '#55eaa0';
      context.lineWidth = 3;
      context.stroke();
    }
    const endpoint = project(goal || route.points.at(-1), world, three, width, height);
    if (endpoint && (goal || route.points.length > 1)) {
      context.beginPath(); context.arc(endpoint.x, endpoint.y, 8, 0, Math.PI * 2);
      context.strokeStyle = '#b9ffd7'; context.lineWidth = 2; context.stroke();
    }
    if (!attack) return;
    const liveTarget = entityCache.get(String(attack.id))?.pos;
    const target = project(liveTarget || attack.position, world, three, width, height);
    if (!target) return;
    const origin = project(self, world, three, width, height) || { x: width / 2, y: height / 2 };
    context.beginPath(); context.moveTo(origin.x, origin.y); context.lineTo(target.x, target.y);
    context.setLineDash([8, 6]); context.strokeStyle = '#ff6666'; context.lineWidth = 2;
    context.stroke(); context.setLineDash([]);
    const ringRadius = 15 + 4 * Math.sin(now / 95);
    context.beginPath(); context.arc(target.x, target.y, ringRadius, 0, Math.PI * 2);
    context.strokeStyle = 'rgba(255, 48, 48, 0.32)'; context.lineWidth = 7; context.stroke();
    context.strokeStyle = '#ff4c58'; context.lineWidth = 3; context.stroke();
  };
  sleepCanvas();
  updateLegend();
}

cortiInstallTacticalOverlay(socket);
