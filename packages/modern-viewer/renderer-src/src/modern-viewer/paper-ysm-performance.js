/** Voice, Drama-3 vocal cue, and expression overlay linkage for YSM actors. */

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const DEG_TO_RAD = Math.PI / 180;
const STALE_PERFORMANCE_MS = 12_000;

/** Translate the relay's wall-clock sample into the viewer's RAF clock. */
export function normalizeYsmPerformanceSample(sample, nowMs, wallNowMs) {
  if (sample?.available !== true) return null;
  const age = sample.sampledAt === undefined ? 0 : wallNowMs - sample.sampledAt;
  if (sample.sampledAt !== undefined && !Number.isFinite(sample.sampledAt)) return null;
  if (!Number.isFinite(age) || age < -1000 || age > STALE_PERFORMANCE_MS) return null;
  const audioAge = wallNowMs - sample.audioSampledAt;
  const audioAt = Number.isFinite(sample.audioSampledAt) && Number.isFinite(audioAge) && audioAge >= 0
    ? nowMs - audioAge : null;
  const text = sample.speaking === true && typeof sample.text === 'string' ? sample.text.slice(0, 500) : '';
  return { ...sample, text, cues: parseYsmVocalCues(text), updatedAt: nowMs - Math.max(0, age), audioAt };
}

const CUE_RULES = [
  { kind: 'laugh', mood: 'happy', pattern: /^(?:laughs?|chuckles?|giggles?|笑|轻笑|大笑|偷笑|嘻嘻)$/i },
  { kind: 'sigh', mood: 'sad', pattern: /^(?:sighs?|exhales?|叹气|叹了口气)$/i },
  { kind: 'whisper', mood: 'shy', pattern: /^(?:whispers?|whispering|softly|gentle|小声|轻声|悄悄)$/i },
  { kind: 'excited', mood: 'excited', pattern: /^(?:excited|cheerful|cheering|happy|upbeat|joyful|兴奋|开心|雀跃|激动)$/i },
  { kind: 'surprised', mood: 'surprised', pattern: /^(?:surprised|shocked|gasps?|amazed|惊讶|惊喜|震惊|惊呼)$/i },
  { kind: 'teasing', mood: 'teasing', pattern: /^(?:teasing|playful|smug|mischievous|调皮|打趣|得意|坏笑)$/i },
  { kind: 'relieved', mood: 'relaxed', pattern: /^(?:relieved|calm|relaxed|松口气|安心|舒了口气)$/i },
  { kind: 'panicked', mood: 'panicked', pattern: /^(?:panicked(?:\s*,\s*speaking fast)?|nervous|anxious|scared|speaking fast|急促|慌张|紧张|着急)$/i },
];

const POSE_TO_MOOD = {
  laugh_bounce: 'happy',
  perk_up: 'excited',
  recoil_startle: 'surprised',
  sigh_slump: 'sad',
  shy_tuck: 'shy',
  pout_puff: 'angry',
  relieved_settle: 'relaxed',
  nod_emphasis: 'happy',
  lean_in: 'teasing',
};

/** Parse Drama-3 square-bracket vocal cues from speech text, preserving cue position ratios. */
export function parseYsmVocalCues(text) {
  if (typeof text !== 'string' || !text.includes('[')) return [];
  const rawMatches = [];
  const tagRe = /\[([^\[\]\r\n]{1,48})\]/g;
  let match;
  let strippedLen = 0;
  let lastIndex = 0;
  while ((match = tagRe.exec(text)) !== null) {
    const inner = match[1].trim();
    const gap = text.slice(lastIndex, match.index);
    if (strippedLen > 0 || gap.trim()) strippedLen += gap.length;
    lastIndex = tagRe.lastIndex;
    if (!inner || inner.startsWith('console|')) continue;
    for (const rule of CUE_RULES) {
      if (rule.pattern.test(inner)) {
        rawMatches.push({ kind: rule.kind, mood: rule.mood, raw: inner, charPos: strippedLen });
        break;
      }
    }
  }
  strippedLen += text.slice(lastIndex).length;
  const total = Math.max(1, strippedLen);
  return rawMatches.map((item) => ({
    kind: item.kind,
    mood: item.mood,
    raw: item.raw,
    offsetRatio: clamp(item.charPos / total, 0, 1),
  }));
}

