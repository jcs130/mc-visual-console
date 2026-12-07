const codec = { codec: 'opus', sampleRate: 48_000, numberOfChannels: 1 };
const maxStreams = 16;
const maxRememberedStreams = 64;
const idleMs = 2_000;
const playoutLead = 0.045;
const maxPlayout = 0.25;
const maxDecodeQueue = 8;

/** Decode raw SVC packets into the viewer's existing Web Audio graph. */
export function createSvcVoicePlayback({
  context, destination, now = () => performance.now(),
  Decoder = globalThis.AudioDecoder, Chunk = globalThis.EncodedAudioChunk,
  secure = globalThis.isSecureContext !== false, onUnsupported = () => {},
}) {
  const streams = new Map();
  // Keep the last sequence after a stream goes idle. Late packets cannot
  // restart old audio, even if the sender does not transmit an end marker.
  const seen = new Map();
  const scheduled = { self: 0, nearby: 0 };
  const support = secure && typeof Decoder === 'function' && typeof Chunk === 'function';
  let dropped = 0;

  const stopSources = stream => {
    for (const source of stream.sources) {
      source.onended = null;
      try { source.stop(); } catch { /* already ended */ }
      source.disconnect();
    }
    stream.sources.clear();
  };
  const closeStream = (key, stream, stop) => {
    if (streams.get(key) !== stream) return;
    streams.delete(key);
    if (stream.decoder.state !== 'closed') stream.decoder.close();
    if (stop) stopSources(stream);
    stream.resolveDrained?.();
  };
  const prune = () => {
    for (const [key, stream] of streams)
      if (now() - stream.lastAt >= idleMs) closeStream(key, stream, true);
  };
  const reset = () => {
    for (const [key, stream] of streams) closeStream(key, stream, true);
    seen.clear();
  };
  const output = (key, stream, audio) => {
    try {
      const ctx = context();
      if (streams.get(key) !== stream || ctx?.state !== 'running') return;
      if (audio.numberOfChannels !== 1 || !audio.numberOfFrames || audio.sampleRate !== codec.sampleRate
        || audio.numberOfFrames > codec.sampleRate * 0.12) { dropped++; return; }
      const buffer = ctx.createBuffer(1, audio.numberOfFrames, audio.sampleRate);
      audio.copyTo(buffer.getChannelData(0), { planeIndex: 0, format: 'f32-planar' });
      const currentTime = ctx.currentTime;
      if (stream.nextAt - currentTime + buffer.duration > maxPlayout) {
        // Prefer live speech to handing over a delayed backlog after a stall.
        stopSources(stream);
        stream.nextAt = 0;
      }
      if (stream.nextAt <= currentTime) stream.nextAt = currentTime + playoutLead;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(destination());
      source.onended = () => {
        stream.sources.delete(source);
        source.disconnect();
        if (stream.flushed && !stream.sources.size) closeStream(key, stream, false);
      };
      stream.sources.add(source);
      try { source.start(stream.nextAt); } catch {
        stream.sources.delete(source);
        source.disconnect();
        dropped++;
        return;
      }
      stream.nextAt += buffer.duration;
      scheduled[stream.self ? 'self' : 'nearby']++;
    } catch { dropped++; }
    finally { audio.close(); }
  };
  const remember = (key, sequence, ended) => {
    seen.delete(key);
    seen.set(key, { sequence, ended });
    if (seen.size > maxRememberedStreams) {
      const oldest = [...seen.keys()].find(entry => !streams.has(entry));
      if (oldest !== undefined) seen.delete(oldest);
    }
  };
  const finish = (key, stream) => {
    if (stream.ended) return;
    stream.ended = true;
    // The decoder may still produce frames. Acknowledge only once its
    // scheduled audio has ended or the audio graph has been stopped.
    void stream.decoder.flush().then(() => {
      stream.flushed = true;
      if (!stream.sources.size) closeStream(key, stream, false);
    }, () => closeStream(key, stream, true));
  };
  const drainSelf = async (id) => {
    if (!Number.isSafeInteger(id) || id < 1) throw Error('Invalid SVC stream');
    const key = `self:${id}`;
    const stream = streams.get(key);
    remember(key, seen.get(key)?.sequence ?? -1, true);
    if (!stream) return;
    stream.drained ??= new Promise(resolve => { stream.resolveDrained = resolve; });
    finish(key, stream);
    await stream.drained;
  };
  const packet = raw => {
    if (!support || context()?.state !== 'running' || typeof raw?.self !== 'boolean'
      || !Number.isSafeInteger(raw.stream) || raw.stream < 0
      || !Number.isSafeInteger(raw.sequence) || raw.sequence < 0) return;
    const data = raw.opus instanceof ArrayBuffer || ArrayBuffer.isView(raw.opus) ? raw.opus : null;
    if ((!data?.byteLength && raw.ended !== true) || (data && data.byteLength > 4096)) { dropped++; return; }
    const key = `${raw.self ? 'self' : 'nearby'}:${raw.stream}`;
    let stream = streams.get(key);
    const last = seen.get(key);
    const previous = last?.sequence ?? -1;
    if (last?.ended || raw.sequence < previous || (raw.sequence === previous && raw.ended !== true)) return;
    if (!stream && data?.byteLength && raw.sequence > previous) {
      prune();
      if (streams.size >= maxStreams) { dropped++; return; }
      stream = { self: raw.self, lastAt: now(), nextAt: 0, clock: 0, sources: new Set(),
        ended: false, flushed: false, decoder: null };
      try {
        stream.decoder = new Decoder({ output: audio => output(key, stream, audio), error: () => {
          dropped++; closeStream(key, stream, true);
        } });
        stream.decoder.configure(codec);
      } catch (error) {
        if (stream.decoder && stream.decoder.state !== 'closed') stream.decoder.close();
        dropped++;
        if (error?.name === 'NotSupportedError') onUnsupported();
        return;
      }
      streams.set(key, stream);
    }
    if (raw.sequence > previous || raw.ended === true) remember(key, raw.sequence, raw.ended === true);
    if (!stream) return;
    stream.lastAt = now();
    if (data?.byteLength && raw.sequence > previous) {
      if (stream.decoder.decodeQueueSize >= maxDecodeQueue) {
        // Discard the decoder backlog instead of waiting for stale packets.
        closeStream(key, stream, true); dropped++; return;
      }
      try {
        stream.decoder.decode(new Chunk({ type: 'key', timestamp: stream.clock, data }));
        stream.clock += 20_000;
      } catch { dropped++; closeStream(key, stream, true); return; }
    }
    if (raw.ended === true) finish(key, stream);
  };
  const supported = async () => {
    if (!support) return false;
    if (typeof Decoder.isConfigSupported !== 'function') return true;
    try { return (await Decoder.isConfigSupported(codec)).supported === true; }
    catch { return false; }
  };
  return { packet, drainSelf, reset, prune, supported,
    stats: () => ({ streams: streams.size, scheduled: { ...scheduled }, dropped }) };
}
