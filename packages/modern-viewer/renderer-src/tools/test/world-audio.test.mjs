import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import { test } from 'node:test';
import { createViewerMining } from '../../host/viewer-mining.mjs';
import { createSvcVoicePlayback } from '../../src/modern-viewer/svc-voice-playback.js';

const script = await readFile(new URL('../minecraft-viewer-sound.js', import.meta.url), 'utf8');
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };
const variant = (file, extra = {}) => ({ file: `${file}.ogg`, volume: 1, pitch: 1, weight: 1, ...extra });
const sampleManifest = () => ({ minecraftVersion: '1.20.6', assetIndexSha1: 'a'.repeat(40), soundsJsonSha1: 'b'.repeat(40), events: {
  'entity.fishing_bobber.retrieve': [variant('retrieve', { pitch: 2.4 })],
  'entity.item.pickup': [variant('pickup')], 'entity.experience_orb.pickup': [variant('xp')],
  'entity.zombie.hurt': [variant('zombie')], 'block.stone.step': [variant('step')],
  'entity.player.hurt': [variant('hurt')], 'block.stone.place': [variant('placement')],
  'entity.generic.explode': [variant('boom')],
  'block.stone.hit': [variant('hit')], 'entity.generic.eat': [variant('eat')], 'entity.generic.drink': [variant('drink')],
  'entity.player.attack.nodamage': [variant('swing')], 'entity.player.attack.crit': [variant('crit')],
  'block.stone.break': [variant('break')], 'weather.rain': [variant('rain')],
  'entity.player.swim': [variant('swim')], 'entity.player.splash': [variant('splash')],
  'block.fire.ambient': [variant('fire')], 'ui.button.click': [variant('click')],
  'entity.blaze.shoot': [variant('blaze')],
  'music.game': [variant('music', { stream: true })], 'music.end': [variant('end', { stream: true })],
  'music_disc.cat': [variant('record', { stream: true })], 'music.nether.warped_forest': [],
} });
const customCatalog = (id = 'river', title = '暮色河畔') => ({ version: 1,
  tracks: [{ id, title, file: `custom-bgm/${id}-20261005.ogg` }] });
