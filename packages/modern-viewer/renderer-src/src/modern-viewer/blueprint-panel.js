import { BoxGeometry, Color, InstancedBufferAttribute, InstancedMesh, Matrix4, ShaderMaterial } from 'three';

const legend = {
  '+': ['已建', '#57dbb1'], '-': ['缺少', '#68d7ff'], '!': ['错放', '#ffba4a'],
  x: ['多余', '#ff626e'], '~': ['图外', '#8295ad'], '?': ['未知', '#e3e8f2'], '.': ['空位', '#24384b'],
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

// A single instanced pass across all floors. The real world's depth buffer occludes
// the overlay. No picking, scene lights, shadow maps or changes to the voxel data.
export function createSiteOverlay(site, mode = 'all', firstPerson = false) {
  const report = inspectSite(site);
  if (!report || mode === 'off') return null;
  const codes = mode === 'all' ? '+-!x' : '-!x';
  const count = [...codes].reduce((n, key) => n + report.counts[key], 0);
  if (!count) return null;
  const geometry = new BoxGeometry(1, 1, 1);
  const density = new Float32Array(count);
  geometry.setAttribute('fillAlpha', new InstancedBufferAttribute(density, 1));
  const material = new ShaderMaterial({
    transparent: true, depthTest: true, depthWrite: false, toneMapped: false,
    uniforms: { localView: { value: firstPerson ? 1 : 0 } },
    vertexShader: `
      uniform float localView;
      varying float distanceFade;
      attribute float fillAlpha;
      varying vec2 cellUv;
      varying vec4 tint;
      void main() {
        cellUv = uv;
        tint = vec4(instanceColor, fillAlpha);
        vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        distanceFade = 1.0 - localView * smoothstep(8.0, 17.0, length(mv.xyz));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying float distanceFade;
      varying vec2 cellUv;
      varying vec4 tint;
      void main() {
        vec2 d = min(cellUv, 1.0 - cellUv) / max(fwidth(cellUv), vec2(0.0001));
        float edge = 1.0 - smoothstep(0.25, 1.4, min(d.x, d.y));
        float alpha = mix(tint.a, tint.a < 0.05 ? 0.30 : 0.88, edge);
        gl_FragColor = vec4(tint.rgb, alpha * distanceFade);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new InstancedMesh(geometry, material, count);
  mesh.name = 'blueprint-site-check';
  mesh.renderOrder = 19;
  mesh.raycast = () => {};
  const colors = Object.fromEntries([...codes].map(k => [k, new Color(legend[k][1])]));
  const matrix = new Matrix4(), width = site.size[0];
  let j = 0;
  for (let y = 0; y < site.layers.length; y++) {
    const layer = site.layers[y];
    for (let i = 0; i < layer.length; i++) {
      const c = layer[i];
      if (!colors[c]) continue;
      const size = c === '-' ? .966 : 1.008;
      matrix.makeScale(size, size, size).setPosition(i % width + .5, y + .5, Math.floor(i / width) + .5);
      mesh.setMatrixAt(j, matrix);
      mesh.setColorAt(j, colors[c]);
      density[j++] = c === '+' ? .025 : c === '-' ? .09 : .23;
    }
  }
  return mesh;
}

export function attachSiteOverlay(origin, site, mode, firstPerson = false) {
  if (!origin?.addAndTrack) return;
  const mesh = createSiteOverlay(site, mode, firstPerson);
  if (!mesh) return;
  origin.addAndTrack(mesh);
  // SceneOrigin proxies position.set and subtracts the floating origin itself.
  mesh.position.set(...site.anchor);
  return () => {
    origin.removeAndUntrack(mesh);
    mesh.dispose();
    mesh.geometry.dispose();
    mesh.material.dispose();
  };
}

export function installBlueprintPanel(socket, layout, godState = () => null, firstPerson = false) {
  function node(parent, tag, text = '') {
    const el = document.createElement(tag);
    el.textContent = text;
    parent.append(el);
    return el;
  }
  node(document.head, 'style').textContent = `
#viewer-blueprint{font:500 12px/1.4 system-ui,sans-serif;color:#edf7fc;font-variant-numeric:tabular-nums}
@media(max-height:850px){#viewer-blueprint{order:-1;padding:6px}}
#viewer-blueprint :is(header,footer){display:flex;align-items:center;justify-content:space-between;gap:4px}
#viewer-blueprint strong{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#viewer-blueprint b{color:#70ecc1;white-space:nowrap}
#viewer-blueprint small{display:flex;flex-wrap:wrap;gap:2px 8px;font-size:11px}
#viewer-blueprint button{color:inherit;background:#90c6ee12;border:1px solid #b8d8ff36;border-radius:5px;white-space:nowrap;font:inherit;cursor:pointer;padding:2px 6px}
#viewer-blueprint button:hover{background:#296071}
#viewer-blueprint progress{display:block;width:100%;height:4px;margin:6px 0;appearance:none;accent-color:#57dbb1}
#viewer-blueprint progress::-webkit-progress-bar{background:#284157;border-radius:2px}
#viewer-blueprint progress::-webkit-progress-value{background:#57dbb1;border-radius:2px}
`;
  const panel = node(document.body, 'section');
  panel.id = 'viewer-blueprint';
  panel.setAttribute('aria-label', '建筑三维实测进度');
  panel.hidden = true;
  const head = node(panel, 'header'), title = node(head, 'strong'), fraction = node(head, 'b');
  const bar = node(panel, 'progress'), foot = node(panel, 'footer'), counts = node(foot, 'small');
  const toggle = node(foot, 'button');
  toggle.type = 'button';
  toggle.title = '切换整栋对照、仅显示差异或隐藏三维标记';
  const labels = { all: '三维对照', diff: '仅差异', off: '已隐藏' };
  let mode = 'all', site, attached, signature, detach, pending, timer, generation = 0;
  function show(next) {
    site = next;
    const origin = globalThis.world?.sceneOrigin;
    const view = godState();
    const ok = next && layout.visible('blueprint') && !view?.rehearsalActive
      && (!view?.activeBuildingKey || view.activeBuildingKey === next.key);
    const key = ok && JSON.stringify([mode, next.key, next.name, next.anchor, next.size, next.matched, next.total, next.layers]);
    if (key && key === signature && origin === attached) return;
    detach?.(); detach = signature = attached = null;
    const report = ok && inspectSite(next);
    panel.hidden = !report;
    if (!report) return;
    signature = key;
    title.textContent = title.title = next.name;
    const pct = Math.floor(next.matched * 100 / next.total);
    fraction.textContent = next.matched + '/' + next.total + ' · ' + pct + '%';
    bar.max = next.total; bar.value = next.matched;
    bar.setAttribute('aria-label', '按实际匹配方块计算的进度');
    counts.replaceChildren();
    for (const c of '+-!x?') {
      if (!report.counts[c]) continue;
      node(counts, 'span', legend[c][0] + ' ' + report.counts[c]).style.color = legend[c][1];
    }
    toggle.textContent = labels[mode];
    attached = origin;
    detach = attachSiteOverlay(origin, next, mode, firstPerson);
  }
  toggle.onclick = () => {
    mode = mode === 'all' ? 'diff' : mode === 'diff' ? 'off' : 'all';
    show(site);
  };
  for (const event of ['pointerdown', 'mousedown', 'click', 'wheel']) panel.addEventListener(event, e => e.stopPropagation());
  function schedule(ms) {
    clearTimeout(timer);
    if (socket.connected && layout.visible('blueprint')) timer = setTimeout(poll, ms);
  }
  function reset() {
    ++generation; clearTimeout(timer); pending?.abort(); pending = null; show(null);
  }
  async function poll() {
    if (!socket.connected || pending || !layout.visible('blueprint')) return;
    const epoch = generation;
    const controller = new AbortController();
    pending = controller;
    const timeout = setTimeout(() => controller.abort(), 4500);
    try {
      const response = await fetch('/buildings/diff', {cache: 'no-store', signal: controller.signal});
      const next = response.ok ? (await response.json()).site : null;
      if (generation === epoch) show(next);
    } catch {
      if (generation === epoch) show(null);
    } finally {
      clearTimeout(timeout);
      if (generation === epoch) { pending = null; schedule(site ? 3000 : 9000); }
    }
  }
  let wasVisible = layout.visible('blueprint');
  const observer = new MutationObserver(() => {
    const visible = layout.visible('blueprint');
    if (visible === wasVisible) return;
    wasVisible = visible;
    if (visible) schedule(0);
    else reset();
  });
  observer.observe(document.body, { attributes: true, attributeFilter: ['data-viewer-clean'] });
  socket.on('connect', () => schedule(0));
  socket.on('disconnect', reset);
  socket.on('viewerReset', () => { reset(); schedule(350); });
  socket.on('buildingCatalog', () => schedule(150));
  schedule(0);
}
