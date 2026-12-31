// Owner-selected presentation for a tracked companion. The local document pins
// BOTH the incoming assignment and the replacement. Never accept either binding
// from the game socket or add private material to the public model picker.
const sha = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const maxBytes = 8 * 1024 * 1024;

// Only a server-recognized companion may use a local projection. The name
// on its nametag, equipment, location and proximity confer no identity.
export function isCompanionCarrier(entity) {
  if (entity?.companionKind !== 'companion' || entity.isSelf || entity.isValid === false ||
      typeof entity.uuid !== 'string' || !Number.isSafeInteger(entity.id)) return false;
  return entity.type === 'player' || entity.name === 'allay' || entity.name === 'minecraft:allay';
}

export function localCompanionSource(doc, location, fetcher = globalThis.fetch) {
  if (location?.hostname !== '127.0.0.1' || !doc?.querySelectorAll) return null;
  const pins = new Map();
  for (const tag of doc.querySelectorAll('meta[name="mc-local-companion"]')) {
    const {subject, asset, model, texture} = tag.dataset;
    if (!uuid.test(subject) || !sha.test(asset) || !sha.test(tag.content) || !model || !texture) continue;
    pins.set(subject, {asset, model, texture, digest:tag.content, projected:tag.dataset.projection==='companion'});
    if (pins.size >= 8) break;
  }
  if (!pins.size) return null;
  const read = pin => pin.data ??= readLocalRig(pin.digest, fetcher).catch(error=>{
    pin.data=null;
    throw error;
  });
  const source = (row, bundle) => {
    const pin = pins.get(row.playerUuid);
    if (!pin || !row.available || !row.renderAvailable || row.mandatory || row.selectionSource ||
        row.source !== 'ysm_native_backend' || row.modelId !== pin.model || row.texture !== pin.texture ||
        row.assetSha256 !== pin.asset || bundle.modelId !== pin.model || bundle.assetSha256 !== pin.asset) return null;
    return read(pin);
  };
  // The same identity can arrive as a player skin or an allay carrier.
  // Both require a local opt-in and the exact pinned UUID.
  if ([...pins.values()].some(pin=>pin.projected)) source.projection = entity => {
    if (!isCompanionCarrier(entity)) return null;
    const pin = pins.get(entity.uuid.toLowerCase());
    return pin?.projected ? {digest:pin.digest, load:()=>read(pin)} : null;
  };
  return source;
}

async function readLocalRig(digest, fetcher) {
  const response = await fetcher('/player-appearances/assets/' + digest + '.json', {
    mode:'same-origin', redirect:'error', credentials:'omit', signal:AbortSignal.timeout(2500),
  });
  if (!response.ok || Number(response.headers.get('content-length')) > maxBytes) throw Error('LOCAL_RIG_UNAVAILABLE');
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > maxBytes) throw Error('LOCAL_RIG_SIZE');
  const actual = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  if (actual !== digest) throw Error('LOCAL_RIG_HASH');
  const source = JSON.parse(new TextDecoder('utf8', {fatal:true}).decode(bytes));
  const {hidden = [], scales = {}} = source;
  if (source.schema !== 'local-bedrock-companion/v1' || typeof source.id !== 'string' ||
      !source.geometry || !source.main?.animations?.idle || !source.png?.startsWith('iVBORw0KGgo') ||
      !Array.isArray(hidden) || hidden.length > 128 || Object.keys(scales).length > 128 ||
      Object.values(scales).some(value => !Number.isFinite(value) || value <= 0 || value > 4))
    throw Error('LOCAL_RIG_INVALID');
  return {...source, digest, hidden, scales};
}