const response = value => ({ ok: true, json: async () => value });
const musicWorld = view => {
  view.socket.emit('position', { pos: { x: 0, y: 64, z: 0 } });
  view.socket.emit('biome', { dimension: 'overworld', name: 'plains' });
};
const musicGain = view => view.media.at(-1).source.destination.destination.gain.value;
class Events {
  constructor() { this.handlers = new Map(); this.dataset = {}; }
  addEventListener(name, fn) { const list = this.handlers.get(name) || []; list.push(fn); this.handlers.set(name, list); }
  removeEventListener(name, fn) { this.handlers.set(name, (this.handlers.get(name) || []).filter(value => value !== fn)); }
  emit(name, ...args) { for (const fn of this.handlers.get(name) || []) fn(...args); }
  setAttribute() {}
  append(...children) { this.children ??= []; this.children.push(...children); }
  remove() { this.removed = true; }
}
function fixture(options = {}) {
  const starts = []; const contexts = []; const media = []; const panners = []; const requests = [];
  const requestOptions = [];
  let clock = 0; let counter = 0;
  const timers = new Map(); const intervals = new Map();
  const button = new Events(); const musicButton = new Events(); const output = new Events();
  const testButton = new Events(); const playMusicButton = new Events();
  const settings = options.audioPanel ? new Events() : null;
  const frames = options.frames ?? [];
  const document = new Events();
  document.getElementById = id => ({ 'corti-sound-toggle': button, 'corti-music-toggle': musicButton,
    'corti-sound-test': testButton, 'corti-music-play': playMusicButton })[id] ?? null;
  document.querySelector = selector => selector === '[data-corti-audio-status]' ? output
    : selector === '.viewer-audio-settings' ? settings : null;
  document.querySelectorAll = selector => selector === 'iframe' ? frames : [];
  document.createElement = () => new Events(); document.baseURI = 'http://viewer.test/';
  const socket = new Events(); socket.connected = true;
  socket.on = socket.addEventListener; socket.off = socket.removeEventListener;
  const window = new Events(); window.dispatchEvent = () => {};
  if (options.audioFrame) {
    window.location = new URL(options.audioFrame.location);
    window.parent = { location: new URL(options.audioFrame.parent) };
    window.top = options.audioFrame.nested ? {} : window.parent;
  }

  const node = () => ({ gain: { value: 1 }, connect(other) { this.destination = other; return other; }, disconnect() {} });
  class AudioContext {
    constructor() { this.state = 'suspended'; this.destination = {}; this.listener = Object.fromEntries([
      'positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ'].map(key => [key, { value: 0 }])); contexts.push(this); }
    async resume() { await options.resume?.(); if (!options.denyUnlock) this.state = 'running'; }
    createGain() { return node(); }
    createPanner() { const value = Object.assign(node(), { positionX: { value: 0 }, positionY: { value: 0 }, positionZ: { value: 0 } }); panners.push(value); return value; }
    createBufferSource() { return Object.assign(node(), { playbackRate: { value: 1 }, start() { starts.push(this); }, stop() { this.stopped = true; this.onended?.(); } }); }
    createBuffer(channels, frames, rate) {
      const data = new Float32Array(frames);
      return { duration: frames / rate, getChannelData: () => data };
    }
    get currentTime() { return clock / 1000; }
    createMediaElementSource(value) { const source = Object.assign(node(), { media: value }); value.source = source; return source; }
    async decodeAudioData(bytes) { return options.decode ? options.decode(bytes) : { bytes, duration: 0.5 }; }
    addEventListener() {} removeEventListener() {}
    async close() { this.state = 'closed'; }
  }
  class Audio extends Events {
    constructor(url) { super(); this.url = url; this.paused = true; media.push(this); }
    async play() { this.paused = false; await options.mediaPlay?.(this); }
    pause() { this.paused = true; }
    removeAttribute() { this.removed = true; }
    load() {}
  }
  window.AudioContext = AudioContext;
  if (options.svc) {
    window.isSecureContext = options.secure !== false;
    window.EncodedAudioChunk = class { constructor(init) { Object.assign(this, init); } };
    window.AudioDecoder = class {
      static async isConfigSupported(config) { return { supported: config.codec === 'opus' && options.codecSupported !== false }; }
      constructor({ output }) { this.output = output; this.decodeQueueSize = 0; }
      configure() { this.state = 'configured'; }
      decode(chunk) {
        this.output({ numberOfChannels: 1, numberOfFrames: 960, sampleRate: 48000,
          copyTo: data => data.fill(new Uint8Array(chunk.data)[0]), close() {} });
      }
      async flush() {}
      close() { this.state = 'closed'; }
    };
  }
  const storage = new Map(Object.entries(options.storage ?? {}));
  const vm = createContext({ window, document, socket, Audio, URL, CustomEvent: class {},
    ...(options.svc ? { cortiCreateSvcVoicePlayback: createSvcVoicePlayback } : {}),
    performance: { now: () => clock }, localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    fetch: async (url, requestConfig) => { requests.push(url); requestOptions.push(requestConfig);
      if (url.endsWith('custom-bgm.json')) return options.customFetch ? options.customFetch()
        : { ok: Boolean(options.customCatalog), json: async () => options.customCatalog };
      return { ok: true, json: async () => url.endsWith('block-sounds.json')
      ? { schemaVersion: 1, minecraftVersion: options.version ?? '1.20.6', blocks: { 'minecraft:stone': { step: 'minecraft:block.stone.step', hit: 'minecraft:block.stone.hit', break: 'minecraft:block.stone.break', place: 'minecraft:block.stone.place', volume: 1, pitch: 1 } } }
      : options.manifest ?? sampleManifest(), arrayBuffer: async () => {
        if (options.failSoundFetch) throw Error('local test failed audio read'); return new ArrayBuffer(1);
      } }; },
    setTimeout: (fn, delay) => { const id = ++counter; timers.set(id, { fn, at: clock + delay }); return id; }, clearTimeout: id => timers.delete(id),
    setInterval: fn => { const id = ++counter; intervals.set(id, fn); return id; }, clearInterval: id => intervals.delete(id),
  });
  runInContext(script.replace("const cortiAudioMinecraftVersion = '1.20.6';", `const cortiAudioMinecraftVersion = '${options.version ?? '1.20.6'}';`), vm);
  return { vm, api: window.cortiWorldAudio, button, musicButton, testButton, playMusicButton, document, window, frames, settings, socket, contexts, media, starts, panners, requests, requestOptions, output, storage,
    async ready() { await flush(); }, async unlock() { document.emit('pointerdown', {}); await flush(); },
    async advance(ms) { clock += ms; for (const [id, timer] of [...timers]) if (timer.at <= clock) { timers.delete(id); timer.fn(); }
      for (const fn of intervals.values()) fn(); await flush(); },
    close() { window.cortiWorldAudio.dispose(); },
  };
}
test('saved SVC opt-in restores without a new gesture and keeps both speakers separate across reconnect', async () => {
  const view = fixture({ svc: true, audioPanel: true, storage: { 'mc-viewer-svc-voice': 'on',
    'corti-viewer-music': 'off', 'corti-viewer-sound': 'off' } });
  const voiceButton = view.settings.children.find(child => Object.hasOwn(child.dataset, 'mcSvcVoiceToggle'));
  const subscriptions = [];
  view.socket.on('svcVoiceSubscribe', value => subscriptions.push(value));
  const send = (self, sequence, value) => view.socket.emit('svcVoice', {
    stream: 4, sequence, self, opus: Uint8Array.of(value).buffer,
  });
  assert.equal(voiceButton.hidden, true);
  view.socket.emit('svcVoiceAvailable', true);
  await view.ready();
  assert.equal(voiceButton.hidden, false);
  assert.equal(voiceButton.textContent, '附近语音 开启');
  assert.deepEqual(subscriptions, [true]);
  send(true, 1, 1);
  send(true, 1, 1);
  send(false, 1, 2);
  assert.equal(view.starts.length, 2);
  assert.equal(view.starts[0].buffer.getChannelData(0)[0], 1);
  assert.equal(view.starts[1].buffer.getChannelData(0)[0], 2);
  assert.equal(view.api.state().svcVoice.scheduled.nearby, 1);
  assert.equal(view.api.state().svcVoice.scheduled.self, 1);
  view.socket.emit('svcVoiceReset');
  assert.ok(view.starts.every(source => source.stopped));
  view.socket.emit('disconnect');
  view.socket.emit('connect');
  send(false, 2, 2);
  assert.equal(view.starts.length, 2);
  view.socket.emit('svcVoiceAvailable', true);
  send(false, 1, 3);
  assert.equal(view.starts.length, 3);
  voiceButton.emit('click');
  assert.deepEqual(subscriptions, [true, true, false]);
  send(false, 2, 2);
  assert.equal(view.starts.length, 3);
  view.close();
});
test('SVC restoration leaves default and explicitly disabled nearby voice off', async () => {
  for (const preference of [undefined, 'off']) {
    const view = fixture({ svc: true, audioPanel: true, storage: { 'mc-viewer-svc-voice': preference,
      'corti-viewer-music': 'off', 'corti-viewer-sound': 'off' } });
    const subscriptions = [];
    view.socket.on('svcVoiceSubscribe', value => subscriptions.push(value));
    view.socket.emit('svcVoiceAvailable', true);
    await view.ready();
    assert.equal(view.contexts.length, 0);
    await view.unlock();
    assert.deepEqual(subscriptions, []);
    assert.equal(view.api.state().svcVoice.enabled, false);
    view.close();
  }
});
test('only the outermost local broadcast frame enables SVC without a saved preference', async () => {
  const live = { location: 'http://127.0.0.1:7793/third/', parent: 'http://127.0.0.1:7793/live/' };
  for (const [frame, manual, expected] of [
    [live, undefined, true],
    [live, 'off', false],
    [{ ...live, nested: true }, undefined, false],
    [{ ...live, parent: 'http://127.0.0.1:7793/other/' }, undefined, false],
    [{ ...live, parent: 'http://127.0.0.1:7800/live/' }, undefined, false],
    [{ location: 'https://viewer.test/third/', parent: 'https://viewer.test/live/' }, undefined, false],
  ]) {
    const view = fixture({ svc: true, audioFrame: frame, storage: {
      'mc-viewer-svc-voice': manual, 'corti-viewer-music': 'off', 'corti-viewer-sound': 'off',
    } });
    const subscriptions = [];
    view.socket.on('svcVoiceSubscribe', value => subscriptions.push(value));
    view.socket.emit('svcVoiceAvailable', true);
    await view.ready();
    assert.equal(view.api.state().svcVoice.enabled, expected);
    assert.deepEqual(subscriptions, expected ? [true] : []);
    assert.equal(view.storage.get('mc-viewer-svc-voice'), manual);
    view.close();
  }
});
test('saved SVC opt-in stays unsubscribed until the browser grants audio playback', async () => {
  const options = { svc: true, audioPanel: true, denyUnlock: true, storage: { 'mc-viewer-svc-voice': 'on',
    'corti-viewer-music': 'off', 'corti-viewer-sound': 'off' } };
  const view = fixture(options);
  const voiceButton = view.settings.children.find(child => Object.hasOwn(child.dataset, 'mcSvcVoiceToggle'));
  const subscriptions = [];
  view.socket.on('svcVoiceSubscribe', value => subscriptions.push(value));
  view.socket.emit('svcVoiceAvailable', true);
  await view.ready();
  assert.equal(view.contexts[0].state, 'suspended');
  assert.equal(voiceButton.textContent, '附近语音 点击开启');
  assert.deepEqual(subscriptions, []);
  options.denyUnlock = false;
  voiceButton.emit('click');
  await view.ready();
  assert.deepEqual(subscriptions, [true]);
  view.close();
});
test('SVC control identifies unsupported browsers without subscribing or affecting game audio', async () => {
  const view = fixture({ svc: true, audioPanel: true, secure: false });
  const voiceButton = view.settings.children.find(child => Object.hasOwn(child.dataset, 'mcSvcVoiceToggle'));
  const subscriptions = [];
  view.socket.on('svcVoiceSubscribe', value => subscriptions.push(value));
  view.socket.emit('svcVoiceAvailable', true);
  await view.ready();
  assert.equal(voiceButton.disabled, true);
  assert.match(voiceButton.title, /HTTPS/);
  await view.unlock();
  assert.deepEqual(subscriptions, []);
  assert.equal(view.api.state().unlocked, true);
  view.close();
});
test('SVC drain acknowledges only after the last scheduled owner audio has ended', async () => {
  const view = fixture({ svc: true, audioPanel: true, storage: { 'mc-viewer-svc-voice': 'on',
    'corti-viewer-music': 'off', 'corti-viewer-sound': 'off' } });
  let protocol;
  view.socket.on('svcVoiceSubscribe', (_, version) => { protocol = version; });
  view.socket.emit('svcVoiceAvailable', true);
  await view.ready();
  assert.equal(protocol, 1);
  const owner = { stream: 4, sequence: 1, self: true, opus: Uint8Array.of(1).buffer };
  view.socket.emit('svcVoice', owner);
  view.socket.emit('svcVoice', { ...owner, self: false });
  assert.equal(view.starts.length, 2);
  const receipts = [];
  view.socket.emit('svcVoiceDrain', 4, row => receipts.push(row.stream));
  await view.ready();
  assert.deepEqual(receipts, []);
  view.starts[0].onended();
  await view.ready();
  assert.deepEqual(receipts, [4]);
  assert.equal(view.starts[1].stopped, undefined);
  view.socket.emit('svcVoice', { ...owner, sequence: 2 });
  assert.equal(view.starts.length, 2, 'a late packet cannot resurrect drained audio');
  view.socket.emit('svcVoice', { ...owner, stream: 5 });
  view.socket.emit('svcVoiceDrain', 5, row => receipts.push(row.stream));
  view.socket.emit('svcVoiceReset');
  await view.ready();
  assert.equal(view.starts[2].stopped, true);
  assert.deepEqual(receipts, [4, 5]);
  view.close();
});
test('audio waits for a browser gesture and preserves vanilla high pitch and zero volume', async () => {
  const view = fixture(); await view.ready();
  assert.equal(view.contexts.length, 0);
  assert.equal(view.api.state().unlocked, false);
  assert.equal(await view.api.play({ name: 'entity.fishing_bobber.retrieve' }), false);
  await view.unlock();
  assert.equal(await view.api.play({ name: 'entity.fishing_bobber.retrieve', volume: 0 }), false);
  assert.equal(await view.api.play({ name: 'minecraft:entity.fishing_bobber.retrieve', volume: 1, pitch: 1 }), true);
  assert.equal(view.starts[0].playbackRate.value, 2.4);
  assert.equal(view.api.state().unlocked, true);
  view.close();
});

