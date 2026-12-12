import { BufferGeometry, Float32BufferAttribute, LineBasicMaterial, LineSegments } from 'three';

const legend = {
  '+': ['已建', '#57dbb1'], '-': ['缺少', '#ffc260'], '!': ['错放', '#ff7782'],
  x: ['多余', '#d898ff'], '~': ['图外', '#8295ad'], '?': ['未知', '#e3e8f2'], '.': ['空位', '#24384b'],
};

export function inspectSite(site) {
  if (!site || typeof site.key !== 'string' || typeof site.name !== 'string'
    || !Array.isArray(site.size) || site.size.length !== 3 || !site.size.every(n => Number.isInteger(n) && n > 0 && n <= 128)
    || !Array.isArray(site.anchor) || site.anchor.length !== 3 || !site.anchor.every(Number.isSafeInteger)
    || !Number.isSafeInteger(site.matched) || !Number.isSafeInteger(site.total) || site.matched < 0
    || site.matched > site.total || site.total < 1) return null;
  const [width, height, depth] = site.size;
  if (width * height * depth > 65536 || site.total > width * height * depth
    || !Array.isArray(site.layers) || site.layers.length !== height) return null;
  const counts = Object.fromEntries(Object.keys(legend).map(key => [key, 0]));
  let first = -1;
  for (let y = 0; y < height; y++) {
    const cells = site.layers[y];
    if (typeof cells !== 'string' || cells.length !== width * depth) return null;
    for (const c of cells) {
      if (!Object.hasOwn(counts, c)) return null;
      counts[c]++;
    }
    if (first === -1 && /[-!x]/.test(cells)) first = y;
  }
  return { counts, first: Math.max(0, first) };
}

// One batched wireframe per selected floor. No meshes in the game or the agent's capture scene.
function markLayer(site, y) {
  const origin = globalThis.world?.sceneOrigin;
  if (!origin?.addAndTrack) return;
  const points = [], colors = [];
  const row = site.layers[y], width = site.size[0];
  for (let i = 0; i < row.length; i++) {
    const c = row[i];
    if (!'+-!x'.includes(c)) continue;
    const x = i % width, z = Math.floor(i / width);
    const rgb = legend[c][1].slice(1).match(/../g).map(n => (parseInt(n, 16) / 255) ** 2.2);
    for (let corner = 0; corner < 8; corner++) for (const bit of [1, 2, 4]) {
      if (corner & bit) continue;
      for (const p of [corner, corner | bit]) {
        points.push(x + (p & 1 ? .96 : .04), p & 2 ? .96 : .04, z + (p & 4 ? .96 : .04));
        colors.push(...rgb);
      }
    }
  }
  if (!points.length) return;
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  const material = new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: .78,
    depthWrite: false, depthTest: false, toneMapped: false });
  const lines = new LineSegments(geometry, material);
  const [ax, ay, az] = site.anchor;
  origin.addAndTrack(lines);
  lines.position.set(origin.toSceneX(ax), origin.toSceneY(ay + y), origin.toSceneZ(az));
  lines.renderOrder = 2000;
  return () => { origin.removeAndUntrack(lines); geometry.dispose(); material.dispose(); };
}