function moodFromWeights(weights) {
  if (!weights || typeof weights !== 'object') return { mood: null, weight: 0 };
  const map = {
    happy: 'happy',
    joy: 'excited',
    smile: 'happy',
    'smile-aa': 'happy',
    'wide-aa': 'excited',
    'cat-smile': 'teasing',
    smug: 'teasing',
    tease: 'teasing',
    blep: 'teasing',
    surprised: 'surprised',
    sad: 'sad',
    shy: 'shy',
    pout: 'angry',
    angry: 'angry',
    relaxed: 'relaxed',
    neutral: 'neutral',
  };
  let bestMood = null;
  let bestVal = 0.12;
  for (const [key, value] of Object.entries(weights)) {
    if (!Object.hasOwn(map, key) || !Number.isFinite(value) || value < bestVal) continue;
    bestMood = map[key];
    bestVal = value;
  }
  return { mood: bestMood, weight: bestMood ? clamp(bestVal, 0, 1) : 0 };
}

function activeTimelineEntry(timeline, ratio) {
  if (!Array.isArray(timeline) || !timeline.length) return null;
  let picked = null;
  let lastAt = -Infinity;
  for (const step of timeline) {
    if (!step || typeof step.pose !== 'string') continue;
    const at = Number(step.atRatio ?? 0);
    if (!Number.isFinite(at) || at < 0 || at > 1) continue;
    if (at >= lastAt && at <= ratio + 0.08) {
      picked = step;
      lastAt = at;
    }
  }
  return picked;
}

function suggestExtraAnimation({ singing, bodyClip, mood, cue }) {
  if (singing) return 'extra7';
  const clip = typeof bodyClip === 'string' ? bodyClip.toLowerCase() : '';
  if (clip) {
    if (clip.includes('clap') || clip.includes('online-cheer')) return 'extra2';
    if (clip.includes('heart')) return 'extra5';
    if (clip.includes('wave') || clip.includes('greeting') || clip === 'cheer') return 'extra1';
  }
  if (cue?.kind === 'laugh') return 'extra2';
  if (mood === 'shy' || mood === 'teasing') return 'extra5';
  return null;
}

/** Resolve unified facial, ear/tail, blink, mouth, and extra-clip state from avatar-stage performance. */
export function resolveYsmPerformanceState(perf, nowMs = performance.now()) {
  const sec = nowMs / 1000;
  const fresh = Number.isFinite(perf?.updatedAt) && nowMs - perf.updatedAt >= -16
    && nowMs - perf.updatedAt <= STALE_PERFORMANCE_MS;
  const speaking = fresh && perf.speaking === true;
  const singing = fresh && perf.singing === true;
  const text = speaking && typeof perf.text === 'string' ? perf.text.slice(0, 500) : '';
  const cues = speaking ? perf.cues ?? parseYsmVocalCues(text) : [];

  const durationMs = fresh && Number.isFinite(perf.durationMs) && perf.durationMs > 0 ? perf.durationMs : 3500;
  const ratio = (speaking || singing) && Number.isFinite(perf.audioTimeMs)
    ? clamp((perf.audioTimeMs + (Number.isFinite(perf.audioAt) ? Math.max(0, nowMs - perf.audioAt) : 0)) / durationMs, 0, 1)
    : 0;

  let activeCue = null;
  for (const c of cues) {
    if (c.offsetRatio <= ratio + 0.05) activeCue = c;
  }

  const fromWeights = fresh ? moodFromWeights(perf.expressionWeights) : { mood: null, weight: 0 };
  const timelineStep = fresh ? activeTimelineEntry(perf.poseTimeline, ratio) : null;
  const pose = timelineStep?.pose ?? (fresh ? perf.pose : null);
  const timelineMood = Object.hasOwn(POSE_TO_MOOD, pose) ? POSE_TO_MOOD[pose] : null;
  const timelineIntensity = Number(timelineStep?.intensity ?? 0.75);

  let mood = activeCue?.mood ?? fromWeights.mood ?? timelineMood ?? 'neutral';
  if (fromWeights.mood && fromWeights.mood !== 'neutral' && fromWeights.weight >= 0.45 && !activeCue) {
    mood = fromWeights.mood;
  }
  const intensity = clamp(
    Math.max(
      fromWeights.weight || 0,
      activeCue ? 0.85 : 0,
      timelineMood && Number.isFinite(timelineIntensity) ? timelineIntensity : 0,
      speaking || singing ? 0.65 : 0.3,
    ),
    0,
    1,
  );

  // Natural periodic blink (~3.8s period, ~140ms closed), suppressed while wide-eyed.
  const blinkPhase = (sec % 3.8);
  const naturalBlink = fresh && mood !== 'surprised' && mood !== 'panicked' && blinkPhase < 0.14;
  const happySquint = activeCue?.kind === 'laugh' && speaking
    && (ratio - activeCue.offsetRatio) * durationMs <= 650;
  const closeEyes = naturalBlink || happySquint;

  let mouthOpen = 0;
  if (speaking || singing) {
    const tempo = mood === 'panicked' ? 14 : singing ? 8.5 : mood === 'excited' ? 11.5 : 9.5;
    const wave = 0.55 + 0.3 * Math.sin(sec * tempo) + 0.15 * Math.sin(sec * tempo * 1.7 + 0.9);
    mouthOpen = clamp(wave * (0.65 + 0.35 * intensity), 0.12, 1);
  }

  const extraAnimation = speaking || singing
    ? suggestExtraAnimation({ singing, bodyClip: perf.bodyClip, mood, cue: activeCue })
    : null;

  return {
    fresh,
    active: Boolean(speaking || singing || (mood !== 'neutral' && fresh)),
    speaking,
    singing,
    mood,
    intensity,
    closeEyes,
    mouthOpen,
    extraAnimation,
    cues,
    activeCue,
  };
}

