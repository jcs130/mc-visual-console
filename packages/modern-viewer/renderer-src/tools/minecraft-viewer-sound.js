/** World audio mixer with optional local BGM. No inferred successful actions. */
// Replaced by the matched-version build; the standalone source retains its legacy version.
const cortiAudioMinecraftVersion = '1.20.6';
const cortiAudioCategories = ['music', 'records', 'weather', 'blocks', 'hostile', 'neutral', 'players', 'ambient', 'voice'];
// Vanilla LevelEvent IDs. These arrive separately from sound_effect packets.
const cortiWorkstationLevelSounds = Object.freeze({
  1029: 'block.anvil.destroy', 1030: 'block.anvil.use', 1031: 'block.anvil.land',
  1035: 'block.brewing_stand.brew', 1042: 'block.grindstone.use', 1043: 'item.book.page_turn',
  1044: 'block.smithing_table.use', 1049: 'block.crafter.craft', 1050: 'block.crafter.fail',
});
function cortiAudioName(value) {
  const name = typeof value === 'string' ? value.replace(/^minecraft:/, '') : '';
  return name.length<=160 && /^(?:[a-z0-9_.-]+:)?[a-z0-9_./-]+$/.test(name) ? name : null;
}
function cortiAudioCategory(event) {
  if (cortiAudioCategories.includes(event.category) || event.category === 'master') return event.category;
  const name = event.name || '';
  if (name.startsWith('music_disc.')) return 'records';
  if (name.startsWith('music.')) return 'music';
  if (name.startsWith('weather.')) return 'weather';
  if (name.startsWith('ambient.')) return 'ambient';
  if (name.startsWith('block.')) return 'blocks';
  if (/^entity\.(player|generic|item|experience_orb|fishing_bobber)\./.test(name)) return 'players';
  return 'neutral'; // Hosts retain the packet category, especially for enemies.
}
function cortiSoundVariant(variants, random = Math.random()) {
  if (!Array.isArray(variants) || !variants.length) return null;
  const weight = variant => Number.isFinite(variant.weight) && variant.weight > 0 ? variant.weight : 1;
  const total = variants.reduce((sum, variant) => sum + weight(variant), 0);
  let target = Math.max(0, Math.min(0.999999999, random)) * total;
  for (const variant of variants) { target -= weight(variant); if (target < 0) return variant; }
  return variants[variants.length - 1];
}
/** Exact sound types exported from the matching client, never material guesses. */
function cortiBlockSound(blockName, action, blocks, events) {
  const name = String(blockName || '').replace(/^minecraft:/, '');
  if (!/^[a-z0-9_]+$/.test(name) || !['step', 'hit', 'break', 'place'].includes(action)) return null;
  const definition = blocks?.[`minecraft:${name}`];
  const sound = cortiAudioName(definition?.[action]);
  return sound && events?.[sound]?.length ? { name: sound,
    volume: Number.isFinite(definition.volume) ? definition.volume : 1,
    pitch: Number.isFinite(definition.pitch) ? definition.pitch : 1 } : null;
}
function cortiMusicEvent(state, events) {
  const biome = String(state.biome || '').replace(/^minecraft:/, '');
  const dimension = String(state.dimension || '').replace(/^minecraft:/, '');
  let key;
  if (dimension === 'the_end') key = 'music.end';
  else if (dimension === 'the_nether' || dimension === 'nether') key = `music.nether.${biome || 'nether_wastes'}`;
  else if (dimension === 'overworld') {
    if (state.underwater) key = 'music.under_water';
    else if (state.gameMode === 'creative') key = 'music.creative';
    else key = `music.overworld.${biome}`;
  } else return null; // Unknown/custom dimensions need explicit musicContext.
  if (Object.hasOwn(events || {}, key)) return events[key].length ? key : null;
  const fallback = dimension === 'the_nether' || dimension === 'nether' ? 'music.nether.nether_wastes' : 'music.game';
  return events?.[fallback]?.length ? fallback : null;
}

function cortiCustomBgmCatalog(value) {
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  if (!object(value) || value.version !== 1 || Object.keys(value).some(key => !['version', 'tracks'].includes(key))
    || !Array.isArray(value.tracks) || value.tracks.length > 500) return null;
  const ids = new Set();
  const tracks = [];
  for (const track of value.tracks) {
    if (!object(track) || Object.keys(track).some(key => !['id', 'title', 'file'].includes(key))
      || typeof track.id !== 'string' || !/^[a-z0-9_.-]{1,160}$/.test(track.id) || ids.has(track.id)
      || typeof track.title !== 'string' || !track.title.trim() || track.title.length > 300
      || /[\u0000-\u001f\u007f-\u009f]/.test(track.title)
      || typeof track.file !== 'string' || track.file.length > 512
      || !/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\.ogg$/.test(track.file)) return null;
    ids.add(track.id); tracks.push({ id: track.id, title: track.title, file: track.file });
  }
  return { version: 1, tracks };
}