test('refresh restores explicitly selected game audio when the browser permits it', async () => {
  const view = fixture({ storage: { 'corti-viewer-sound': 'on', 'corti-viewer-music': 'off' } }); await view.ready();
  assert.equal(view.contexts.length, 1);
  assert.equal(view.api.state().unlocked, true);
  assert.equal(view.api.state().musicEnabled, false);
  assert.equal(await view.api.play({ name: 'entity.zombie.hurt', volume: 1 }), true);
  assert.equal(view.starts.length, 1);
  view.close();
});

test('refresh honors mute and keeps an explicit unlock when the browser suspends saved audio', async () => {
  const muted = fixture({ storage: { 'corti-viewer-sound': 'off', 'corti-viewer-music': 'off' } }); await muted.ready();
  assert.equal(muted.contexts.length, 0);
  muted.close();
  const options = { storage: { 'corti-viewer-sound': 'on', 'corti-viewer-music': 'off' }, denyUnlock: true };
  const view = fixture(options); await view.ready();
  assert.equal(view.api.state().unlocked, false);
  assert.equal(view.button.textContent, '音效 点击开启');
  assert.equal(view.starts.length, 0);
  options.denyUnlock = false; view.button.emit('click'); await flush();
  assert.equal(view.api.state().unlocked, true);
  assert.equal(view.api.state().soundEnabled, true);
  view.close();
});

test('effects-only distribution keeps effects and reports optional music as not installed', async () => {
  const manifest = sampleManifest(); manifest.audioProfile = 'effects-only';
  for (const name of Object.keys(manifest.events)) if (name.startsWith('music.') || name.startsWith('music_disc.')) delete manifest.events[name];
  const view = fixture({ manifest }); await view.ready(); await view.unlock(); musicWorld(view);
  assert.equal(view.api.state().available, true);
  assert.equal(view.api.state().musicIncluded, false);
  assert.equal(view.api.state().musicGate, 'not-installed');
  assert.equal(view.musicButton.textContent, '音乐 未安装');
  assert.equal(await view.api.play({ name: 'music.game', category: 'music' }), false);
  assert.equal(await view.api.play({ name: 'music_disc.cat', category: 'records' }), false);
  assert.equal(view.api.state().evidence.missing, 0);
  assert.equal(await view.api.play({ name: 'entity.zombie.hurt', category: 'hostile' }), true);
  assert.equal(view.starts.length, 1);
  assert.equal(view.media.length, 0);
  view.close();
});
test('an initial sound-button pointer gesture enables audio instead of instantly toggling it off', async () => {
  const view = fixture(); await view.ready();
  view.document.emit('pointerdown', { target: view.button }); await flush();
  assert.equal(view.contexts.length, 0);
  view.button.emit('click'); await flush();
  assert.equal(view.api.state().soundEnabled, true); assert.equal(view.api.state().unlocked, true); view.close();
});
test('denied autoplay remains explicit and incompatible sound resources do not play', async () => {
  const denied = fixture({ denyUnlock: true }); await denied.ready(); await denied.unlock();
  assert.equal(denied.api.state().unlocked, false); assert.match(denied.api.state().error, /浏览器/); denied.close();
  const wrong = fixture({ manifest: { ...sampleManifest(), minecraftVersion: '1.21.1' } }); await wrong.ready(); await wrong.unlock();
  assert.equal(wrong.api.state().available, false); assert.equal(await wrong.api.play({ name: 'block.stone.step' }), false); wrong.close();
});

test('matched 1.21.1 audio accepts its original catalog, decodes local effects and rejects a legacy catalog',async()=>{
  const manifest=JSON.parse(await readFile(new URL('../../../asset-packs/java-1.21.1-sounds/public/sounds/manifest.json',import.meta.url),'utf8'));
  const view=fixture({version:'1.21.1',manifest});await view.ready();await view.unlock();
  assert.equal(view.api.state().available,true);
  assert.equal(view.api.state().manifestEventCount,Object.keys(manifest.events).length);
  assert.equal(await view.api.play({name:'ui.button.click',category:'players'}),true);
  assert.equal(view.starts.length,1);view.close();
  const wrong=fixture({version:'1.21.1',manifest:sampleManifest()});await wrong.ready();await wrong.unlock();
  assert.equal(wrong.api.state().available,false);
  assert.match(runInContext('cortiAudioStatus(window.cortiWorldAudio.state())',wrong.vm),/1.21.1/);wrong.close();
});
test('weighted variants and contextual music respect empty and unknown dimensions', () => {
  const view = fixture();
  assert.equal(runInContext("cortiSoundVariant([{file:'a',weight:1},{file:'b',weight:9}],0.2).file", view.vm), 'b');
  assert.equal(runInContext("cortiMusicEvent({dimension:'minecraft:overworld',biome:'plains'},{'music.game':[{}]})", view.vm), 'music.game');
  assert.equal(runInContext("cortiMusicEvent({dimension:'overworld',biome:'terralith:shrubland'},{'music.game':[{}]})", view.vm), 'music.game');
  assert.equal(runInContext("cortiMusicEvent({dimension:'minecraft:the_nether',biome:'warped_forest'},{'music.nether.warped_forest':[],'music.game':[{}]})", view.vm), null);
  assert.equal(runInContext("cortiMusicEvent({dimension:'custom:moon'},{'music.game':[{}]})", view.vm), null);
  view.close();
});
test('mutable sound catalogues revalidate while immutable OGG files retain normal browser caching', async () => {
  const view = fixture(); await view.ready(); await view.unlock();
  for (const url of ['/sounds/manifest.json', '/sounds/block-sounds.json']) {
    const index = view.requests.indexOf(url);
    assert.equal(view.requestOptions[index].cache, 'no-cache');
  }
  assert.equal(view.output.dataset.audioManifestEvents, String(Object.keys(sampleManifest().events).length));
  assert.equal(view.api.state().manifestEventCount, Object.keys(sampleManifest().events).length);
  assert.equal(await view.api.play({ name: 'entity.item.pickup' }), true);
  const audioIndex = view.requests.indexOf('/sounds/pickup.ogg');
  assert.ok(audioIndex >= 0); assert.equal(view.requestOptions[audioIndex], undefined);
  view.close();
});
test('entity-bound sounds follow their emitter and category mixer retains position', async () => {
  const view = fixture(); await view.ready(); await view.unlock();
  view.socket.emit('position', { pos: { x: 0, y: 64, z: 0 }, yaw: Math.PI / 2, pitch: 0 });
  view.socket.emit('entity', { id: 7, pos: { x: 3, y: 64, z: 4 } });
  view.api.setVolume('hostile', 0.25);
  assert.equal(await view.api.play({ name: 'entity.zombie.hurt', category: 'hostile', entityId: 7 }), true);
  assert.equal(view.panners[0].positionX.value, 3); assert.equal(view.panners[0].destination.gain.value, 0.2);
  view.socket.emit('entityMoved', { id: 7, pos: { x: 6, y: 65, z: 4 } });
  assert.equal(view.panners[0].positionX.value, 6);
  assert.equal(view.contexts[0].listener.forwardX.value, -1);
  assert.equal(await view.api.play({ name: 'entity.zombie.hurt', position: { x: 100, y: 64, z: 0 } }), false);
  view.close();
});
test('named/category stop cancels matching voices and also a pending decode', async () => {
  let resolveDecode;
  const view = fixture({ decode: () => new Promise(resolve => { resolveDecode = resolve; }) }); await view.ready(); await view.unlock();
  const pending = view.api.play({ name: 'entity.zombie.hurt', category: 'hostile' }); await flush();
  assert.equal(view.api.state().voices, 1);
  view.socket.emit('worldSoundStop', { name: 'entity.zombie.hurt', category: 'hostile' });
  resolveDecode({ duration: 1 }); assert.equal(await pending, false); assert.equal(view.starts.length, 0);
  view.close();
});
test('reset and disconnect prevent an old delayed sound from starting', async () => {
  for (const event of ['viewerReset', 'disconnect']) {
    let resolveDecode;
    const view = fixture({ decode: () => new Promise(resolve => { resolveDecode = resolve; }) }); await view.ready(); await view.unlock();
    const pending = view.api.play({ name: 'block.stone.step' }); await flush();
    view.socket.emit(event); resolveDecode({ duration: 1 });
    assert.equal(await pending, false); assert.equal(view.starts.length, 0); assert.equal(view.api.state().voices, 0); view.close();
  }
});
test('music streams without buffer decoding, is independent of effects, and stops on request', async () => {
  const view = fixture(); await view.ready(); await view.unlock();
  assert.equal(await view.api.play({ name: 'music.game', category: 'music' }), true);
  assert.equal(view.media.length, 1); assert.equal(view.media[0].paused, false); assert.equal(view.requests.filter(url => url.endsWith('.ogg')).length, 0);
  view.button.emit('click'); assert.equal(view.api.state().soundEnabled, false);
  assert.equal(view.media[0].paused, false);
  view.musicButton.emit('click'); assert.equal(view.api.state().musicEnabled, false); assert.equal(view.media[0].paused, true);
  assert.equal(view.api.state().voices, 0); view.close();
});
test('client music has a startup wait and a gap between tracks; explicit server music is not overwritten', async () => {
  const view = fixture(); await view.ready(); await view.unlock();
  view.socket.emit('position', { pos: { x: 0, y: 64, z: 0 } });
  view.socket.emit('biome', { dimension: 'minecraft:overworld', name: 'plains' });
  await view.advance(9000); assert.equal(view.media.length, 0);
  await view.advance(30000); assert.equal(view.media.length, 1);
  view.media[0].emit('ended'); await view.advance(1000); assert.equal(view.media.length, 1);
  view.socket.emit('worldSound', { name: 'music.end', category: 'music', volume: 1 }); await flush();
  assert.equal(view.media.length, 2);
  await view.advance(30000); assert.equal(view.media[1].paused, false); view.close();
});