export function installBlueprintPanel(socket, layout) {
  function node(parent, tag, text = '', title = '') {
    const el = document.createElement(tag);
    if (tag === 'button') el.type = 'button';
    el.textContent = text;
    if (title) el.title = title;
    parent.append(el);
    return el;
  }
  const style = node(document.head, "style");
  style.textContent = `
/* Site inspection is local to the viewer and does not resize the game canvas. */
#viewer-blueprint{color:#edfafb;font:500 13px/1.35 system-ui,sans-serif;font-variant-numeric:tabular-nums;user-select:none}
#viewer-blueprint :is(header,footer){display:flex;gap:4px;align-items:center;justify-content:space-between}
#viewer-blueprint strong{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;flex:1}
#viewer-blueprint b{color:#70ecc1;font-size:12px}
#viewer-blueprint button{background:#90c6ee17;color:inherit;border:1px solid #b8d8ff20;border-radius:5px;min-width:22px;padding:2px 4px;cursor:pointer;font:inherit}
#viewer-blueprint button:hover,#viewer-blueprint button[aria-pressed=true]{background:#347774}
#viewer-blueprint button:disabled{opacity:.38;cursor:default}
#viewer-blueprint progress{display:block;width:100%;height:4px;margin:7px 0;appearance:none;accent-color:#57dbb1}
#viewer-blueprint progress::-webkit-progress-bar{background:#284157;border-radius:2px}
#viewer-blueprint progress::-webkit-progress-value{background:#57dbb1;border-radius:2px}
#viewer-blueprint canvas{display:block;position:static;width:100%;height:clamp(78px,13vh,148px);margin:4px auto 8px;cursor:crosshair;background:#08132180;border-radius:4px}
#viewer-blueprint footer button:nth-child(2){flex:1;white-space:nowrap}
#viewer-blueprint .bp-counts{margin:6px 0 3px;display:grid;grid-template-columns:1fr 1fr;gap:2px 6px;text-align:center;font-weight:650}
#viewer-blueprint small{display:block;color:#c0d2df;text-align:center;white-space:nowrap;font-size:11px}
@media(max-height:900px){#viewer-blueprint{font-size:12px;padding:6px}#viewer-blueprint canvas{height:clamp(64px,10vh,85px);margin:2px 0}#viewer-blueprint progress{margin:4px 0}#viewer-blueprint .bp-counts{margin:4px 0;gap:1px;grid-template-columns:repeat(3,1fr);font-size:11px}#viewer-blueprint small{font-size:10px}}
`;
  const panel = node(document.body, 'section');
  panel.id = 'viewer-blueprint';
  panel.setAttribute('aria-label', '建筑蓝图逐层对照');
  panel.hidden = true;
  const head = node(panel, 'header'), heading = node(head, 'strong');
  const fraction = node(head, 'b');
  const fold = node(head, 'button', '−', '收起或展开蓝图');
  const detail = node(panel, 'div');
  const bar = node(detail, 'progress');
  const chart = node(detail, 'canvas');
  chart.width = 440; chart.height = 252;
  const controls = node(detail, 'footer');
  const down = node(controls, 'button', '‹', '下一层');
  const auto = node(controls, 'button', '', '自动定位第一个未完成层');
  const up = node(controls, 'button', '›', '上一层');
  const overlay = node(controls, 'button', '叠图', '在实景中标出本层已建、缺少、错放及多余格');
  const list = node(detail, 'div');
  list.className = 'bp-counts';
  list.title = '全楼统计。多余指蓝图要求留空，图外指蓝图未指定的占用，可能是家具或地形。';
  const tip = node(detail, 'small', '上北下南 · 全楼统计');
  let site, y = 0, manual = false, markers = false, unmark, grid, signature, pending, timer, generation = 0;
  const visible = () => layout.visible('blueprint');
  function draw() {
    unmark?.(); unmark = null;
    if (!site || !visible() || detail.hidden) return;
    const [width, height, depth] = site.size;
    const ctx = chart.getContext('2d');
    ctx.clearRect(0, 0, chart.width, chart.height);
    const step = Math.min(42, chart.width / width, chart.height / depth);
    const left = (chart.width - width * step) / 2, top = (chart.height - depth * step) / 2;
    grid = { left, top, step };
    const cells = site.layers[y];
    for (let i = 0; i < cells.length; i++) {
      const x = left + (i % width) * step, z = top + Math.floor(i / width) * step;
      const state = cells[i], pad = step * .055;
      ctx.fillStyle = legend[state][1];
      ctx.fillRect(x + pad, z + pad, step - pad * 2, step - pad * 2);
      if (state === '-' || state === '~') {
        ctx.fillStyle = state === '-' ? '#473b2d' : '#293649';
        ctx.fillRect(x + step * .18, z + step * .18, step * .64, step * .64);
      }
      if ('?!x'.includes(state) && step >= 12) {
        ctx.fillStyle = '#141e2e'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = 'bold ' + Math.round(step * .68) + 'px sans-serif';
        ctx.fillText(state === 'x' ? '×' : state, x + step / 2, z + step / 2);
      }
    }
    down.disabled = !y; up.disabled = y === height - 1;
    auto.textContent = (manual ? '' : '自动 ') + (y + 1) + '/' + height + ' 层';
    overlay.setAttribute('aria-pressed', String(markers));
    tip.textContent = 'Y ' + (site.anchor[1] + y) + ' · 上北下南 · 全楼统计';
    if (markers) unmark = markLayer(site, y);
  }
  function show(next) {
    const report = inspectSite(next);
    if (!report) { site = null; signature = ''; panel.hidden = true; draw(); return; }
    const key = JSON.stringify([next.key, next.anchor, next.size]);
    if (key === signature && site && site.name === next.name && site.matched === next.matched && site.total === next.total
      && site.layers.every((row, i) => row === next.layers[i])) return;
    if (key !== signature) { signature = key; manual = false; markers = false; }
    site = next; panel.hidden = false;
    heading.textContent = '蓝图 · ' + site.name;
    fraction.textContent = site.matched + '/' + site.total;
    bar.max = site.total; bar.value = site.matched;
    bar.title = '施工主格，不重复计入门和床的从属格';
    list.replaceChildren();
    for (const [code, count] of Object.entries(report.counts)) {
      if (code === '.' || (!count && '?~'.includes(code))) continue;
      const badge = node(list, 'span', legend[code][0] + ' ' + count);
      badge.style.color = legend[code][1];
    }
    if (!manual) y = report.first;
    draw();
  }
  chart.onpointermove = event => {
    if (!site || !grid) return;
    const rect = chart.getBoundingClientRect();
    const x = Math.floor(((event.clientX - rect.left) * chart.width / rect.width - grid.left) / grid.step);
    const z = Math.floor(((event.clientY - rect.top) * chart.height / rect.height - grid.top) / grid.step);
    if (x < 0 || z < 0 || x >= site.size[0] || z >= site.size[2]) return;
    const state = site.layers[y][z * site.size[0] + x];
    tip.textContent = legend[state][0] + ' · ' + [x,y,z].map((n,i) => n + site.anchor[i]).join(', ');
  };
  chart.onpointerleave = () => { if (site) tip.textContent = 'Y ' + (site.anchor[1] + y) + ' · 上北下南 · 全楼统计'; };
  down.onclick = () => { if (y > 0) { manual = true; y--; draw(); } };
  up.onclick = () => { if (site && y + 1 < site.size[1]) { manual = true; y++; draw(); } };
  auto.onclick = () => { manual = false; if (site) { y = inspectSite(site).first; draw(); } };
  overlay.onclick = () => { markers = !markers; draw(); };
  fold.onclick = () => { detail.hidden = !detail.hidden; fold.textContent = detail.hidden ? '+' : '−'; draw(); };
  for (const event of ['pointerdown','mousedown','click','wheel']) panel.addEventListener(event, e => e.stopPropagation());

  function reset() {
    ++generation; clearTimeout(timer); pending?.abort(); pending = null; show(null);
  }
  async function poll() {
    if (!socket.connected || pending) return;
    const epoch = generation;
    const controller = new AbortController();
    pending = controller;
    const timeout = setTimeout(() => controller.abort(), 4500);
    try {
      if (visible()) {
        const response = await fetch('/buildings/diff', { cache: 'no-store', signal: controller.signal });
        const next = response.ok ? (await response.json()).site : null;
        if (epoch === generation) show(next);
      } else show(null);
    } catch { if (epoch === generation) show(null); }
    finally {
      clearTimeout(timeout);
      if (epoch === generation) {
        pending = null;
        timer = setTimeout(poll, site ? 3000 : 9000);
      }
    }
  }
  const observer = new MutationObserver(() => {
    if (!visible()) { unmark?.(); unmark = null; }
    else if (site && markers && !unmark) draw();
  });
  observer.observe(document.body, {attributes:true, attributeFilter:['data-viewer-clean']});
  document.querySelector('[data-viewer-component=blueprint]')?.addEventListener('change', draw);
  socket.on('connect', poll);
  socket.on('disconnect', reset);
  socket.on('viewerReset', reset);
  socket.on('buildingCatalog', () => { clearTimeout(timer); void poll(); });
  if (socket.connected) void poll();
}