/** Pick a safe YSM extra clip only when locomotion/combat/water state allows full/upper-body performance. */
export function selectYsmExtraAnimation(perfState, extraDefinition, motion = {}) {
  const animations = extraDefinition?.animations;
  if (!perfState?.extraAnimation || !animations) return null;
  if (
    motion.inhibited ||
    motion.sleeping ||
    motion.restricted ||
    motion.moving ||
    motion.onGround !== true ||
    motion.inWater === true ||
    motion.hurt ||
    motion.swinging ||
    motion.usingItem
  ) {
    return null;
  }
  const desired = perfState.extraAnimation;
  if (Object.hasOwn(animations, desired)) return desired;
  if (desired === 'extra7' && Object.hasOwn(animations, 'extra6')) return 'extra6';
  return null;
}

function addRot(bone, rx, ry, rz) {
  if (!bone?.rotation) return;
  bone.rotation.x += clamp(rx, -0.45, 0.45);
  bone.rotation.y += clamp(ry, -0.45, 0.45);
  bone.rotation.z += clamp(rz, -0.45, 0.45);
}

/** Layer subtle, bounded facial, mouth, ear, and tail motion over an evaluated YSM rig. */
export function applyYsmPerformanceOverlay(model, perfState, nowMs = performance.now(), { head: applyHead = true } = {}) {
  if (!model?.bones || !perfState) return;
  const sec = nowMs / 1000;
  const { mood, intensity, speaking, singing, mouthOpen } = perfState;

  // 1. Mouth speech oscillation.
  const mouth = model.bones.get('Mouth') ?? model.bones.get('mouth');
  if (mouth && mouthOpen > 0.01) {
    if (mouth.scale) mouth.scale.y = clamp((mouth.scale.y || 1) * (1 + mouthOpen * 0.45), 0.5, 2.2);
    if (mouth.position) mouth.position.y += mouthOpen * 0.025;
  }

  // 2. Eyebrows & Eyelids (if face bones exist on this model).
  const leftBrow = model.bones.get('LeftEyebrow');
  const rightBrow = model.bones.get('RightEyebrow');
  const leftLid = model.bones.get('LeftEyelid');
  const rightLid = model.bones.get('RightEyelid');

  if (mood === 'surprised' || mood === 'panicked') {
    const lift = (mood === 'surprised' ? 0.04 : 0.025) * intensity;
    if (leftBrow?.position) leftBrow.position.y -= lift;
    if (rightBrow?.position) rightBrow.position.y -= lift;
    addRot(leftBrow, 0, 0, -4 * intensity * DEG_TO_RAD);
    addRot(rightBrow, 0, 0, 4 * intensity * DEG_TO_RAD);
    if (leftLid?.position) leftLid.position.y -= 0.025 * intensity;
    if (rightLid?.position) rightLid.position.y -= 0.025 * intensity;
  } else if (mood === 'sad' || mood === 'shy') {
    addRot(leftBrow, 0, 0, 7 * intensity * DEG_TO_RAD);
    addRot(rightBrow, 0, 0, -7 * intensity * DEG_TO_RAD);
    if (leftLid?.position) leftLid.position.y += 0.02 * intensity;
    if (rightLid?.position) rightLid.position.y += 0.02 * intensity;
  } else if (mood === 'angry') {
    addRot(leftBrow, 0, 0, -9 * intensity * DEG_TO_RAD);
    addRot(rightBrow, 0, 0, 9 * intensity * DEG_TO_RAD);
  } else if (mood === 'happy' || mood === 'excited' || mood === 'teasing') {
    const smileSquint = (mood === 'excited' ? 0.03 : 0.02) * intensity;
    if (leftLid?.position) leftLid.position.y += smileSquint;
    if (rightLid?.position) rightLid.position.y += smileSquint;
    addRot(leftBrow, 0, 0, -3 * intensity * DEG_TO_RAD);
    addRot(rightBrow, 0, 0, 3 * intensity * DEG_TO_RAD);
  }

  // 3. Kemonomimi ears (perk when lively/speaking, flatten back when sad/shy/panicked).
  const leftEar = model.bones.get('Left_ear') ?? model.bones.get('Ear');
  const rightEar = model.bones.get('Right_ear');
  const earTwitch = speaking || singing ? Math.sin(sec * 5.2) * 3 * DEG_TO_RAD : 0;
  if (mood === 'sad' || mood === 'shy' || mood === 'panicked') {
    const droopX = -14 * intensity * DEG_TO_RAD;
    const droopZ = 10 * intensity * DEG_TO_RAD;
    addRot(leftEar, droopX, 0, -droopZ);
    addRot(rightEar, droopX, 0, droopZ);
  } else if (mood === 'happy' || mood === 'excited' || mood === 'surprised' || speaking || singing) {
    const perkX = 6 * intensity * DEG_TO_RAD;
    addRot(leftEar, perkX + earTwitch, 0, 2 * intensity * DEG_TO_RAD);
    addRot(rightEar, perkX - earTwitch, 0, -2 * intensity * DEG_TO_RAD);
  }

  // 4. Multi-segment tail wagging scaled by mood energy.
  const tailSpeed = mood === 'excited' || singing ? 5.6 : mood === 'happy' || mood === 'teasing' ? 4.2 : mood === 'sad' ? 1.6 : 2.6;
  const tailAmpDeg = mood === 'sad' ? 3 : mood === 'excited' || singing ? 10 : mood === 'happy' ? 8 : speaking ? 5 : 2.5;
  const tailDroopDeg = mood === 'sad' || mood === 'shy' ? -10 * intensity : mood === 'excited' || mood === 'happy' ? 5 * intensity : 0;
  const tailNames = ['Tail', 'Tail2', 'Tail3', 'Tail4', 'Tail5', 'Tail6', 'Tail7'];
  for (let i = 0; i < tailNames.length; i++) {
    const bone = model.bones.get(tailNames[i]);
    if (!bone) continue;
    const phase = sec * tailSpeed - i * 0.45;
    const yaw = Math.sin(phase) * (tailAmpDeg / (1 + i * 0.15)) * DEG_TO_RAD;
    const pitch = (i === 0 ? tailDroopDeg : tailDroopDeg * 0.35) * DEG_TO_RAD;
    addRot(bone, pitch, yaw, yaw * 0.35);
  }

  // 5. Subtle Head accent when speaking or reacting emotionally.
  const head = applyHead ? model.bones.get('Head') : null;
  if (head) {
    if (mood === 'teasing' || mood === 'shy') {
      const sign = mood === 'shy' ? -1 : 1;
      addRot(head, 0, 0, sign * 7 * intensity * DEG_TO_RAD);
    } else if (mood === 'surprised') {
      addRot(head, -6 * intensity * DEG_TO_RAD, 0, 0);
    } else if (mood === 'sad') {
      addRot(head, 7 * intensity * DEG_TO_RAD, 0, 0);
    } else if (speaking || singing) {
      const nod = Math.sin(sec * 3.8) * 3.2 * DEG_TO_RAD;
      const sway = Math.sin(sec * 1.9 + 0.5) * 2.5 * DEG_TO_RAD;
      addRot(head, nod, 0, sway);
    }
  }
}