test('audio settings reveal scheduled playback, track names, music mute and master mute', async () => {
  const view = fixture(); await view.ready(); await view.unlock();
  view.socket.emit('position', { pos: { x: 0, y: 64, z: 0 } });
  view.socket.emit('biome', { dimension: 'overworld', name: 'plains' });
  await view.advance(1000);
  assert.match(view.musicButton.textContent, /音乐 \d+:\d{2}/);
  assert.match(view.output.textContent, /后播放/);
  await view.advance(31000);
  assert.equal(view.musicButton.textContent, '音乐 播放中');
  assert.match(view.output.textContent, /正在播放：Music/);
  view.api.setVolume('music', 0);
  assert.equal(view.musicButton.textContent, '音乐 静音');
  assert.match(view.output.textContent, /背景音乐已静音/);
  view.api.setVolume('master', 0);
  assert.match(view.output.textContent, /总音量为零/);
  view.close();
});

test('explicit music play unlocks the browser, skips the wait and never overlaps tracks or records', async () => {
  const view = fixture(); await view.ready();
  view.socket.emit('position', { pos: { x: 0, y: 64, z: 0 } });
  view.socket.emit('biome', { dimension: 'overworld', name: 'plains' });
  view.document.emit('pointerdown', { target: view.playMusicButton }); await flush();
  assert.equal(view.contexts.length, 0);
  view.playMusicButton.emit('click'); await flush();
  assert.equal(view.api.state().unlocked, true);
  assert.equal(view.api.state().musicEnabled, true);
  assert.equal(view.media.length, 1); assert.equal(view.media[0].paused, false);
  view.playMusicButton.emit('click'); await flush(); assert.equal(view.media.length, 1);
  view.media[0].emit('ended');
  await view.api.play({ name: 'music_disc.cat', category: 'records' });
  view.playMusicButton.emit('click'); await flush(); assert.equal(view.media.length, 2);
  view.close();
});