function cortiAudioWaitLabel(milliseconds) {
  const seconds = Math.max(0, Math.ceil((milliseconds || 0) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
function cortiAudioStatus(snapshot) {
  if (snapshot.error) return snapshot.error;
  if (!snapshot.available) return `等待本地 ${cortiAudioMinecraftVersion} 声音资源`;
  if (!snapshot.connected) return '连接断开，声音已停止';
  if (!snapshot.soundEnabled && !snapshot.musicEnabled) return '游戏音效与背景音乐已关闭';
  if (!snapshot.unlocked) return '点击音效或音乐，开启网页声音';
  if (!snapshot.volumes.master) return '总音量为零，请调整声音设置';
  const effects = !snapshot.soundEnabled ? '音效已关闭' : !snapshot.volumes.effects ? '音效已静音' : '音效已开启';
  const music = {
    disabled: '背景音乐已关闭', muted: '背景音乐已静音',
    'listener-unknown': '背景音乐等待角色位置', 'context-unavailable': '当前区域没有背景音乐',
    'record-playing': '正在播放唱片，背景音乐暂候', loading: '背景音乐正在加载',
    'foreground-music': '前景歌曲播放中，背景音乐暂候',
    'catalog-unavailable': '原创音乐目录尚未就绪',
    'resources-unavailable': '背景音乐资源尚未就绪',
    'not-installed': '当前为精简音效版；可在插件中选择完整原版音画组件',
    playing: `正在播放：${snapshot.musicTrack || '背景音乐'}`,
    scheduled: `背景音乐将在 ${cortiAudioWaitLabel(snapshot.musicWaitMs)} 后播放`,
    'awaiting-schedule': '正在安排背景音乐',
  }[snapshot.musicGate] || '背景音乐等待就绪';
  const source = { vanilla: '原版音乐', custom: '原创音乐', off: '音乐来源已关闭' }[snapshot.musicSource] || '原版音乐';
  const foreground = snapshot.foregroundAudio?.music ? '演唱中，背景音乐让位'
    : snapshot.foregroundAudio?.speech ? '口播中，背景音乐降音' : null;
  return [effects, source, music, foreground, snapshot.musicSource === 'custom' ? snapshot.catalogError : null].filter(Boolean).join(' · ');
}

function cortiSvcInitiallyEnabled() {
  try {
    const saved = localStorage.getItem('mc-viewer-svc-voice');
    if (saved !== null) return saved === 'on';
    const { parent, top, location } = window;
    if (parent === window || parent !== top || location.protocol !== 'http:' || location.hostname !== '127.0.0.1') return false;
    // The local broadcast shell is the only default-on surface. The decision
    // does not write a preference, so ordinary Viewer tabs retain their default.
    return parent.location.origin === location.origin && parent.location.pathname === '/live/';
  } catch { return false; }
}

function cortiSvcClips(context, destination, subscribed) {
  // Only confirmed self speech arrives as a complete Opus clip. Keep nearby voices live.
  let active;
  const stop = stream => { if (active && (stream === undefined || active.stream === stream)) active.finish(false); };
  function play(packet, ack) {
    if (typeof ack !== 'function') return;
    const { stream, frames, bytes } = packet || {};
    const ctx = context();
    const reply = played => ack({ stream, played });
    if (!subscribed() || active || ctx?.state !== 'running' || !Number.isSafeInteger(stream)
        || !Number.isInteger(frames) || frames < 1 || frames > 1500
        || !(bytes instanceof ArrayBuffer || ArrayBuffer.isView(bytes))
        || bytes.byteLength > 2097152 + frames * 2) return reply(false);
    const data = bytes instanceof ArrayBuffer ? new Uint8Array(bytes)
      : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let decoder, source, written = 0;
    const ticket = { stream, finish };
    active = ticket;
    const timeout = setTimeout(() => finish(false), frames * 20 + 5000);
    function finish(played) {
      if (active !== ticket) return;
      active = undefined;
      clearTimeout(timeout);
      if (decoder && decoder.state !== 'closed') decoder.close();
      if (source) {
        source.onended = null;
        if (!played) try { source.stop(); } catch { /* not started */ }
        source.disconnect();
      }
      reply(played);
    }
    const fail = () => finish(false);
    try {
      const buffer = ctx.createBuffer(1, frames * 960, 48000);
      const pcm = buffer.getChannelData(0);
      decoder = new window.AudioDecoder({
        error: fail,
        output(audio) {
          try {
            if (active !== ticket || audio.sampleRate !== 48000 || audio.numberOfChannels !== 1
                || audio.numberOfFrames !== 960 || written + 960 > pcm.length) return fail();
            audio.copyTo(pcm.subarray(written, written + 960), { planeIndex: 0, format: 'f32-planar' });
            written += 960;
          } catch { fail(); } finally { audio.close(); }
        },
      });
      decoder.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1 });
      let offset = 0;
      for (let i = 0; i < frames; i++) {
        if (offset + 2 > data.length) return fail();
        const length = data[offset] | (data[offset + 1] << 8);
        offset += 2;
        if (!length || length > 4096 || offset + length > data.length) return fail();
        decoder.decode(new window.EncodedAudioChunk({ type: 'key', timestamp: i * 20000,
          data: data.subarray(offset, offset + length) }));
        offset += length;
      }
      if (offset !== data.length) return fail();
      void decoder.flush().then(() => {
        if (active !== ticket) return;
        if (!subscribed() || ctx.state !== 'running' || ctx !== context() || written !== pcm.length) return fail();
        decoder.close();
        source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(destination());
        source.onended = () => finish(true);
        source.start();
      }).catch(fail);
    } catch { fail(); }
  }
  return { play, stop };
}

function cortiInstallWorldSound(socket) {
  const button = document.getElementById('corti-sound-toggle');
  const musicButton = document.getElementById('corti-music-toggle');
  const testButton = document.getElementById('corti-sound-test');
  const playMusicButton = document.getElementById('corti-music-play');
  if (!button && !musicButton) return null;
  // Install into both current templates and already deployed audio panels.
  let sourceSelect = document.querySelector('[data-mc-bgm-source]');
  let reloadButton = document.querySelector('[data-mc-bgm-reload]');
  const settings = document.querySelector('.viewer-audio-settings');
  const installedControls = [];
  let svcButton = null;
  let svcVolumeControl = null;
  if (settings && document.createElement && typeof cortiCreateSvcVoicePlayback === 'function') {
    svcButton = document.createElement('button'); svcButton.type = 'button';
    svcButton.dataset.mcSvcVoiceToggle = ''; svcButton.hidden = true;
    settings.append(svcButton); installedControls.push(svcButton);
    svcVolumeControl = document.createElement('label'); svcVolumeControl.textContent = '附近语音音量';
    svcVolumeControl.hidden = true;
    const volume = document.createElement('input');
    volume.type = 'range'; volume.min = '0'; volume.max = '1'; volume.step = '0.05';
    volume.dataset.cortiAudioVolume = 'svcVoice';
    svcVolumeControl.append(volume);
    settings.append(svcVolumeControl); installedControls.push(svcVolumeControl);
  }
  if (settings && document.createElement && !sourceSelect) {
    const label = document.createElement('label'); label.textContent = '音乐来源';
    sourceSelect = document.createElement('select'); sourceSelect.dataset.mcBgmSource = '';
    for (const [value, title] of [['vanilla', '原版'], ['custom', '原创'], ['off', '关闭']]) {
      const option = document.createElement('option'); option.value = value; option.textContent = title; sourceSelect.append(option);
    }
    label.append(sourceSelect); settings.append(label); installedControls.push(label);
  }
  if (settings && document.createElement && !reloadButton) {
    reloadButton = document.createElement('button'); reloadButton.type = 'button';
    reloadButton.dataset.mcBgmReload = ''; reloadButton.textContent = '刷新音乐目录';
    settings.append(reloadButton); installedControls.push(reloadButton);
  }
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  const loadPreference = (key, fallback) => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
  const savePreference = (key, value) => { try { localStorage.setItem(key, value); } catch { /* session only */ } };
  const savedEffects = loadPreference('corti-viewer-sound', null);
  const savedMusic = loadPreference('corti-viewer-music', null);
  let enabled = savedEffects !== 'off';
  let musicEnabled = savedMusic !== 'off';
  let svcEnabled = cortiSvcInitiallyEnabled();
  let svcAvailable = null;
  let svcBrowserSupport = null;
  let svcSubscribed = false;
  let musicSource = loadPreference('mc-viewer-music-source', 'vanilla');
  if (!['vanilla', 'custom', 'off'].includes(musicSource)) musicSource = 'vanilla';
  const volumes = { master: 0.7, effects: 0.8, music: 0.35, records: 1, weather: 0.75,
    blocks: 1, hostile: 1, neutral: 1, players: 1, ambient: 0.85, voice: 1, svcVoice: 1 };
  try {
    const stored = JSON.parse(loadPreference('mc-viewer-audio-volumes', '{}'));
    for (const key of Object.keys(volumes)) if (Number.isFinite(stored[key])) volumes[key] = Math.max(0, Math.min(1, stored[key]));
  } catch { /* invalid preferences use defaults */ }
  let context = null;
  let master = null;
  let manifest = null;
  let manifestEventCount = 0;
  const audioEvidence={requested:0,started:0,failed:0,missing:0,byCategory:{}};
  const missingEvents=new Map();
  let customCatalog = null;
  let catalogError = null;
  let catalogRequest = 0;
  let foreground = { speech: false, music: false };
  let foregroundTimer = null;
  let blockSounds = null;
  let disposed = false;
  let connected = socket.connected !== false;
  let generation = 0;
  let sequence = 0;
  let origin = null;
  let yaw = 0;
  let pitch = 0;
  let lastAudioError = null;
  let hasGesture = false;
  let lastMotionPosition = null;
  let stepDistance = 0;
  let lastStepAt = -Infinity;
  let lastUseAt = -Infinity;
  let lastWater = null;
  let swimDistance = 0;
  let lastSwimAt = -Infinity;
  let lastSplashAt = -Infinity;
  let burning = false;
  let nextFireAt = 0;
  let lastClickAt = -Infinity;
  let digKey = null;
  let lastDigAt = -Infinity;
  const musicState = { dimension: null, biome: null, underwater: false, gameMode: null };
  const weatherState = { raining: false, sky: null, precipitation: null };
  let nextRainAt = 0;
  let explicitMusic = null;
  let nextMusicAt = Infinity;
  let musicContextKey = null;
  let musicContextSince = 0;
  const voices = new Map();
  const channels = new Map();
  const entities = new Map();
  const buffers = new Map();
  const recentServerSounds = new Set();
  const bindings = [];
  const localTimers = new Map();
  const now = () => performance.now();
  const clips = cortiSvcClips(() => context, () => channel('svcVoice'), () => svcSubscribed);
  const svcPlayback = typeof cortiCreateSvcVoicePlayback === 'function' ? cortiCreateSvcVoicePlayback({
    context: () => context, destination: () => channel('svcVoice'), now,
    Decoder: window.AudioDecoder, Chunk: window.EncodedAudioChunk, secure: window.isSecureContext !== false,
    onUnsupported: () => { svcBrowserSupport = false; syncSvcSubscription(); update(); },
  }) : null;
  const syncSvcSubscription = () => {
    const next = Boolean(!disposed && connected && svcAvailable && svcEnabled
      && svcBrowserSupport && context?.state === 'running' && volumes.master && volumes.svcVoice);
    if (svcSubscribed === next) return;
    svcSubscribed = next;
    if (connected) socket.emit('svcVoiceSubscribe', next, 1, 1);
    if (!next) { clips.stop(); svcPlayback?.reset(); }
  };
  const audioContextChanged = () => { syncSvcSubscription(); update(); };
  const musicIncluded = () => manifest?.audioProfile !== 'effects-only';
  const musicAvailable = () => musicSource === 'custom' ? Boolean(customCatalog) : Boolean(manifest && musicIncluded());
  const musicCandidate = () => musicSource === 'off' ? null : musicSource === 'custom'
    ? customCatalog?.tracks.length ? 'music.custom' : null : explicitMusic ?? cortiMusicEvent(musicState, manifest?.events);
  const musicGate = () => {
    if (disposed) return 'disposed';
    if (!musicEnabled || musicSource === 'off') return 'disabled';
    if (musicSource === 'vanilla' && manifest && !musicIncluded()) return 'not-installed';
    if (!musicAvailable()) return musicSource === 'custom' ? 'catalog-unavailable' : 'resources-unavailable';
    if (!connected) return 'disconnected';
    if (context?.state !== 'running') return 'browser-locked';
    if (foreground.music) return 'foreground-music';
    if (!origin) return 'listener-unknown';
    if (!musicCandidate()) return 'context-unavailable';
    if (!volumes.master || !volumes.music) return 'muted';
    if ([...voices.values()].some(voice => voice.category === 'records')) return 'record-playing';
    const music = [...voices.values()].find(voice => voice.category === 'music');
    if (music) return music.started ? 'playing' : 'loading';
    return Number.isFinite(nextMusicAt) ? 'scheduled' : 'awaiting-schedule';
  };
  const state = () => ({ available: Boolean(AudioContextClass && (manifest || customCatalog)), unlocked: context?.state === 'running',
    evidence:{...audioEvidence,byCategory:{...audioEvidence.byCategory},missingEvents:[...missingEvents].map(([name,count])=>({name,count}))},
    blockSoundsAvailable: Boolean(blockSounds), musicIncluded: musicIncluded(),
    manifestEventCount,
    soundEnabled: enabled, musicEnabled, musicSource, volumes: { ...volumes }, voices: voices.size, pendingLocalSounds: localTimers.size,
    customCatalogAvailable: Boolean(customCatalog), customTrackCount: customCatalog?.tracks.length ?? 0,
    catalogError, foregroundAudio: { ...foreground },
    svcVoice: { available: svcAvailable, supported: svcBrowserSupport, enabled: svcEnabled,
      subscribed: svcSubscribed, ...svcPlayback?.stats() },
    music: [...voices.values()].find(voice => voice.category === 'music')?.name ?? null,
    musicTrack: [...voices.values()].find(voice => voice.category === 'music')?.track ?? null,
    playback: { contextState: context?.state ?? null, contextTime: Number.isFinite(context?.currentTime) ? context.currentTime : null,
      streams: [...voices.values()].filter(voice => voice.streaming).map(voice => ({ name: voice.name, track: voice.track,
        started: voice.started, paused: voice.media?.paused ?? null,
        currentTime: Number.isFinite(voice.media?.currentTime) ? voice.media.currentTime : null,
        duration: Number.isFinite(voice.media?.duration) ? voice.media.duration : null,
        readyState: voice.media?.readyState ?? null, errorCode: voice.media?.error?.code ?? null })) },
    error: lastAudioError, connected, originKnown: Boolean(origin), dimension: musicState.dimension,
    biome: musicState.biome, musicCandidate: musicCandidate(), musicGate: musicGate(),
    musicWaitMs: Number.isFinite(nextMusicAt) ? Math.max(0, Math.ceil(nextMusicAt - now())) : null });
  let lastUiState = '';
  const update = () => {
    const snapshot = state();
    const serialized = JSON.stringify(snapshot);
    if (serialized === lastUiState) return;
    lastUiState = serialized;
    const available = AudioContextClass && manifest;
    const bgmAvailable = AudioContextClass && musicAvailable();
    if (button) {
      button.textContent = !AudioContextClass ? '音效 不支持' : !manifest ? '音效 未就绪'
        : !enabled ? '音效 关闭' : snapshot.unlocked ? '音效 开启' : '音效 点击开启';
      button.dataset.active = String(enabled && snapshot.unlocked && available);
      button.title = !AudioContextClass ? '浏览器不支持网页音频' : !manifest ? '音效资源未就绪：本机还没有准备好音效资源' : '';
      button.setAttribute('aria-pressed', String(enabled));
    }
    if (musicButton) {
      musicButton.textContent = !musicEnabled || musicSource === 'off' ? '音乐 关闭' : snapshot.musicGate === 'not-installed' ? '音乐 未安装' : !bgmAvailable ? '音乐 未就绪'
        : !snapshot.unlocked ? '音乐 点击开启'
          : snapshot.musicGate === 'foreground-music' ? '音乐 暂候'
          : snapshot.musicGate === 'muted' ? '音乐 静音'
            : snapshot.musicGate === 'playing' ? '音乐 播放中'
              : snapshot.musicGate === 'loading' ? '音乐 加载中'
                : snapshot.musicGate === 'scheduled' ? `音乐 ${cortiAudioWaitLabel(snapshot.musicWaitMs)}` : '音乐 等待';
      musicButton.dataset.active = String(musicEnabled && musicSource !== 'off' && snapshot.unlocked && bgmAvailable);
      musicButton.setAttribute('aria-pressed', String(musicEnabled));
      musicButton.title = cortiAudioStatus(snapshot);
    }
    if (testButton) testButton.disabled = !available || !connected || !enabled || !volumes.master || !volumes.effects;
    if (playMusicButton) playMusicButton.disabled = !bgmAvailable || !connected || !origin || !musicCandidate() || foreground.music
      || !volumes.master || !volumes.music || [...voices.values()].some(voice => ['music', 'records'].includes(voice.category));
    if (sourceSelect) sourceSelect.value = musicSource;
    if (svcButton) {
      svcButton.hidden = svcAvailable === null;
      svcVolumeControl.hidden = svcButton.hidden;
      svcButton.disabled = (!connected || !svcAvailable || svcBrowserSupport !== true) && !svcEnabled;
      const label = svcBrowserSupport === false ? '浏览器不支持'
        : !connected || !svcAvailable ? '未连接'
          : svcBrowserSupport === null ? '检测中'
            : !svcEnabled ? '关闭' : !snapshot.unlocked ? '点击开启'
              : !volumes.master || !volumes.svcVoice ? '静音' : '开启';
      svcButton.textContent = `附近语音 ${label}`;
      svcButton.title = svcBrowserSupport === false ? '附近语音需要支持 Opus 解码的浏览器及 HTTPS 或本机页面' : '';
      svcButton.setAttribute('aria-pressed', String(svcEnabled));
    }
    const output = document.querySelector('[data-corti-audio-status]');
    if (output) {
      output.textContent = cortiAudioStatus(snapshot);
      const diagnostics = { audioOriginKnown: String(snapshot.originKnown),
        audioDimension: snapshot.dimension ?? '', audioBiome: snapshot.biome ?? '',
        audioManifestEvents: String(snapshot.manifestEventCount),
        audioMusicCandidate: snapshot.musicCandidate ?? '', audioMusicGate: snapshot.musicGate,
        audioMusicSource: snapshot.musicSource, audioMusicTrack: snapshot.musicTrack ?? '',
        audioForegroundSpeech: String(snapshot.foregroundAudio.speech), audioForegroundMusic: String(snapshot.foregroundAudio.music),
        audioMusicWaitMs: snapshot.musicWaitMs === null ? '' : String(snapshot.musicWaitMs),
      };
      for (const [key, value] of Object.entries(diagnostics)) if (output.dataset[key] !== value) output.dataset[key] = value;
    }
    window.dispatchEvent(new CustomEvent('mc-viewer-audio-state', { detail: snapshot }));
  };
  const channelVolume = category => category === 'music'
    ? (musicEnabled && musicSource !== 'off' ? volumes.music * (foreground.music ? 0 : foreground.speech ? 0.2 : 1) : 0)
    : category === 'svcVoice' ? (svcEnabled ? volumes.svcVoice : 0)
      : enabled ? volumes.effects * (volumes[category] ?? 1) : 0;
  const mixer = () => {
    if (master) master.gain.value = volumes.master;
    for (const [category, gain] of channels) gain.gain.value = channelVolume(category);
    syncSvcSubscription();
    update();
  };
  const channel = category => {
    if (!channels.has(category)) {
      const gain = context.createGain();
      gain.gain.value = channelVolume(category);
      gain.connect(master);
      channels.set(category, gain);
    }
    return channels.get(category);
  };
  const updateListener = () => {
    if (!context || !origin) return;
    const listener = context.listener;
    const forward = [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
    if (listener.positionX) {
      for (const [key, value] of Object.entries({ positionX: origin.x, positionY: origin.y + 1.62,
        positionZ: origin.z, forwardX: forward[0], forwardY: forward[1], forwardZ: forward[2],
        upX: 0, upY: 1, upZ: 0 })) listener[key].value = value;
    } else { listener.setPosition(origin.x, origin.y + 1.62, origin.z); listener.setOrientation(...forward, 0, 1, 0); }
  };
  const setSpatialPosition = (node, position) => {
    if (node.positionX) { node.positionX.value = position.x; node.positionY.value = position.y; node.positionZ.value = position.z; }
    else node.setPosition(position.x, position.y, position.z);
  };
  const scheduleMusic = (first = false) => {
    const delay = musicSource === 'custom' ? (first ? 1000 + Math.random() * 2000 : 3000 + Math.random() * 5000)
      : (first ? 10_000 + Math.random() * 20_000 : 300_000 + Math.random() * 300_000);
    nextMusicAt = now() + delay;
  };
  const finish = voice => {
    if (voice.finished) return;
    voice.finished = true;
    voices.delete(voice.id);
    voice.source?.disconnect(); voice.gain?.disconnect(); voice.panner?.disconnect();
    if (voice.media) { voice.media.pause(); voice.media.removeAttribute('src'); voice.media.load(); }
    if (voice.category === 'music' && !disposed) scheduleMusic();
    update();
  };
  const stopVoice = voice => {
    voice.cancelled = true;
    if (voice.media) voice.media.pause();
    try { voice.source?.stop?.(); } catch { /* pending/ended source */ }
    finish(voice);
  };
  const stop = (filter = {}) => {
    filter ??= {};
    const name = filter.name === undefined ? null : cortiAudioName(filter.name);
    if (filter.name !== undefined && !name) return;
    if (filter.category !== undefined && ![...cortiAudioCategories, 'master'].includes(filter.category)) return;
    for (const [timer, event] of localTimers) if ((!name || event.name === name)
      && (filter.category === undefined || cortiAudioCategory(event) === filter.category)
      && (!filter.position || (event.position && Math.hypot(event.position.x - filter.position.x,
        event.position.y - filter.position.y, event.position.z - filter.position.z) <= 1))) {
      clearTimeout(timer); localTimers.delete(timer);
    }
    for (const voice of [...voices.values()]) if ((!name || voice.name === name)
      && (filter.category === undefined || voice.category === filter.category)
      && (!filter.position || (voice.position && Math.hypot(voice.position.x - filter.position.x,
        voice.position.y - filter.position.y, voice.position.z - filter.position.z) <= 1))) stopVoice(voice);
  };
  const setForegroundAudio = value => {
    if (disposed || typeof value?.speech !== 'boolean' || typeof value?.music !== 'boolean') return false;
    clearTimeout(foregroundTimer); foregroundTimer = null;
    const wasMusic = foreground.music;
    foreground = { speech: value.speech, music: value.music };
    // An awaiting media.play() has not become an established background track.
    if (foreground.music) for (const voice of [...voices.values()])
      if (voice.category === 'music' && !voice.started) stopVoice(voice);
    if (wasMusic && !foreground.music && ![...voices.values()].some(voice => voice.category === 'music')) scheduleMusic(true);
    mixer(); return true;
  };
  const foregroundMessage = event => {
    if (disposed || event?.data?.type !== 'mc-viewer.foreground-audio'
      || typeof event.data.detail?.speech !== 'boolean' || typeof event.data.detail?.music !== 'boolean'
      || !event.source) return;
    const frame = [...document.querySelectorAll('iframe')].find(frame => {
      if (frame.contentWindow !== event.source || !frame.src) return false;
      try { const origin = new URL(frame.src, document.baseURI).origin; return origin !== 'null' && origin === event.origin; }
      catch { return false; }
    });
    if (!frame || !setForegroundAudio(event.data.detail)) return;
    foregroundTimer = setTimeout(() => { foregroundTimer = null; setForegroundAudio({ speech: false, music: false }); }, 3500);
  };
  window.addEventListener('message', foregroundMessage);
  const setMusicSource = value => {
    if (disposed || !['vanilla', 'custom', 'off'].includes(value)) return false;
    if (musicSource === value) return true;
    musicSource = value; savePreference('mc-viewer-music-source', value);
    stop({ category: 'music' }); musicContextKey = null; scheduleMusic(true); mixer(); return true;
  };
  const reloadCatalog = async () => {
    if (disposed) return false;
    if(manifest?.optionalResources?.customBgm===false){customCatalog=null;catalogError='未安装可选原创音乐目录';update();return false;}
    const request = ++catalogRequest;
    try {
      const response = await fetch('/sounds/custom-bgm.json', { cache: 'no-cache' });
      if (!response.ok) throw Error('Missing custom BGM catalog');
      const value = cortiCustomBgmCatalog(await response.json());
      if (!value) throw Error('Invalid custom BGM catalog');
      if (disposed || request !== catalogRequest) return false;
      customCatalog = value; catalogError = null;
      if (musicSource === 'custom' && ![...voices.values()].some(voice => voice.category === 'music')) scheduleMusic(true);
      update(); return true;
    } catch {
      if (!disposed && request === catalogRequest) { catalogError = '无法更新原创音乐目录，保留上次有效目录'; update(); }
      return false;
    }
  };
  const reset = () => {
    generation += 1; stop();
    clips.stop(); svcPlayback?.reset();
    for (const timer of localTimers.keys()) clearTimeout(timer);
    localTimers.clear(); entities.clear(); recentServerSounds.clear();
    origin = null; explicitMusic = null; musicContextKey = null;
    lastMotionPosition = null; stepDistance = 0; lastStepAt = -Infinity; lastUseAt = -Infinity;
    lastWater = null; swimDistance = 0; lastSwimAt = -Infinity; lastSplashAt = -Infinity;
    burning = false; nextFireAt = 0; lastClickAt = -Infinity;
    digKey = null; lastDigAt = -Infinity;
    musicState.dimension = null; musicState.biome = null; musicState.underwater = false; musicState.gameMode = null;
    weatherState.raining = false; weatherState.sky = null; weatherState.precipitation = null; nextRainAt = 0;
    nextMusicAt = Infinity;
    clearTimeout(foregroundTimer); foregroundTimer = null; foreground = { speech: false, music: false }; mixer();
  };
  const resume = async ({ restorePreference = false } = {}) => {
    if (disposed || !AudioContextClass || (!hasGesture && !restorePreference)
      || (!enabled && !musicEnabled && !svcEnabled)) return;
    try {
      if (!context) {
        context = new AudioContextClass();
        master = context.createGain(); master.gain.value = volumes.master; master.connect(context.destination);
        context.addEventListener?.('statechange', audioContextChanged);
      }
      await context.resume();
      lastAudioError = context.state === 'running' ? null : '浏览器仍未允许声音，请再点击音频按钮';
      updateListener();
      if (musicEnabled && nextMusicAt === Infinity) scheduleMusic(true);
    } catch { lastAudioError = '浏览器未允许声音，请点击音频按钮'; }
    audioContextChanged();
  };
  let svcRestoreAttempted = false;
  const restoreSvcPreference = () => {
    if (svcRestoreAttempted || !connected || !svcAvailable || !svcBrowserSupport || !svcEnabled
      || !volumes.master || !volumes.svcVoice || context?.state === 'running') return;
    // A saved opt-in can request a resume. Playback still waits for the browser
    // to put the AudioContext into its running state.
    svcRestoreAttempted = true;
    void resume({ restorePreference: true });
  };
  const validPosition = value => value && ['x', 'y', 'z'].every(key => Number.isFinite(value[key]));
  // A same-material event from a different block (or a different actor) is
  // not an echo. Each native packet can absorb only one local prediction.
  const consumeEcho = (event, seenAt) => {
    const stamp = now();
    for (const entry of recentServerSounds) {
      if (stamp - entry.at >= 400) { recentServerSounds.delete(entry); continue; }
      const sameSound = entry.name === event.name ||
        (event.name.endsWith('.hurt') && entry.name.startsWith(`${event.name}_`));
      if (entry.at < seenAt - 100 || !sameSound) continue;
      if (entry.entityId != null && event.entityId != null) {
        if (entry.entityId !== event.entityId) continue;
      } else if (entry.position && (event.position || origin)) {
        // A level event reports the block corner; the sound may use its center.
        const a = entry.position, b = event.position ?? origin;
        if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > (event.position ? 0.9 : 2)) continue;
      }
      recentServerSounds.delete(entry);
      return true;
    }
    return false;
  };
  const play = async (raw, local = false) => {
    const name = cortiAudioName(raw?.name);
    if(name)audioEvidence.requested++;
    if (disposed || !name || !connected || context?.state !== 'running') return false;
    const event = { ...raw, name };
    const category = cortiAudioCategory(event);
    const custom = local && category === 'music' && musicSource === 'custom' && name === 'music.custom';
    if (!custom && manifest && !musicIncluded() && ['music', 'records'].includes(category)) return false;
    if ((!manifest && !custom) || (category === 'music' && (musicSource === 'off' || foreground.music
      || (musicSource === 'custom' && !custom)))) return false;
    if (!channelVolume(category) || !volumes.master) return false;
    const variants = custom ? customCatalog?.tracks : manifest?.events?.[name];
    if(!custom && manifest && !Object.hasOwn(manifest.events??{},name)) {
      audioEvidence.missing++;
      if(missingEvents.size<16 || missingEvents.has(name))missingEvents.set(name,(missingEvents.get(name)??0)+1);
      return false;
    }
    const random = typeof event.seed === 'string' || Number.isFinite(event.seed)
      ? [...String(event.seed)].reduce((hash, character) => (Math.imul(hash, 31) + character.charCodeAt(0)) >>> 0, 2166136261) / 4294967296
      : Math.random();
    const variant = cortiSoundVariant(variants, random);
    if (!variant || !/^[a-z0-9_/-]+\.ogg$/.test(variant.file || '')) return false;
    const isStream = variant.stream === true || category === 'music' || category === 'records';
    if (voices.size >= 48 || (isStream && [...voices.values()].filter(voice => voice.streaming).length >= 6)) return false;
    const position = validPosition(event.position) ? event.position : entities.get(event.entityId);
    const volume = Number.isFinite(event.volume) ? Math.max(0, Math.min(16, event.volume)) : 1;
    const maxDistance = Number.isFinite(event.fixedRange) && event.fixedRange > 0 ? event.fixedRange
      : (variant.attenuationDistance || 16) * Math.max(1, volume);
    if (!volume || (position && origin && Math.hypot(position.x - origin.x, position.y - origin.y, position.z - origin.z) >= maxDistance)) return false;
    if (!local) {
      recentServerSounds.add({ name, entityId: event.entityId, position, at: now() });
      if (recentServerSounds.size > 256) recentServerSounds.delete(recentServerSounds.keys().next().value);
    }
    const voice = { id: ++sequence, name, category, streaming: isStream, entityId: event.entityId,
      started: false, track: custom ? variant.title
        : variant.file.split('/').at(-1).replace(/\.ogg$/, '').replace(/_/g, ' ').replace(/\b[a-z]/g, letter => letter.toUpperCase()),
      position: position ? { ...position } : null, managedWeather: local && event.clientWeather === true,
      managedBurning: local && event.clientBurning === true,
      managedMusic: local && category === 'music', generation, createdAt: now(), cancelled: false, finished: false };
    voices.set(voice.id, voice);
    const attach = source => {
      voice.source = source;
      voice.gain = context.createGain();
      voice.gain.gain.value = Math.max(0, Math.min(1, volume * (Number.isFinite(variant.volume) ? variant.volume : 1)));
      source.connect(voice.gain);
      if (position && category !== 'music') {
        voice.panner = context.createPanner();
        voice.panner.panningModel = 'equalpower'; voice.panner.distanceModel = 'linear';
        voice.panner.refDistance = 0; voice.panner.maxDistance = maxDistance; voice.panner.rolloffFactor = 1;
        setSpatialPosition(voice.panner, position);
        voice.gain.connect(voice.panner).connect(channel(category));
      } else voice.gain.connect(channel(category));
    };
    const rate = Math.max(0.01, Math.min(8, (Number.isFinite(event.pitch) ? event.pitch : 1)
      * (Number.isFinite(variant.pitch) ? variant.pitch : 1)));
    try {
      if (isStream) {
        const media = new Audio(`/sounds/${variant.file}`);
        voice.media = media; media.preload = 'none'; media.playbackRate = rate;
        media.preservesPitch = false; media.addEventListener('ended', () => finish(voice), { once: true });
        media.addEventListener('error', () => { lastAudioError = '部分声音资源无法播放'; finish(voice); }, { once: true });
        attach(context.createMediaElementSource(media));
        await media.play();
      } else {
        let pending = buffers.get(variant.file);
        if (!pending) {
          pending = fetch(`/sounds/${variant.file}`).then(response => {
            if (!response.ok) throw Error('Missing sound resource'); return response.arrayBuffer();
          }).then(bytes => context.decodeAudioData(bytes));
          buffers.set(variant.file, pending);
          if (buffers.size > 128) buffers.delete(buffers.keys().next().value);
          void pending.catch(() => { if (buffers.get(variant.file) === pending) buffers.delete(variant.file); });
        }
        const buffer = await pending;
        if (voice.cancelled || voice.generation !== generation || disposed || !connected
          || context.state !== 'running' || !channelVolume(category) || now() - voice.createdAt > 1500) { finish(voice); return false; }
        const source = context.createBufferSource(); source.buffer = buffer; source.playbackRate.value = rate;
        attach(source); source.onended = () => finish(voice); source.start();
      }
      if (voice.cancelled || voice.generation !== generation || disposed || !connected
        || context.state !== 'running' || !channelVolume(category) || !volumes.master) { stopVoice(voice); return false; }
      voice.started = true;audioEvidence.started++;audioEvidence.byCategory[category]=(audioEvidence.byCategory[category]??0)+1; update(); return true;
    } catch {
      audioEvidence.failed++;
      if (!voice.cancelled && voice.generation === generation && !disposed && connected)
        lastAudioError = '部分声音资源无法读取或解码，请检查本地音频资源';
      finish(voice); return false;
    }
  };
  // Collect packets trigger this client-side vanilla sound. An explicit server
  // sound for the same collection wins instead of producing a duplicate.
  const playLocal = event => {
    if (disposed || !connected || localTimers.size >= 64) return;
    const token = generation;
    const seenAt = now();
    const timer = setTimeout(() => {
      localTimers.delete(timer);
      if (token !== generation || disposed) return;
      if (event.clientBurning && !burning) return;
      if (event.clientWeather && (!weatherState.raining || !Number.isFinite(weatherState.sky)
        || weatherState.sky < 14 || weatherState.precipitation !== 'rain')) return;
      if (event.actor && event.actor !== entities.get(event.entityId)?.name) return;
      if (consumeEcho(event, seenAt)) return;
      void play(event, true);
    }, 100);
    localTimers.set(timer, event);
  };
  const localPresentation = event => {
    if (event?.kind === 'block_place' && validPosition(event.position)) {
      const sound = cortiBlockSound(event.blockName, 'place', blockSounds, manifest?.events);
      const { x, y, z } = event.position;
      if (sound) playLocal({ name: sound.name, category: 'blocks', position: { x: x + 0.5, y: y + 0.5, z: z + 0.5 },
        volume: (sound.volume + 1) / 2, pitch: sound.pitch * 0.8 });
      return;
    }
    if (event?.kind === 'explosion' && validPosition(event.position)) {
      const name = cortiAudioName(event.soundName);
      if (name) playLocal({ name, category: 'blocks', position: event.position, volume: 4,
        pitch: 0.7 * (1 + (Math.random() - Math.random()) * 0.2) });
      return;
    }
    if (event?.kind === 'world_event') {
      const effectId = Number.isInteger(event.effectId) ? event.effectId : event.id;
      const stationSound = cortiWorkstationLevelSounds[effectId];
      if (stationSound && validPosition(event.position)) {
        playLocal({ name: stationSound, category: 'blocks', position: event.position, volume: 0.8, pitch: 1 });
      } else if (effectId === 2001 && validPosition(event.position)) {
        const sound = cortiBlockSound(event.blockName, 'break', blockSounds, manifest?.events);
        if (sound) playLocal({ name: sound.name, category: 'blocks', position: event.position,
          volume: (sound.volume + 1) / 2, pitch: sound.pitch * 0.8 });
      } else if (effectId === 1010 && cortiAudioMinecraftVersion !== '26.1' && validPosition(event.position)) {
        const item = String(event.itemName || '').replace(/^minecraft:/, '');
        if (/^music_disc_[a-z0-9_]+$/.test(item)) {
          const name = `music_disc.${item.slice('music_disc_'.length)}`;
          if (manifest?.events?.[name]?.length) {
            // Plugins can supply the raw record sound as well as the vanilla
            // level event. Keep that fresh same-position voice in either order.
            const forwarded = [...voices.values()].some(voice => voice.category === 'records' && voice.name === name
              && now() - voice.createdAt < 400 && voice.position
              && Math.hypot(voice.position.x - event.position.x, voice.position.y - event.position.y,
                voice.position.z - event.position.z) < 1);
            if (forwarded) { stop({ category: 'music' }); return; }
            stop({ category: 'music' }); stop({ category: 'records', position: event.position });
            playLocal({ name, category: 'records', position: event.position, volume: 4, pitch: 1, fixedRange: 64 });
          }
        }
      } else if (effectId === 1011 && validPosition(event.position)) stop({ category: 'records', position: event.position });
      // Also verified against official 26.1 LevelEvent constants. Jukebox 1010
      // is registry-song based in 26.1: never reinterpret it as an old item ID.
      // Blaze firing is a level event,
      // rather than a sound_effect packet, and must not remain silent.
      else if (effectId === 1018 && validPosition(event.position)) playLocal({ name: 'entity.blaze.shoot',
        category: 'hostile', position: event.position, volume: 2, pitch: 1 + (Math.random() - Math.random()) * 0.2 });
      return;
    }
    if (event?.kind !== 'pickup' || event.self !== true || !['item', 'experience_orb'].includes(event.entityName)) return;
    playLocal({ name: event.entityName === 'experience_orb' ? 'entity.experience_orb.pickup' : 'entity.item.pickup',
      category: 'players', position: null, volume: 0.2,
      pitch: event.entityName === 'experience_orb' ? 0.9 + Math.random() * 0.3 : 1.5 + Math.random() * 0.4 });
  };
  const avatarSounds = packet => {
    const pos = validPosition(packet?.entity?.pos) ? packet.entity.pos : origin;
    const moved = validPosition(pos) && lastMotionPosition ? Math.hypot(pos.x - lastMotionPosition.x,
      pos.y - lastMotionPosition.y, pos.z - lastMotionPosition.z) : 0;
    if (packet?.inWater === true) {
      // A first snapshot can already be underwater; it is not an entry event.
      if (lastWater === false && moved > 0.05 && moved < 4 && now() - lastSplashAt >= 1200) {
        playLocal({ name: 'entity.player.splash', category: 'players', position: null,
          volume: Math.min(0.6, Math.max(0.15, moved * 0.4)), pitch: 1 });
        lastSplashAt = now();
      }
      if (lastWater === true && moved < 4) swimDistance += moved; else swimDistance = 0;
      if (swimDistance >= 1 && now() - lastSwimAt >= 350) {
        playLocal({ name: 'entity.player.swim', category: 'players', position: null, volume: 0.2, pitch: 1 });
        swimDistance = 0; lastSwimAt = now();
      }
    } else swimDistance = 0;
    if (typeof packet?.inWater === 'boolean') lastWater = packet.inWater;
    if (typeof packet?.burning === 'boolean') burning = packet.burning;
    tickBurning();
    if (validPosition(pos) && lastMotionPosition && packet.onGround === true && packet.inWater !== true && packet.inLava !== true) {
      const travelled = Math.hypot(pos.x - lastMotionPosition.x, pos.z - lastMotionPosition.z);
      if (travelled < 4) stepDistance += travelled; else stepDistance = 0;
      if (stepDistance >= 1.6 && now() - lastStepAt >= 180) {
        const sound = cortiBlockSound(packet.surfaceBlock?.name, 'step', blockSounds, manifest?.events);
        if (sound) playLocal({ name: sound.name, category: 'players', position: null, volume: sound.volume * 0.15, pitch: sound.pitch });
        stepDistance = 0; lastStepAt = now();
      }
    } else stepDistance = 0;
    if (validPosition(pos)) lastMotionPosition = { ...pos };
    const held = packet?.heldItem ?? packet?.equipment?.[0] ?? packet?.entity?.equipment?.[0];
    if (packet?.usingHeldItem === true && now() - lastUseAt >= 350) {
      const drinking = ['potion', 'milk_bucket', 'honey_bottle'].includes(held?.name);
      if (packet.heldItemEdible === true || drinking) {
        playLocal({ name: drinking ? 'entity.generic.drink' : 'entity.generic.eat', category: 'players',
          position: null, volume: 0.5, pitch: 0.95 + Math.random() * 0.1 });
        lastUseAt = now();
      }
    }
  };
  const on = (name, handler) => { socket.on(name, handler); bindings.push([name, handler]); };
  let observedWindow = null;
  let lastSlotSound = -Infinity;
  let lastInteractionId = null;
  const interactionClick = () => playLocal({ name: 'ui.button.click', category: 'master', position: null, volume: 0.23, pitch: 1 });
  const resetInteractionAudio = () => { observedWindow = null; lastSlotSound = -Infinity; lastInteractionId = null; };
  on('containerState', packet => {
    if (!packet || !Number.isSafeInteger(packet.id) || !Array.isArray(packet.slots)) { observedWindow = null; return; }
    const count = Number.isInteger(packet.inventoryStart) ? Math.max(0, Math.min(54, packet.inventoryStart)) : 0;
    const contents = JSON.stringify(packet.slots.slice(0, count).map(slot =>
      slot ? [slot.name, slot.count, slot.customName] : null));
    if (observedWindow?.id === packet.id && observedWindow.contents !== contents && now() - lastSlotSound >= 180) {
      lastSlotSound = now();
      interactionClick();
    }
    observedWindow = { id: packet.id, contents };
  });
  on('viewerInteraction', event => {
    if (event?.phase !== 'active' || !Number.isSafeInteger(event.id) || event.id === lastInteractionId) return;
    lastInteractionId = event.id;
    if (event.kind === 'book-read' && event.page != null) playLocal({ name: 'item.book.page_turn', category: 'master',
      position: null, volume: 0.38, pitch: 1 });
    else if (['book-write', 'sign-write', 'rename'].includes(event.kind) || (event.kind === 'craft' && event.gridSize === 2)) interactionClick();
  });
  for (const name of ['viewerReset', 'disconnect']) on(name, resetInteractionAudio);
  const position = packet => {
    if (!validPosition(packet?.pos)) return;
    origin = { ...packet.pos }; yaw = Number.isFinite(packet.yaw) ? packet.yaw : yaw;
    pitch = Number.isFinite(packet.pitch) ? packet.pitch : pitch; updateListener();
  };
  const entity = packet => {
    if (!Number.isSafeInteger(packet?.id)) return;
    if (packet.delete) { entities.delete(packet.id); for (const voice of [...voices.values()]) if (voice.entityId === packet.id) stopVoice(voice); }
    else if (validPosition(packet.pos)) {
      entities.set(packet.id, { ...packet.pos, name: packet.name ?? entities.get(packet.id)?.name });
      for (const voice of voices.values()) if (voice.entityId === packet.id && voice.panner) setSpatialPosition(voice.panner, packet.pos);
    }
  };
  const tickMusic = () => {
    if (disposed || !musicAvailable() || !musicEnabled || musicSource === 'off' || foreground.music || !connected || !origin || context?.state !== 'running'
      || !volumes.master || !volumes.music) return;
    const key = musicCandidate();
    if (key !== musicContextKey) { musicContextKey = key; musicContextSince = now(); }
    const music = [...voices.values()].find(voice => voice.category === 'music');
    // Socket connect/reset may happen after the browser has already unlocked.
    // Start from the first actual world snapshot, without requiring a new click.
    if (key && !music && nextMusicAt === Infinity) scheduleMusic(true);
    // Water/biome boundaries settle before interrupting a playing track.
    if (music?.managedMusic && key !== music.name && now() - musicContextSince > 15_000) {
      stop({ category: 'music' }); scheduleMusic(true); return;
    }
    if (!key || music || [...voices.values()].some(voice => voice.category === 'records') || now() < nextMusicAt) return;
    nextMusicAt = Infinity;
    void play({ name: key, category: 'music', position: null, volume: 1, pitch: 1 }, true).then(ok => { if (!ok) scheduleMusic(); });
  };
  const tickWeather = () => {
    const rain = weatherState.raining && Number.isFinite(weatherState.sky) && weatherState.sky >= 14
      && weatherState.precipitation === 'rain';
    if (!rain) {
      for (const voice of [...voices.values()]) if (voice.managedWeather) stopVoice(voice);
      return;
    }
    if (disposed || !manifest || !enabled || !connected || !origin || context?.state !== 'running'
      || now() < nextRainAt || [...voices.values()].some(voice => voice.managedWeather)) return;
    nextRainAt = now() + 1500;
    playLocal({ name: 'weather.rain', category: 'weather', position: null, volume: 0.2, pitch: 1, clientWeather: true });
  };
  const tickBurning = () => {
    if (!burning) {
      for (const voice of [...voices.values()]) if (voice.managedBurning) stopVoice(voice);
      return;
    }
    if (disposed || !manifest || !enabled || !connected || context?.state !== 'running'
      || now() < nextFireAt || [...voices.values()].some(voice => voice.managedBurning)) return;
    nextFireAt = now() + 1800;
    playLocal({ name: 'block.fire.ambient', category: 'blocks', position: null, volume: 0.15, pitch: 1, clientBurning: true });
  };
  on('worldSound', event => {
    const category = cortiAudioCategory(event || {});
    if (category === 'music' && (musicSource !== 'vanilla' || foreground.music)) return;
    if ((category === 'records' || category === 'music') && channelVolume(category)) stop({ category: 'music' });
    void play(event);
  });
  on('worldSoundStop', stop); on('stopSound', stop);
  on('position', position); on('entity', entity); on('entityMoved', entity); on('playerEntity', entity);
  on('avatarState', packet => {
    if (packet?.entity) {
      entity(packet.entity);
      // Stationary Mineflayer bots still publish HUD snapshots. Their exact own
      // entity position is also a listener snapshot, not a guessed origin.
      if (validPosition(packet.entity.pos)) position({ pos: packet.entity.pos, yaw: packet.entity.yaw, pitch: packet.entity.pitch });
    }
    avatarSounds(packet);
    musicState.underwater = packet?.underwater === true || packet?.headInWater === true;
    if (typeof packet?.gameMode === 'string') musicState.gameMode = packet.gameMode;
  });
  on('biome', packet => {
    if (typeof packet?.dimension === 'string') musicState.dimension = packet.dimension;
    if (typeof packet?.name === 'string') musicState.biome = packet.name;
    weatherState.precipitation = packet?.precipitation === 'rain' ? 'rain' : packet?.precipitation === 'snow' ? 'snow' : null;
  });
  on('weather', packet => { weatherState.raining = packet?.raining === true; tickWeather(); });
  on('lightingState', packet => { weatherState.sky = Number.isFinite(packet?.sky) ? packet.sky : null; tickWeather(); });
  on('musicContext', packet => { explicitMusic = cortiAudioName(packet?.name); });
  on('digProgress', packet => {
    if (!Number.isInteger(packet?.stage) || packet.stage < 0 || packet.stage > 9) { digKey = null; return; }
    const key = `${packet.x},${packet.y},${packet.z}`;
    if (key !== digKey || now() - lastDigAt >= 250) {
      const sound = cortiBlockSound(packet.blockName, 'hit', blockSounds, manifest?.events);
      if (sound) playLocal({ name: sound.name, category: 'blocks', position: { x: packet.x + 0.5, y: packet.y + 0.5, z: packet.z + 0.5 }, volume: (sound.volume + 1) / 8, pitch: sound.pitch * 0.5 });
      digKey = key; lastDigAt = now();
    }
  });
  // An actual attack instruction has a swing sound, but never implies a hit.
  on('tacticalAttack', () => playLocal({ name: 'entity.player.attack.nodamage', category: 'players', position: null, volume: 1, pitch: 1 }));
  on('combatFeedback', packet => {
    if (packet?.critical === true) playLocal({ name: 'entity.player.attack.crit', category: 'players', position: null, volume: 1, pitch: 1 });
  });
  // The damage packet, unlike an attempted swing, proves an actual hurt event.
  // A hidden or unknown actor must not acquire a sound identity from a guess.
  on('entityDamage', event => {
    if (!Number.isSafeInteger(event?.id)) return;
    const actor = entities.get(event.id);
    const type = event.isSelf === true ? 'player' : actor?.name;
    if (!/^[a-z0-9_]+$/.test(type ?? '')) return;
    const name = `entity.${type}.hurt`;
    if (!manifest?.events?.[name]?.length) return;
    const category = type === 'player' ? 'players' :
      /^(?:zombie|skeleton|wither_skeleton|creeper|spider|cave_spider|drowned|husk|witch|pillager|enderman|slime|blaze|stray|phantom|bogged|warden)$/.test(type)
        ? 'hostile' : 'neutral';
    playLocal({ name, category, position: actor ?? origin, entityId: event.id,
      actor: event.isSelf ? undefined : type, volume: 1, pitch: 1 });
  });
  on('presentationEvent', localPresentation); on('viewerReset', reset);
  on('svcVoiceAvailable', available => {
    if (typeof available !== 'boolean') return;
    svcAvailable = available;
    if (available && svcBrowserSupport === null) void (svcPlayback?.supported() ?? Promise.resolve(false)).then(supported => {
      if (disposed) return;
      svcBrowserSupport = supported && Boolean(AudioContextClass);
      restoreSvcPreference();
      audioContextChanged();
    });
    else restoreSvcPreference();
    audioContextChanged();
  });
  on('svcVoiceReset', () => { clips.stop(); svcPlayback?.reset(); });
  on('svcClipStop', clips.stop);
  on('svcVoiceClip', clips.play);
  on('svcVoice', packet => { if (svcSubscribed) svcPlayback?.packet(packet); });
  on('svcVoiceDrain', (stream, acknowledge) => {
    if (!svcPlayback || typeof acknowledge !== 'function') return;
    void svcPlayback.drainSelf(stream).then(() => acknowledge({ stream }), () => {});
  });
  on('disconnect', () => { connected = false; if (svcAvailable !== null) svcAvailable = false; reset(); update(); });
  on('connect', () => { connected = true; reset(); update(); });
  const gesture = () => { hasGesture = true; void resume(); };
  // Let the dedicated button's click own its unlock/toggle decision. Unlocking
  // on pointerdown first would turn an initial "enable" click into "disable".
  const pageGesture = event => {
    if (event?.target === button || event?.target === musicButton || button?.contains?.(event?.target)
      || musicButton?.contains?.(event?.target) || event?.target === testButton || event?.target === playMusicButton
      || testButton?.contains?.(event?.target) || playMusicButton?.contains?.(event?.target)
      || event?.target === svcButton || svcButton?.contains?.(event?.target)) return;
    gesture();
  };
  document.addEventListener('pointerdown', pageGesture, { passive: true });
  document.addEventListener('keydown', pageGesture);
  const uiClick = event => {
    if (event?.isTrusted === false || !enabled || now() - lastClickAt < 90) return;
    if (event?.target === testButton || event?.target === playMusicButton
      || testButton?.contains?.(event?.target) || playMusicButton?.contains?.(event?.target)) return;
    const control = event?.target?.closest?.('button,[role="button"],summary');
    if (!control || control.disabled) return;
    lastClickAt = now();
    playLocal({ name: 'ui.button.click', category: 'master', position: null, volume: 0.25, pitch: 1 });
  };
  document.addEventListener('click', uiClick);
  const toggleEffects = () => {
    hasGesture = true; enabled = !enabled || context?.state !== 'running';
    savePreference('corti-viewer-sound', enabled ? 'on' : 'off');
    if (!enabled) for (const voice of [...voices.values()]) if (voice.category !== 'music') stopVoice(voice);
    mixer(); if (enabled) void resume();
  };
  const toggleMusic = () => {
    if (musicSource === 'off') { setMusicSource('vanilla'); musicEnabled = false; }
    hasGesture = true; musicEnabled = !musicEnabled || context?.state !== 'running';
    savePreference('corti-viewer-music', musicEnabled ? 'on' : 'off');
    if (!musicEnabled) stop({ category: 'music' }); else scheduleMusic(true);
    mixer(); if (musicEnabled) void resume();
  };
  const toggleSvcVoice = () => {
    if (disposed) return;
    if (svcEnabled && (context?.state === 'running' || !svcAvailable || !svcBrowserSupport)) svcEnabled = false;
    else if (svcAvailable && svcBrowserSupport) svcEnabled = true;
    else return;
    hasGesture = true;
    savePreference('mc-viewer-svc-voice', svcEnabled ? 'on' : 'off');
    mixer(); if (svcEnabled) void resume();
  };
  svcButton?.addEventListener('click', toggleSvcVoice);
  button?.addEventListener('click', toggleEffects); musicButton?.addEventListener('click', toggleMusic);
  const testSound = async () => {
    hasGesture = true;
    await resume();
    return play({ name: 'ui.button.click', category: 'players', position: null, volume: 0.5, pitch: 1 }, true);
  };
  const playMusicNow = async () => {
    if (disposed || musicSource === 'off' || foreground.music) return false;
    hasGesture = true; musicEnabled = true;
    savePreference('corti-viewer-music', 'on'); mixer(); await resume();
    const key = musicCandidate();
    if (!key || !origin || !volumes.master || !volumes.music || foreground.music
      || [...voices.values()].some(voice => ['music', 'records'].includes(voice.category))) return false;
    nextMusicAt = Infinity;
    const played = await play({ name: key, category: 'music', position: null, volume: 1, pitch: 1 }, true);
    if (!played && !disposed && connected) scheduleMusic(true);
    update(); return played;
  };
  const onTestSound = () => { void testSound(); };
  const onPlayMusic = () => { void playMusicNow(); };
  const onSource = () => { setMusicSource(sourceSelect.value); gesture(); };
  const onReload = () => { void reloadCatalog(); };
  testButton?.addEventListener('click', onTestSound); playMusicButton?.addEventListener('click', onPlayMusic);
  sourceSelect?.addEventListener('change', onSource); reloadButton?.addEventListener('click', onReload);
  const inputs = [...document.querySelectorAll('[data-corti-audio-volume]')];
  const setVolume = (key, value) => {
    if (!Object.hasOwn(volumes, key) || !Number.isFinite(value)) return false;
    volumes[key] = Math.max(0, Math.min(1, value));
    savePreference('mc-viewer-audio-volumes', JSON.stringify(volumes)); mixer(); return true;
  };
  const inputHandlers = inputs.map(input => {
    const key = input.dataset.cortiAudioVolume;
    if (Object.hasOwn(volumes, key)) input.value = String(volumes[key]);
    const handler = () => { setVolume(key, Number(input.value)); gesture(); };
    input.addEventListener('input', handler); return [input, handler];
  });
  const timer = setInterval(() => { tickMusic(); tickWeather(); tickBurning(); svcPlayback?.prune(); update(); }, 1000);
  const controller = { state, setVolume, setMusicSource, reloadCatalog, setForegroundAudio, play, stop, reset, unlock: gesture,
    dispose() {
      if (disposed) return; disposed = true; reset(); clearInterval(timer);
      for (const [name, handler] of bindings) socket.off?.(name, handler);
      document.removeEventListener('pointerdown', pageGesture); document.removeEventListener('keydown', pageGesture);
      document.removeEventListener('click', uiClick);
      window.removeEventListener('message', foregroundMessage);
      button?.removeEventListener('click', toggleEffects); musicButton?.removeEventListener('click', toggleMusic);
      testButton?.removeEventListener('click', onTestSound); playMusicButton?.removeEventListener('click', onPlayMusic);
      sourceSelect?.removeEventListener('change', onSource); reloadButton?.removeEventListener('click', onReload);
      for (const control of installedControls) control.remove();
      for (const [input, handler] of inputHandlers) input.removeEventListener('input', handler);
      svcButton?.removeEventListener('click', toggleSvcVoice);
      context?.removeEventListener?.('statechange', audioContextChanged); void context?.close(); buffers.clear();
    } };
  window.addEventListener('pagehide', () => controller.dispose(), { once: true });
  window.cortiWorldAudio = controller;
  // Load optional custom music only after the deployment has declared it installed.
  // Metadata keeps the same URL across rebuilds. Revalidate it instead of
  // retaining a previous partial sound catalogue for the HTTP cache lifetime.
  void fetch('/sounds/manifest.json', { cache: 'no-cache' }).then(response => response.ok ? response.json() : null).then(value => {
    if (disposed) return;
    if (value?.minecraftVersion === cortiAudioMinecraftVersion && value.events && /^[a-f0-9]{40}$/.test(value.assetIndexSha1 || '')
      && /^[a-f0-9]{40}$/.test(value.soundsJsonSha1 || '')) {
      manifest = value;
      manifestEventCount = Object.keys(value.events).length;
      void reloadCatalog();
      // Ask Web Audio to restore an explicit choice after reload. The browser
      // can still require a gesture; the sound controls show it while suspended.
      if ((enabled && savedEffects === 'on') || (musicEnabled && musicSource !== 'off' && savedMusic === 'on')) {
        void resume({ restorePreference: true });
      }
    }
    else lastAudioError = `缺少匹配的本地 ${cortiAudioMinecraftVersion} 声音资源`;
    update();
  }).catch(() => { if (!disposed) { lastAudioError = '无法读取本地声音资源'; update(); } });
  void fetch('/sounds/block-sounds.json', { cache: 'no-cache' }).then(response => response.ok ? response.json() : null).then(value => {
    if (disposed) return;
    if (value?.minecraftVersion === cortiAudioMinecraftVersion && value.schemaVersion === 1 && value.blocks
      && typeof value.blocks === 'object' && !Array.isArray(value.blocks)) blockSounds = value.blocks;
    update();
  }).catch(() => { /* Packet-driven audio still works without optional block mapping. */ });
  update();
  return controller;
}

cortiInstallWorldSound(socket);
