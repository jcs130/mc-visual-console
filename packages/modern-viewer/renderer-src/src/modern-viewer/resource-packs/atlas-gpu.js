import { Texture, CanvasTexture, NearestFilter, LinearFilter, Box2, Vector2 } from 'three';
import { AtlasAnimationClock, blendFrameBytesInto } from './atlas-animation.js';

function bounded(promise, label, timeoutMs) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error(label)), timeoutMs);
  })]).finally(() => clearTimeout(timer));
}

export function resolveAtlasTarget(rowId, target, resources, dstImage) {
  if (!target || !dstImage) return null;
  const atlasJson = target.atlas === 'blocks' ? resources?.blocksAtlasJson : resources?.itemsAtlasJson;
  if (!atlasJson?.textures) return target;
  const bare = String(rowId ?? '').replace(/^minecraft:/, '');
  const stripped = bare.replace(/^(?:block|item)\//, '');
  const entry = atlasJson.textures[stripped] ?? atlasJson.textures[bare] ?? atlasJson.textures[rowId];
  if (!entry || !Number.isFinite(entry.u) || !Number.isFinite(entry.v)) return null;
  const atlasW = Number.isFinite(atlasJson.width) && atlasJson.width > 0 ? atlasJson.width : dstImage.width;
  const atlasH = Number.isFinite(atlasJson.height) && atlasJson.height > 0 ? atlasJson.height : dstImage.height;
  if (!Number.isFinite(atlasW) || !Number.isFinite(atlasH) || atlasW <= 0 || atlasH <= 0) return null;
  const x = Math.round(entry.u * atlasW);
  const y = Math.round(entry.v * atlasH);
  const su = Number.isFinite(entry.su) && entry.su > 0 ? entry.su : atlasJson.suSv;
  const sv = Number.isFinite(entry.sv) && entry.sv > 0 ? entry.sv : atlasJson.suSv;
  const entryW = Number.isFinite(su) && su > 0 ? Math.round(su * atlasW) : target.width;
  const entryH = Number.isFinite(sv) && sv > 0 ? Math.round(sv * atlasH) : target.height;
  if (entryW < target.width || entryH < target.height) return null;
  if (x < 0 || y < 0 || x + target.width > dstImage.width || y + target.height > dstImage.height) return null;
  return { atlas: target.atlas, x, y, width: target.width, height: target.height };
}

export async function installAtlasAnimations(world, {
  fetcher = fetch, decodeImage = blob => createImageBitmap(blob, { premultiplyAlpha: 'none' }),
  createCanvas = () => document.createElement('canvas'), onProgress = () => {}, timeoutMs = 12000,
} = {}) {
  const abort = new AbortController(), sources = new Map();
  const progress = { loading: true, phase: 'manifest', loaded: 0, total: 0, active: [], errors: 0 };
  const publish = () => onProgress({ ...progress, active: [...progress.active] });
  const get = async url => {
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(timeoutMs)]);
    const response = await bounded(fetcher(url, { signal }), 'ATLAS_FETCH_TIMEOUT:' + url, timeoutMs);
    if (!response.ok) throw Error('ATLAS_HTTP_' + response.status + ':' + url);
    return response;
  };
  publish();
  const bundled = globalThis.bundledAtlasAnimationManifest;
  const spec = bundled === null
    ? { schemaVersion: 1, sprites: [] }
    : (bundled ?? await get('/atlas-animations.json').then(r => r.json()).catch(err => {
        if (String(err?.message ?? err).includes('ATLAS_HTTP_404')) return { schemaVersion: 1, sprites: [] };
        throw err;
      }));
  if (spec.schemaVersion !== 1) throw Error('ATLAS_ANIMATION_SCHEMA');
  const clock = new AtlasAnimationClock(spec.sprites);
  progress.phase = 'images';
  progress.total = clock.rows.length;
  let cursor = 0;
  async function loadImages() {
    while (cursor < clock.rows.length) {
      const row = clock.rows[cursor++];
      progress.active.push(row.url);
      publish();
      try {
        if (!/^\/textures\/[0-9.]+\/[a-z0-9_./-]+\.png$/.test(row.url) || row.url.includes('..')) throw Error('ANIMATION_IMAGE_PATH');
        const blob = await (await get(row.url)).blob();
        const image = await bounded(decodeImage(blob), 'ATLAS_DECODE_TIMEOUT:' + row.url, timeoutMs);
        if (image.width !== row.width || image.height !== row.height) {
          image.close?.();
          throw Error('ANIMATION_IMAGE_DIMENSION:' + row.url);
        }
        const texture = new Texture(image);
        texture.flipY = texture.generateMipmaps = false;
        texture.minFilter = texture.magFilter = NearestFilter;
        texture.needsUpdate = true;
        const source = { texture, image, frames: new Map() };
        const { frameWidth: w, frameHeight: h, columns } = row.animation;
        const sheet = createCanvas();
        sheet.width = image.width; sheet.height = image.height;
        const sheetCtx = sheet.getContext('2d', { willReadFrequently: true });
        if (sheetCtx) {
          sheetCtx.drawImage(image, 0, 0);
          for (const { index } of row.animation.frames) {
            if (!source.frames.has(index)) {
              source.frames.set(index, sheetCtx.getImageData(index % columns * w, Math.floor(index / columns) * h, w, h));
            }
          }
        }
        if (row.animation.interpolate) {
          const canvas = createCanvas();
          canvas.width = w; canvas.height = h;
          source.ctx = canvas.getContext('2d');
          source.output = source.ctx ? source.ctx.createImageData(w, h) : { data: new Uint8ClampedArray(w * h * 4) };
          source.blend = new CanvasTexture(canvas);
          source.blend.flipY = source.blend.generateMipmaps = false;
          source.blend.minFilter = source.blend.magFilter = NearestFilter;
        }
        sources.set(row.id, source);
        progress.loaded++;
      } catch (error) {
        // Preserve the atlas's original first frame for this sprite. Independent sprites continue.
        progress.errors++;
        progress.lastError = String(error.message);
        console.warn('Atlas sprite unavailable:', row.id, progress.lastError);
      } finally {
        progress.active = progress.active.filter(url => url !== row.url);
        publish();
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, clock.rows.length) }, loadImages));
  progress.loading = false; progress.phase = 'ready'; publish();
  const stats = { loading: false, sprites: sources.size, remapped: 0, skipped: 0, copies: 0, frames: 0, errors: progress.errors, lastError: progress.lastError };
  const previous = world.scene.onBeforeRender, start = performance.now();
  const region = new Box2(), position = new Vector2();
  const UPDATE_INTERVAL_MS = 100; // 10 Hz update cadence (keeps 20-tick/s animation speed while halving GPU uploads)
  let lastAdvanceAt = -UPDATE_INTERVAL_MS, lastTick = -1, blocks, items, blocksAtlasJson, itemsAtlasJson;
  const resolvedTargets = new Map();
  function refreshResolvedTargets(resources) {
    resolvedTargets.clear();
    let remapped = 0, skipped = 0;
    for (const row of clock.rows) {
      if (!sources.has(row.id)) continue;
      for (const target of row.targets) {
        const dst = target.atlas === 'blocks' ? blocks : items;
        if (!dst?.image) continue;
        const resolved = resolveAtlasTarget(row.id, target, resources, dst.image);
        resolvedTargets.set(target, resolved);
        if (resolved) {
          if (resolved.x !== target.x || resolved.y !== target.y) remapped++;
        } else {
          skipped++;
        }
      }
    }
    stats.remapped = remapped;
    stats.skipped = skipped;
  }
  function uploadDirectBatch(gl, webglTex, dst, batch) {
    gl.bindTexture(gl.TEXTURE_2D, webglTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    for (const { row, target, frame } of batch) {
      const source = sources.get(row.id);
      const a = source.frames.get(frame.index);
      if (!a) continue;
      let pixels = a.data;
      if (source.blend && frame.blend > 0) {
        const b = source.frames.get(frame.nextIndex) ?? a;
        pixels = blendFrameBytesInto(a.data, b.data, frame.blend, source.output.data);
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, target.x, target.y, target.width, target.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      stats.copies++;
    }
    if (![NearestFilter, LinearFilter].includes(dst.minFilter)) {
      gl.generateMipmap(gl.TEXTURE_2D);
    }
  }
  function advance(now) {
    if (now - lastAdvanceAt < UPDATE_INTERVAL_MS) return;
    const tick = Math.floor((now - start) / 50);
    if (tick === lastTick) return;
    lastAdvanceAt = now;
    lastTick = tick;
    const resources = world.resourcesManager?.currentResources ?? null;
    if (
      blocks !== world.material?.map ||
      items !== world.itemsTexture ||
      blocksAtlasJson !== resources?.blocksAtlasJson ||
      itemsAtlasJson !== resources?.itemsAtlasJson
    ) {
      blocks = world.material?.map;
      items = world.itemsTexture;
      blocksAtlasJson = resources?.blocksAtlasJson;
      itemsAtlasJson = resources?.itemsAtlasJson;
      refreshResolvedTargets(resources);
      for (const row of clock.rows) row.last = null;
    }
    const copies = [], last = {};
    clock.tick(tick, copy => {
      if (!sources.has(copy.row.id)) return;
      const dst = copy.target.atlas === 'blocks' ? blocks : items;
      if (!dst?.image) return;
      const resolved = resolvedTargets.has(copy.target)
        ? resolvedTargets.get(copy.target)
        : resolveAtlasTarget(copy.row.id, copy.target, resources, dst.image);
      if (!resolved) return;
      const { x, y, width, height } = resolved;
      if (x + width > dst.image.width || y + height > dst.image.height) {
        const message = 'ANIMATION_DESTINATION_MISMATCH:' + copy.row.id;
        if (stats.lastError !== message) { stats.errors++; stats.lastError = message; }
        return;
      }
      last[resolved.atlas] = copies.length;
      copies.push({ ...copy, target: resolved, dst });
    });
    if (copies.length === 0) return;
    const gl = world.renderer?.getContext?.();
    const props = world.renderer?.properties;
    const byAtlas = new Map();
    const fallbackCopies = [];
    for (const [i, item] of copies.entries()) {
      const webglTex = gl && props?.get?.(item.dst)?.__webglTexture;
      const source = sources.get(item.row.id);
      if (webglTex && source?.frames?.size > 0) {
        let bucket = byAtlas.get(item.dst);
        if (!bucket) { bucket = { webglTex, dst: item.dst, items: [] }; byAtlas.set(item.dst, bucket); }
        bucket.items.push(item);
      } else {
        fallbackCopies.push([i, item]);
      }
    }
    if (byAtlas.size > 0 && gl) {
      for (const { webglTex, dst, items: batch } of byAtlas.values()) {
        uploadDirectBatch(gl, webglTex, dst, batch);
      }
      // Restore Three.js cached texture binding state without calling gl.getParameter().
      world.renderer?.state?.reset?.();
    }
    for (const [i, { row, target, frame, x, y, dst }] of fallbackCopies) {
      const source = sources.get(row.id);
      let tex = source.texture, box = region;
      region.min.set(x, y); region.max.set(x + target.width, y + target.height);
      if (source.blend) {
        const a = source.frames.get(frame.index), b = source.frames.get(frame.nextIndex);
        blendFrameBytesInto(a.data, b.data, frame.blend, source.output.data);
        source.ctx?.putImageData(source.output, 0, 0);
        source.blend.needsUpdate = true;
        tex = source.blend; box = null;
      }
      const original = dst.generateMipmaps;
      dst.generateMipmaps = last[target.atlas] === i && ![NearestFilter, LinearFilter].includes(dst.minFilter);
      try {
        world.renderer.copyTextureToTexture(tex, dst, box, position.set(target.x, target.y));
        stats.copies++;
      } finally { dst.generateMipmaps = original; }
    }
    stats.frames++;
  }
  function render(...args) {
    try { advance(performance.now()); } catch (error) {
      stats.errors++; stats.lastError = String(error.message);
      if (stats.errors === 1) console.warn('Atlas animation failed', stats.lastError);
    }
    return previous?.apply(this, args);
  }
  world.scene.onBeforeRender = render;
  return { stats: () => ({ ...stats }), dispose() {
    if (world.scene.onBeforeRender === render) world.scene.onBeforeRender = previous;
    abort.abort();
    for (const s of sources.values()) { s.texture.dispose(); s.blend?.dispose(); s.image.close?.(); }
    sources.clear();
  } };
}