test('sound preview unlocks and plays once without duplicating the normal UI click', async () => {
  const view = fixture(); await view.ready();
  view.document.emit('pointerdown', { target: view.testButton }); await flush();
  assert.equal(view.contexts.length, 0);
  view.testButton.emit('click');
  view.document.emit('click', { target: view.testButton, isTrusted: true });
  await flush(); await view.advance(100);
  assert.equal(view.api.state().unlocked, true); assert.equal(view.starts.length, 1);
  view.api.setVolume('effects', 0); assert.equal(view.testButton.disabled, true);
  view.close();
});
test('a connect after unlock schedules music from a stationary own avatar without a second user click', async () => {
  const view = fixture(); await view.ready(); await view.unlock();
  view.socket.emit('connect');
  view.socket.emit('avatarState', { entity: { id: 1, pos: { x: 4, y: 64, z: 8 }, yaw: 0, pitch: 0 }, inWater: false });
  view.socket.emit('biome', { dimension: 'minecraft:overworld', name: 'plains' });
  await view.advance(1000);
  assert.equal(view.api.state().originKnown, true);
  assert.equal(view.output.dataset.audioOriginKnown, 'true');
  assert.equal(view.output.dataset.audioDimension, 'minecraft:overworld');
  assert.equal(view.output.dataset.audioBiome, 'plains');
  assert.equal(view.output.dataset.audioMusicCandidate, 'music.game');
  assert.equal(view.output.dataset.audioMusicGate, 'scheduled');
  assert.ok(Number(view.output.dataset.audioMusicWaitMs) >= 10000);
  assert.equal(view.contexts[0].listener.positionX.value, 4);
  await view.advance(31000);
  assert.equal(view.media.length, 1); assert.equal(view.media[0].paused, false);
  assert.equal(view.api.state().musicGate, 'playing'); view.close();
});
test('reconnect clears old context and waits for a fresh real listener before restarting music', async () => {
  const view = fixture(); await view.ready(); await view.unlock();
  view.socket.emit('position', { pos: { x: 0, y: 64, z: 0 } });
  view.socket.emit('biome', { dimension: 'minecraft:overworld', name: 'plains' });
  await view.advance(31000); assert.equal(view.media.length, 1);
  view.socket.emit('disconnect'); view.socket.emit('connect');
  view.socket.emit('biome', { dimension: 'minecraft:overworld', name: 'plains' });
  await view.advance(120000); assert.equal(view.media.length, 1);
  assert.equal(view.output.dataset.audioMusicGate, 'listener-unknown');
  view.socket.emit('avatarState', { entity: { id: 1, pos: { x: 10, y: 64, z: 20 } } });
  await view.advance(1000); await view.advance(31000);
  assert.equal(view.media.length, 2); assert.equal(view.media[1].paused, false); view.close();
});
test('only authoritative self pickup infers vanilla sound and an explicit packet prevents duplication', async () => {
  const view = fixture(); await view.ready(); await view.unlock();
  view.socket.emit('presentationEvent', { kind: 'pickup', self: false, entityName: 'item' });
  view.socket.emit('fishingCatch', { item: { name: 'cod' } }); await view.advance(200); assert.equal(view.starts.length, 0);
  view.socket.emit('presentationEvent', { kind: 'pickup', self: true, entityName: 'item' }); await view.advance(100);
  assert.equal(view.starts.length, 1);
  view.socket.emit('presentationEvent', { kind: 'pickup', self: true, entityName: 'item' });
  view.socket.emit('worldSound', { name: 'entity.item.pickup', category: 'players', volume: 0.2 }); await flush();
  await view.advance(100); assert.equal(view.starts.length, 2); view.close();
});
test('known loaded terrain and actual movement produce steps while unknown/airborne motion stays silent', async () => {
  const view = fixture(); await view.ready(); await view.unlock();
  const avatar = (x, extra = {}) => ({ entity: { id: 1, pos: { x, y: 64, z: 0 } }, onGround: true,
    inWater: false, surfaceBlock: { name: 'stone' }, ...extra });
  view.socket.emit('avatarState', avatar(0)); view.socket.emit('avatarState', avatar(2)); await view.advance(100);
  assert.equal(view.starts.length, 1);
  view.socket.emit('avatarState', avatar(4, { surfaceBlock: { name: 'unknown_custom_block' } })); await view.advance(200);
  assert.equal(view.starts.length, 1);
  view.socket.emit('avatarState', avatar(6, { onGround: false })); await view.advance(200);
  assert.equal(view.starts.length, 1); view.close();
});
test('dig hit, edible item use and actual attacks have local feedback without inventing a successful break or meal', async () => {
  const view = fixture(); await view.ready(); await view.unlock();
  view.socket.emit('digProgress', { x: 0, y: 64, z: 0, stage: 0, blockName: 'stone' }); await view.advance(100);
  assert.equal(view.starts.length, 1); assert.equal(view.starts[0].playbackRate.value, 0.5);
  view.socket.emit('digProgress', { stage: null }); await view.advance(300); assert.equal(view.starts.length, 1);
  view.socket.emit('avatarState', { heldItemEdible: true, usingHeldItem: false, heldItem: { name: 'bread' } }); await view.advance(100);
  assert.equal(view.starts.length, 1);
  view.socket.emit('avatarState', { heldItemEdible: true, usingHeldItem: true, heldItem: { name: 'bread' } }); await view.advance(100);
  assert.equal(view.starts.length, 2);
  view.socket.emit('tacticalAttack', { id: 7 }); await view.advance(100); assert.equal(view.starts.length, 3);
  assert.equal(view.starts[2].buffer.duration, 0.5);
  view.close();
});
test('packet-paced mining plays a short dig and verified break once, even with a native sound echo', async () => {
  const position = { x: 0, y: 64, z: 0 };
  const levelBreak = { kind: 'world_event', effectId: 2001, data: 1, blockName: 'stone', position };
  for (const nativeFirst of [true, false]) {
    const view = fixture(); await view.ready(); await view.unlock();
    const mining = createViewerMining({
      blockAt: () => ({ name: 'stone', stateId: 1 }),
      blockNameForState: id => id === 0 ? 'air' : 'stone',
      showDig: (at, block) => view.socket.emit('digProgress', at ? { ...at, stage: 0, blockName: block.name } : { stage: null }),
      showBreak: value => view.socket.emit('presentationEvent', value),
    });
    const publishNativeBreak = () => {
      if (mining.acceptWorldEvent(levelBreak)) view.socket.emit('presentationEvent', levelBreak);
    };
    mining.outgoing('block_dig', { status: 0, location: position });
    mining.outgoing('block_dig', { status: 2, location: position });
    if (nativeFirst) publishNativeBreak();
    mining.blockChange({ location: position, type: 0 });
    mining.blockChange({ location: position, type: 0 });
    if (!nativeFirst) publishNativeBreak();
    view.socket.emit('worldSound', { name: 'block.stone.break', category: 'blocks', position });
    await view.advance(100);
    assert.equal(view.starts.length, 2);
    assert.ok(view.requests.includes('/sounds/hit.ogg'));
    assert.equal(view.requests.filter(url => url === '/sounds/break.ogg').length, 1);
    view.close();
  }
});
test('only confirmed block placement plays its exact material and each native echo matches one location', async () => {
  for (const rawFirst of [true, false]) {
    const view = fixture(); await view.ready(); await view.unlock();
    const position = { x: 0, y: 64, z: -1 };
    const placed = (x, blockName = 'stone') => view.socket.emit('presentationEvent',
      { kind: 'block_place', blockName, position: { ...position, x } });
    const raw = () => view.socket.emit('worldSound', { name: 'block.stone.place', category: 'blocks', position });
    view.socket.emit('blockUpdate', { pos: position, stateId: 1 });
    placed(1, 'unknown');
    if (rawFirst) raw();
    placed(0); placed(1);
    if (!rawFirst) raw();
    await view.advance(100);
    assert.equal(view.starts.length, 2);
    assert.equal(view.panners[1].positionX.value, 1.5);
    assert.equal(view.starts[1].playbackRate.value, 0.8);
    assert.ok(view.requests.includes('/sounds/placement.ogg'));
    view.close();
  }
});

test('actual hurt events select existing actor sounds, never reusing deleted actors or duplicating real packets', async () => {
  const view = fixture(); await view.ready(); await view.unlock();
  const pos = { x: 1, y: 64, z: 4 };
  view.socket.emit('entity', { id: 8, name: 'zombie', pos });
  view.socket.emit('entityMoved', { id: 8, pos: { ...pos, x: 2 } });
  view.socket.emit('entityDamage', { id: 8 });
  view.socket.emit('entityDamage', { id: 9 });
  view.socket.emit('entityDamage', { id: 1, isSelf: true });
  view.socket.emit('worldSound', { name: 'entity.player.hurt', entityId: 1, position: pos });
  await view.advance(100);
  assert.equal(view.starts.length, 2);
  assert.ok(view.requests.includes('/sounds/zombie.ogg'));
  assert.equal(view.panners[1].positionX.value, 2);
  view.socket.emit('entity', { id: 8, delete: true });
  view.socket.emit('entityDamage', { id: 8 });
  await view.advance(100);
  assert.equal(view.starts.length, 2);
  view.close();
});

test('explosion uses only the packet sound and cancels on reset', async () => {
  const view = fixture(); await view.ready(); await view.unlock();
  const event = { kind: 'explosion', position: { x: 3, y: 64, z: -1 } };
  view.socket.emit('presentationEvent', event);
  event.soundName = 'minecraft:entity.generic.explode';
  view.socket.emit('presentationEvent', event);
  await view.advance(100);
  assert.equal(view.starts.length, 1);
  assert.ok(view.requests.includes('/sounds/boom.ogg'));
  view.socket.emit('presentationEvent', event);
  view.socket.emit('viewerReset');
  await view.advance(100);
  assert.equal(view.starts.length, 1);
  view.close();
});

test('missing local audio reports a sanitized playback error instead of silent success', async () => {
  const view = fixture({ failSoundFetch: true }); await view.ready(); await view.unlock();
  assert.equal(await view.api.play({ name: 'entity.item.pickup' }), false);
  assert.match(view.api.state().error, /无法读取或解码/); assert.equal(view.api.state().voices, 0); view.close();
});
test('confirmed world blockbreak and jukebox start/stop use exact source names and positions', async () => {
  const view = fixture(); await view.ready(); await view.unlock();
  view.socket.emit('presentationEvent', { kind: 'world_event', effectId: 2001, data: 1, blockName: 'stone', position: { x: 1, y: 64, z: 1 } });
  await view.advance(100); assert.equal(view.starts.length, 1); assert.equal(view.starts[0].playbackRate.value, 0.8);
  view.socket.emit('presentationEvent', { kind: 'world_event', effectId: 1010, data: 1, itemName: 'music_disc_cat', position: { x: 1, y: 64, z: 1 } });
  await view.advance(100); assert.equal(view.media.length, 1); assert.equal(view.media[0].paused, false);
  view.socket.emit('presentationEvent', { kind: 'world_event', effectId: 1011, data: 0, position: { x: 50, y: 64, z: 1 } });
  assert.equal(view.media[0].paused, false);
  view.socket.emit('presentationEvent', { kind: 'world_event', effectId: 1011, data: 0, position: { x: 1, y: 64, z: 1 } });
  assert.equal(view.media[0].paused, true); view.close();
});
test('a jukebox stop arriving before the local delay cancels its pending record start', async () => {
  const view = fixture(); await view.ready(); await view.unlock();
  const position = { x: 1, y: 64, z: 1 };
  view.socket.emit('presentationEvent', { kind: 'world_event', effectId: 1010, data: 1, itemName: 'music_disc_cat', position });
  view.socket.emit('presentationEvent', { kind: 'world_event', effectId: 1011, data: 0, position });
  await view.advance(100); assert.equal(view.media.length, 0); view.close();
});

test('raw and level-event record delivery retains one voice in either arrival order', async () => {
  for (const rawFirst of [true, false]) {
    const view = fixture(); await view.ready(); await view.unlock();
    const position = { x: 1, y: 64, z: 1 };
    const raw = () => view.socket.emit('worldSound', { name: 'music_disc.cat', category: 'records', position });
    const level = () => view.socket.emit('presentationEvent', { kind: 'world_event', effectId: 1010, data: 1,
      itemName: 'music_disc_cat', position });
    if (rawFirst) { raw(); await flush(); level(); } else { level(); raw(); }
    await view.advance(100);
    assert.equal(view.media.filter(voice => !voice.paused).length, 1);
    view.close();
  }
});

test('vanilla blaze fire level events produce the positional hostile sound and deduplicate raw sound', async () => {
  for (const withRaw of [false, true]) {
    const view = fixture(); await view.ready(); await view.unlock();
    const position = { x: 2, y: 64, z: 1 };
    view.socket.emit('presentationEvent', { kind: 'world_event', effectId: 1018, data: 0, position });
    if (withRaw) view.socket.emit('worldSound', { name: 'entity.blaze.shoot', category: 'hostile', position, volume: 2 });
    await view.advance(100);
    assert.equal(view.starts.length, 1);
    assert.ok(view.requests.includes('/sounds/blaze.ogg'));
    assert.equal(view.panners[0].positionX.value, 2);
    assert.equal(view.panners[0].destination.gain.value, 0.8);
    view.close();
  }
});
test('rain ambience requires actual rain, known rain precipitation and visible sky', async () => {
  const view = fixture(); await view.ready(); await view.unlock();
  view.socket.emit('position', { pos: { x: 0, y: 64, z: 0 } });
  view.socket.emit('weather', { raining: true }); view.socket.emit('lightingState', { sky: 15 });
  view.socket.emit('biome', { dimension: 'minecraft:overworld', name: 'desert', precipitation: 'none' });
  await view.advance(1000); assert.equal(view.starts.length, 0);
  view.socket.emit('biome', { dimension: 'minecraft:overworld', name: 'plains', precipitation: 'rain' });
  await view.advance(1000); await view.advance(100); assert.equal(view.starts.length, 1);
  view.socket.emit('lightingState', { sky: 0 }); assert.equal(view.starts[0].stopped, true); view.close();
});
test('water snapshots are not arrival splashes; real swimming/entry is bounded and resets without replay', async () => {
  const view = fixture(); await view.ready(); await view.unlock();
  const avatar = (x, inWater) => ({ entity: { id: 1, pos: { x, y: 64, z: 0 } }, inWater, onGround: false });
  view.socket.emit('avatarState', avatar(0, true)); await view.advance(100); assert.equal(view.starts.length, 0);
  view.socket.emit('avatarState', avatar(1.2, true)); await view.advance(100); assert.equal(view.starts.length, 1);
  view.socket.emit('avatarState', avatar(1.4, false)); view.socket.emit('avatarState', avatar(1.8, true));
  await view.advance(100); assert.equal(view.starts.length, 2);
  view.socket.emit('avatarState', avatar(2, false)); view.socket.emit('avatarState', avatar(2.3, true));
  await view.advance(100); assert.equal(view.starts.length, 2);
  view.socket.emit('viewerReset'); view.socket.emit('avatarState', avatar(50, true));
  await view.advance(100); assert.equal(view.starts.length, 2); view.close();
});
test('actual burning starts fire crackle and extinguishing cancels pending and playing crackle', async () => {
  const view = fixture(); await view.ready(); await view.unlock();
  view.socket.emit('avatarState', { burning: true }); view.socket.emit('avatarState', { burning: false });
  await view.advance(100); assert.equal(view.starts.length, 0);
  await view.advance(1800); view.socket.emit('avatarState', { burning: true }); await view.advance(100);
  assert.equal(view.starts.length, 1);
  view.socket.emit('avatarState', { burning: false }); assert.equal(view.starts[0].stopped, true);
  view.socket.emit('viewerReset'); await view.advance(5000); assert.equal(view.starts.length, 1); view.close();
});
test('only enabled, trusted user controls create vanilla UI clicks; high-frequency events are bounded', async () => {
  const view = fixture(); await view.ready(); await view.unlock();
  const target = { closest: () => ({ disabled: false }) };
  view.document.emit('click', { target, isTrusted: false }); await view.advance(100); assert.equal(view.starts.length, 0);
  for (let index = 0; index < 100; index++) view.document.emit('click', { target, isTrusted: true });
  await view.advance(100); assert.equal(view.starts.length, 1);
  view.button.emit('click'); view.document.emit('click', { target, isTrusted: true }); await view.advance(100);
  assert.equal(view.starts.length, 1);
  view.close();
});
test('a local event burst has bounded timers and voices, and reset clears the burst', async () => {
  const view = fixture(); await view.ready(); await view.unlock();
  for (let index = 0; index < 1000; index++) view.socket.emit('presentationEvent', { kind: 'pickup', self: true, entityName: 'item' });
  assert.ok(view.api.state().pendingLocalSounds <= 64);
  await view.advance(100); assert.ok(view.starts.length <= 48); assert.ok(view.api.state().voices <= 48);
  view.socket.emit('viewerReset'); assert.equal(view.api.state().voices, 0); assert.equal(view.api.state().pendingLocalSounds, 0);
  view.close();
});

test('optional original BGM uses its separate catalog, title and the existing streaming music channel', async () => {
  const view = fixture({ customCatalog: customCatalog(), audioPanel: true }); await view.ready(); musicWorld(view);
  assert.equal(view.api.state().musicSource, 'vanilla');
  assert.equal(view.api.state().customTrackCount, 1);
  const select = view.settings.children[0].children[0];
  assert.deepEqual(select.children.map(option => option.value), ['vanilla', 'custom', 'off']);
  select.value = 'custom'; select.emit('change'); await flush();
  view.playMusicButton.emit('click'); await flush();
  assert.equal(view.media.length, 1); assert.equal(view.media[0].url, '/sounds/custom-bgm/river-20261005.ogg');
  assert.equal(view.api.state().musicTrack, '暮色河畔'); assert.equal(musicGain(view), 0.35);
  assert.match(view.output.textContent, /原创音乐.*暮色河畔/);
  assert.equal(view.output.dataset.audioMusicSource, 'custom'); assert.equal(view.output.dataset.audioMusicTrack, '暮色河畔');
  assert.equal(view.api.state().manifestEventCount, Object.keys(sampleManifest().events).length);
  assert.equal(view.requestOptions[view.requests.indexOf('/sounds/custom-bgm.json')].cache, 'no-cache');
  assert.equal(view.requests.filter(url => url.endsWith('.ogg')).length, 0);
  view.close(); assert.ok(view.settings.children.every(child => child.removed));
});

test('custom catalog strictly rejects unsafe paths and malformed or duplicate entries', async () => {
  const view = fixture(); await view.ready();
  const invalidPaths = ['/song.ogg', '//host/song.ogg', '../song.ogg', 'a/../song.ogg', './song.ogg',
    'a//song.ogg', 'a\\song.ogg', 'https://host/song.ogg', 'C:/song.ogg', '%2e%2e/song.ogg',
    'a%2fsong.ogg', 'song.ogg?x=1', 'song.ogg#x', 'song.ogg\0', 'song.mp3', 'song.OGG'];
  const invalid = invalidPaths.map(file => ({ version: 1, tracks: [{ ...customCatalog().tracks[0], file }] }));
  invalid.push(null, [], { version: 2, tracks: [] }, { version: 1, tracks: {} },
    { ...customCatalog(), extra: true }, { version: 1, tracks: [null] },
    { version: 1, tracks: [customCatalog().tracks[0], customCatalog().tracks[0]] });
  for (const change of [{ id: '' }, { id: 'unsafe/id' }, { title: '  ' }, { title: 'x'.repeat(301) },
    { title: 'line\nline' }, { extra: true }, { file: 'x'.repeat(513) }])
    invalid.push({ version: 1, tracks: [{ ...customCatalog().tracks[0], ...change }] });
  invalid.push({ version: 1, tracks: Array.from({ length: 501 }, (_, i) => ({ id: `t${i}`, title: '歌', file: 'a.ogg' })) });
  for (const value of invalid) {
    view.vm.catalog = value;
    assert.equal(runInContext('cortiCustomBgmCatalog(catalog)', view.vm), null, JSON.stringify(value).slice(0, 120));
  }
  view.vm.catalog = { version: 1, tracks: Array.from({ length: 500 }, (_, i) => ({ id: `t${i}`, title: '歌'.repeat(300), file: 'a.ogg' })) };
  assert.equal(runInContext('cortiCustomBgmCatalog(catalog).tracks.length', view.vm), 500);
  view.close();
});

test('custom BGM starts in 1-3 seconds and resumes 3-8 seconds after media ended, except during foreground singing', async () => {
  const view = fixture({ customCatalog: customCatalog() }); await view.ready(); await view.unlock(); musicWorld(view);
  view.api.setMusicSource('custom');
  assert.ok(view.api.state().musicWaitMs >= 1000 && view.api.state().musicWaitMs <= 3000);
  await view.advance(999); assert.equal(view.media.length, 0);
  await view.advance(2002); assert.equal(view.media.length, 1);
  view.media[0].emit('ended');
  assert.equal(view.api.state().musicGate, 'scheduled');
  assert.ok(view.api.state().musicWaitMs >= 3000 && view.api.state().musicWaitMs <= 8000);
  await view.advance(2999); assert.equal(view.media.length, 1);
  await view.advance(5002); assert.equal(view.media.length, 2);
  assert.equal(view.media[1].paused, false); assert.equal(view.media[1].url, '/sounds/custom-bgm/river-20261005.ogg');
  view.api.setForegroundAudio({ speech: false, music: true }); view.media[1].emit('ended');
  await view.advance(8001); assert.equal(view.media.length, 2); assert.equal(view.api.state().musicGate, 'foreground-music');
  view.api.setForegroundAudio({ speech: false, music: false });
  assert.ok(view.api.state().musicWaitMs >= 1000 && view.api.state().musicWaitMs <= 3000);
  await view.advance(3001); assert.equal(view.media.length, 3); view.close();
});

test('catalog reload installs only complete valid data and failures preserve the last valid catalog', async () => {
  let next = () => response(customCatalog());
  const view = fixture({ customFetch: () => next() }); await view.ready(); await view.unlock(); musicWorld(view);
  view.api.setMusicSource('custom'); view.playMusicButton.emit('click'); await flush();
  for (const failure of [() => Promise.reject(Error('offline')), () => ({ ok: false }),
    () => ({ ok: true, json: async () => { throw Error('bad JSON'); } }),
    () => response({ version: 1, tracks: [{ id: 'broken', title: '坏路径', file: '../bad.ogg' }] })]) {
    next = failure; assert.equal(await view.api.reloadCatalog(), false);
    assert.equal(view.api.state().customTrackCount, 1); assert.equal(view.api.state().musicTrack, '暮色河畔');
    assert.equal(view.media[0].paused, false);
  }
  view.media[0].emit('ended'); next = () => response(customCatalog('lantern', '夜灯')); assert.equal(await view.api.reloadCatalog(), true);
  assert.equal(view.api.state().catalogError, null); view.playMusicButton.emit('click'); await flush();
  assert.equal(view.media[1].url, '/sounds/custom-bgm/lantern-20261005.ogg'); assert.equal(view.api.state().musicTrack, '夜灯');
  view.close();
});

test('a stale or disposed catalog request cannot overwrite the latest reload', async () => {
  let next = () => response(customCatalog());
  const view = fixture({ customFetch: () => next() }); await view.ready();
  const pending = [];
  next = () => new Promise(resolve => pending.push(resolve));
  const first = view.api.reloadCatalog(); const second = view.api.reloadCatalog();
  pending[1](response(customCatalog('new', '新曲'))); assert.equal(await second, true);
  pending[0](response({ version: 1, tracks: [] })); assert.equal(await first, false);
  assert.equal(view.api.state().customTrackCount, 1);
  const last = view.api.reloadCatalog(); view.close(); pending[2](response({ version: 1, tracks: [] }));
  assert.equal(await last, false); assert.equal(view.api.state().customTrackCount, 1);
});

test('vanilla, custom and off apply to automatic, manual and server music while effects and records stay independent', async () => {
  const view = fixture({ customCatalog: customCatalog() }); await view.ready(); await view.unlock(); musicWorld(view);
  view.api.setMusicSource('custom'); await view.advance(31000);
  assert.equal(view.media[0].url, '/sounds/custom-bgm/river-20261005.ogg');
  view.socket.emit('worldSound', { name: 'music.end', category: 'music' }); await flush();
  assert.equal(view.media.length, 1); assert.equal(view.media[0].paused, false);
  assert.equal(view.api.setMusicSource('unknown'), false);
  view.api.setMusicSource('off'); assert.equal(view.media[0].paused, true);
  view.playMusicButton.emit('click'); view.socket.emit('worldSound', { name: 'music.game', category: 'music' });
  await view.advance(900000); assert.equal(view.media.length, 1); assert.equal(view.api.state().musicGate, 'disabled');
  assert.equal(await view.api.play({ name: 'entity.item.pickup' }), true);
  assert.equal(await view.api.play({ name: 'music_disc.cat', category: 'records' }), true);
  assert.equal(view.media[1].paused, false);
  view.api.setMusicSource('vanilla'); assert.equal(view.media[1].paused, false);
  view.media[1].emit('ended'); view.playMusicButton.emit('click'); await flush();
  assert.equal(view.media[2].url, '/sounds/music.ogg'); view.close();
  const missing = fixture(); await missing.ready(); await missing.unlock(); musicWorld(missing);
  missing.api.setMusicSource('custom'); missing.playMusicButton.emit('click'); await missing.advance(900000);
  assert.equal(missing.media.length, 0); assert.equal(missing.api.state().musicGate, 'catalog-unavailable'); missing.close();
});

test('foreground speech ducks only music and restores the latest user volume without saving temporary preferences', async () => {
  const view = fixture(); await view.ready(); await view.unlock(); musicWorld(view);
  view.playMusicButton.emit('click'); await flush();
  const preferences = [...view.storage];
  assert.equal(view.api.setForegroundAudio({ speech: true, music: false }), true);
  assert.ok(Math.abs(musicGain(view) - 0.07) < 1e-9); assert.match(view.output.textContent, /口播中.*降音/);
  assert.deepEqual([...view.storage], preferences);
  assert.equal(await view.api.play({ name: 'entity.zombie.hurt', category: 'hostile', position: { x: 1, y: 64, z: 0 } }), true);
  assert.equal(view.panners[0].destination.gain.value, 0.8);
  view.api.setVolume('music', 0.8); const changedPreferences = [...view.storage];
  assert.ok(Math.abs(musicGain(view) - 0.16) < 1e-9);
  assert.equal(view.api.setForegroundAudio({ speech: false, music: false }), true); assert.equal(musicGain(view), 0.8);
  assert.deepEqual([...view.storage], changedPreferences);
  assert.equal(view.api.setForegroundAudio({ speech: 1, music: false }), false); assert.equal(musicGain(view), 0.8);
  view.api.setForegroundAudio({ speech: true, music: false }); await view.advance(10000);
  assert.ok(Math.abs(musicGain(view) - 0.16) < 1e-9); // Direct callers own their release.
  view.close();
});

test('foreground singing silences established BGM, blocks every new start and restores an existing track', async () => {
  const view = fixture(); await view.ready(); await view.unlock(); musicWorld(view);
  view.playMusicButton.emit('click'); await flush();
  const preferences = [...view.storage];
  view.api.setForegroundAudio({ speech: true, music: true }); assert.equal(musicGain(view), 0);
  assert.equal(view.media[0].paused, false); assert.equal(view.playMusicButton.disabled, true);
  assert.match(view.output.textContent, /演唱中.*让位/); assert.equal(view.output.dataset.audioForegroundMusic, 'true');
  view.playMusicButton.emit('click'); view.socket.emit('worldSound', { name: 'music.end', category: 'music' });
  assert.equal(await view.api.play({ name: 'music.game', category: 'music' }), false);
  await view.advance(900000); assert.equal(view.media.length, 1); assert.deepEqual([...view.storage], preferences);
  view.api.setForegroundAudio({ speech: false, music: false }); assert.equal(musicGain(view), 0.35);
  view.api.setForegroundAudio({ speech: false, music: true }); view.media[0].emit('ended');
  await view.advance(900000); assert.equal(view.media.length, 1);
  view.api.setForegroundAudio({ speech: false, music: false }); await view.advance(31000);
  assert.equal(view.media.length, 2); view.close();
});

test('pending streamed BGM cannot succeed after foreground singing, source switch, mute or disconnect', async () => {
  for (const cancel of [view => view.api.setForegroundAudio({ speech: false, music: true }),
    view => view.api.setMusicSource('off'), view => view.api.setMusicSource('custom'),
    view => view.api.setVolume('music', 0), view => view.musicButton.emit('click'), view => view.socket.emit('disconnect')]) {
    let finishPlay;
    const view = fixture({ customCatalog: customCatalog(), mediaPlay: () => new Promise(resolve => { finishPlay = resolve; }) });
    await view.ready(); await view.unlock(); musicWorld(view);
    const pending = view.api.play({ name: 'music.game', category: 'music' }); await flush();
    assert.equal(view.api.state().musicGate, 'loading'); cancel(view); finishPlay();
    assert.equal(await pending, false); assert.equal(view.api.state().voices, 0); assert.equal(view.media[0].paused, true); view.close();
  }
});

test('a foreground song arriving while browser unlock awaits blocks manual BGM startup', async () => {
  let finishResume;
  const view = fixture({ resume: () => new Promise(resolve => { finishResume = resolve; }) }); await view.ready(); musicWorld(view);
  view.playMusicButton.emit('click'); await flush(); view.api.setForegroundAudio({ speech: false, music: true });
  finishResume(); await flush(); assert.equal(view.media.length, 0); view.close();
});

test('foreground iframe messages require current frame and matching origin, expire precisely and renew only when valid', async () => {
  const source = {}; const frame = { contentWindow: source, src: 'http://overlay.test:7793/overlay' };
  const view = fixture({ frames: [frame] }); await view.ready(); await view.unlock(); musicWorld(view);
  view.playMusicButton.emit('click'); await flush();
  const message = (extra = {}) => ({ source, origin: 'http://overlay.test:7793',
    data: { type: 'mc-viewer.foreground-audio', detail: { speech: true, music: false } }, ...extra });
  for (const invalid of [message({ source: {} }), message({ source: null }), message({ origin: 'http://other.test' }),
    message({ data: { type: 'mc-viewer.foreground-audio', detail: { speech: true, music: 1 } } }),
    message({ data: { type: 'other', detail: { speech: true, music: false } } })]) view.window.emit('message', invalid);
  assert.equal(musicGain(view), 0.35);
  view.window.emit('message', message()); await view.advance(3000);
  view.window.emit('message', message({ origin: 'http://other.test' })); await view.advance(499);
  assert.ok(Math.abs(musicGain(view) - 0.07) < 1e-9); await view.advance(1); assert.equal(musicGain(view), 0.35);
  view.window.emit('message', message()); await view.advance(3000); view.window.emit('message', message());
  await view.advance(3499); assert.ok(Math.abs(musicGain(view) - 0.07) < 1e-9);
  await view.advance(1); assert.equal(musicGain(view), 0.35);
  view.frames.splice(0); view.window.emit('message', message()); assert.equal(musicGain(view), 0.35);
  view.frames.push(frame); frame.src = 'http://new-overlay.test/overlay'; view.window.emit('message', message()); assert.equal(musicGain(view), 0.35);
  frame.src = 'http://overlay.test:7793/overlay'; view.window.emit('message', message());
  view.api.setForegroundAudio({ speech: false, music: true }); await view.advance(3500); assert.equal(musicGain(view), 0);
  view.close(); assert.equal(view.window.handlers.get('message').length, 0); await view.advance(10000);
});

test('audio diagnostics distinguish absent custom events, intentional silence and actual playback',async()=>{
 const manifest=sampleManifest();manifest.events['pack:custom/event']=[variant('custom/event')];
 const v=fixture({manifest});await v.ready();await v.unlock();
 assert.equal(await v.api.play({name:'pack:custom/event',category:'players'}),true);
 assert.equal(await v.api.play({name:'pack:missing',category:'hostile'}),false);
 assert.equal(await v.api.play({name:'music.nether.warped_forest',category:'music'}),false);
 const e=v.api.state().evidence;assert.equal(e.started,1);assert.equal(e.missing,1);assert.equal(e.failed,0);
 assert.equal(e.byCategory.players,1);assert.equal(e.missingEvents[0].name,'pack:missing');v.close();
});

test('self speech uses the audio clock, acknowledges completion only, and stops on reset', async () => {
  const sources = [];
  const ctx = { state: 'running',
    createBuffer: (_, n) => ({ getChannelData: () => new Float32Array(n) }),
    createBufferSource: () => {
      const source = { connect() {}, disconnect() {}, start() { sources.push(this); }, stop() { this.stopped = true; } };
      return source;
    } };
  class Decoder {
    constructor({ output }) { this.output = output; }
    configure() {}
    close() { this.state = 'closed'; }
    decode() { this.output({ sampleRate: 48000, numberOfChannels: 1, numberOfFrames: 960, copyTo() {}, close() {} }); }
    async flush() {}
  }
  const make = runInContext(script.slice(script.indexOf('function cortiSvcClips'), script.indexOf('function cortiInstallWorldSound')) + '\ncortiSvcClips',
    createContext({ setTimeout, clearTimeout, window: { AudioDecoder: Decoder, EncodedAudioChunk: class {} } }));
  const player = make(() => ctx, () => ({}), () => true);
  const packet = { stream: 7, frames: 1, bytes: new Uint8Array([1,0,1]) };
  const replies = [], ack = value => replies.push(value.played);
  player.play(packet, ack);
  await flush();
  assert.equal(replies.length, 0);
  player.stop(6);
  sources[0].onended();
  player.play(packet, ack);
  await flush();
  player.stop();
  assert.equal(sources[1].stopped, true);
  player.play({ ...packet, frames: 2 }, ack);
  player.play({ ...packet, frames: 1501 }, ack);
  assert.deepEqual(replies, [true, false, false, false]);
});
