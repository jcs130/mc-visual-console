import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  parseYsmVocalCues,
  normalizeYsmPerformanceSample,
  resolveYsmPerformanceState,
  selectYsmExtraAnimation,
  applyYsmPerformanceOverlay,
} from '../src/modern-viewer/paper-ysm-performance.js';
import { PaperYsmAnimation } from '../src/modern-viewer/paper-ysm-animation.js';
import { PaperYsmPlayers } from '../src/modern-viewer/paper-ysm.js';

function createMockModel(boneNames) {
  const bones = new Map();
  const initial = new Map();
  for (const name of boneNames) {
    const node = new THREE.Group();
    node.name = name;
    bones.set(name, node);
    initial.set(name, {
      position: node.position.clone(),
      rotation: node.rotation.clone(),
      scale: node.scale.clone(),
    });
  }
  return {
    bones,
    initial,
    reset() {
      for (const [name, bone] of bones) {
        const init = initial.get(name);
        bone.position.copy(init.position);
        bone.rotation.copy(init.rotation);
        bone.scale.copy(init.scale);
      }
    },
  };
}

const BASIC_MAIN = {
  format_version: '1.8.0',
  animations: {
    idle: {
      animation_length: 1,
      loop: true,
      bones: {
        Head: { rotation: [0, 0, 0] },
      },
    },
  },
};

const BASIC_EXTRA = {
  format_version: '1.8.0',
  animations: {
    extra1: { animation_length: 1.5, loop: 'hold_on_last_frame', bones: { Head: { rotation: [0, 5, 0] } } },
    extra2: { animation_length: 1.5, loop: 'hold_on_last_frame', bones: { Head: { rotation: [5, 0, 0] } } },
    extra5: { animation_length: 0.5, loop: true, bones: { Head: { rotation: [0, 0, 8] } } },
    extra6: { animation_length: 0.6, loop: true, bones: { Head: { rotation: [0, 0, 5] } } },
    extra7: { animation_length: 1.2, loop: true, bones: { Head: { rotation: [0, 0, -5] } } },
  },
};

test('parseYsmVocalCues parses English and Chinese Drama-3 cues and skips console tags', () => {
  const cues = parseYsmVocalCues('[console|PIN:123] [whisper] 告诉你，[laughs] 其实我也觉得超有趣！[惊喜]');
  assert.deepEqual(cues.map((c) => c.kind), ['whisper', 'laugh', 'surprised']);
  assert.equal(cues[0].offsetRatio, 0);
  assert.ok(cues[1].offsetRatio > 0.1 && cues[1].offsetRatio < 0.4);
  assert.equal(cues[2].offsetRatio, 1);
});

test('resolveYsmPerformanceState resolves blinking, mouth cadence, mood, and staleness', () => {
  const now = 38_050; // 38.05 % 3.8 = 0.05 < 0.14 -> blink frame
  const active = resolveYsmPerformanceState(
    {
      speaking: true,
      text: '[laughs] 哈哈哈太好了！',
      audioTimeMs: 400,
      durationMs: 2000,
      expressionWeights: { happy: 0.85 },
      updatedAt: now - 200,
    },
    now,
  );
  assert.equal(active.speaking, true);
  assert.equal(active.mood, 'happy');
  assert.equal(active.closeEyes, true);
  assert.ok(active.mouthOpen > 0.1);
  assert.equal(active.extraAnimation, 'extra2');

  const surprised = resolveYsmPerformanceState(
    {
      speaking: false,
      expressionWeights: { surprised: 0.9 },
      updatedAt: now - 100,
    },
    now,
  );
  assert.equal(surprised.mood, 'surprised');
  assert.equal(surprised.closeEyes, false);
  assert.equal(surprised.mouthOpen, 0);

  const stale = resolveYsmPerformanceState(
    {
      speaking: true,
      text: '[excited] 冲呀！',
      updatedAt: now - 20_000,
    },
    now,
  );
  assert.equal(stale.speaking, false);
  assert.equal(stale.mood, 'neutral');
  assert.equal(stale.mouthOpen, 0);
  assert.equal(stale.extraAnimation, null);
});

test('a Stage sample uses the RAF clock and repeated delivery does not renew it', () => {
  const wallNow = 1_796_381_234_000;
  const body = { available: true, speaking: true, text: '我现在试一下，然后[开心]成功啦！',
    sampledAt: wallNow - 150, audioSampledAt: wallNow - 200, audioTimeMs: 40, durationMs: 2000 };
  const sample = normalizeYsmPerformanceSample(body, 500, wallNow);
  assert.equal(sample.updatedAt, 350);
  assert.equal(sample.audioAt, 300);
  const firstFrame = resolveYsmPerformanceState(sample, 520);
  assert.equal(firstFrame.speaking, true);
  assert.equal(firstFrame.mood, 'neutral');
  assert.equal(resolveYsmPerformanceState(sample, 1800).mood, 'excited');
  const replay = normalizeYsmPerformanceSample(body, 1000, wallNow + 500);
  assert.equal(replay.updatedAt, 350);
  assert.equal(resolveYsmPerformanceState(replay, 13_000).speaking, false);
  assert.equal(normalizeYsmPerformanceSample(body, 13_000, wallNow + 12_500), null);
  assert.equal(normalizeYsmPerformanceSample({ ...body, sampledAt: 'old' }, 500, wallNow), null);
  assert.equal(resolveYsmPerformanceState({ speaking: true }, 500).speaking, false);
});

test('selectYsmExtraAnimation maps clips and singing and gates unsafe body states', () => {
  const greet = selectYsmExtraAnimation({ extraAnimation: 'extra1' }, BASIC_EXTRA, { moving: false, onGround: true });
  assert.equal(greet, 'extra1');

  const clap = selectYsmExtraAnimation({ extraAnimation: 'extra2' }, BASIC_EXTRA, { moving: false, onGround: true });
  assert.equal(clap, 'extra2');

  const singFallback = selectYsmExtraAnimation(
    { extraAnimation: 'extra7' },
    { animations: { extra6: BASIC_EXTRA.animations.extra6 } },
    { moving: false, onGround: true },
  );
  assert.equal(singFallback, 'extra6');

  assert.equal(selectYsmExtraAnimation({ extraAnimation: 'extra1' }, BASIC_EXTRA, { moving: true }), null);
  assert.equal(selectYsmExtraAnimation({ extraAnimation: 'extra1' }, BASIC_EXTRA), null);
  assert.equal(selectYsmExtraAnimation({ extraAnimation: 'extra1' }, BASIC_EXTRA, { onGround: false }), null);
  for (const flag of ['moving', 'inWater', 'hurt', 'swinging', 'usingItem', 'restricted']) {
    assert.equal(selectYsmExtraAnimation({ extraAnimation: 'extra1' }, BASIC_EXTRA, { onGround: true, [flag]: true }), null, flag);
  }
});

test('PaperYsmAnimation integrates voice performance safely with full and minimal rigs', () => {
  const fullBones = [
    'Head', 'Mouth', 'LeftEyebrow', 'RightEyebrow', 'LeftEyelid', 'RightEyelid',
    'Left_ear', 'Right_ear', 'Tail', 'Tail2', 'Tail3',
  ];
  const model = createMockModel(fullBones);
  const controller = new PaperYsmAnimation(model, BASIC_MAIN, { extra: BASIC_EXTRA });

  // Omitting state.performance preserves exact legacy defaults.
  const baseline = controller.apply({ motion: { horizontalSpeed: 0, onGround: true } }, 1000);
  assert.equal(Object.hasOwn(baseline, 'performance'), false);
  assert.equal(model.bones.get('Mouth').scale.y, 1);

  const animated = controller.apply(
    {
      motion: { horizontalSpeed: 0, onGround: true },
      performance: {
        speaking: true,
        text: '[excited] 挖到钻石啦！',
        bodyClip: 'clip-online-cheer',
        expressionWeights: { joy: 0.9 },
        updatedAt: 2000,
      },
    },
    2200,
  );
  assert.equal(animated.performance?.mood, 'excited');
  assert.equal(animated.performance?.extra, 'extra2');
  assert.ok(animated.clips.includes('extra2'));
  assert.ok(model.bones.get('Mouth').scale.y > 1);
  assert.ok(model.bones.get('Left_ear').rotation.x !== 0);
  assert.ok(Math.abs(model.bones.get('Tail').rotation.y) <= 0.45);

  // Explicit state.animation still takes precedence over linked extra clip.
  const explicit = controller.apply(
    {
      animation: 'extra5',
      motion: { horizontalSpeed: 0, onGround: true },
      performance: {
        speaking: true,
        bodyClip: 'clip-online-cheer',
        updatedAt: 2500,
      },
    },
    2600,
  );
  assert.equal(explicit.performance?.extra, 'extra5');
  assert.ok(explicit.clips.includes('extra5'));
  const swimming = controller.apply({
    motion: { pose: 'swimming', onGround: true },
    performance: { speaking: true, bodyClip: 'clip-online-cheer', updatedAt: 2500 },
  }, 2700);
  assert.equal(swimming.performance?.extra, null);
  assert.ok(model.bones.get('Mouth').scale.y > 1);
  const asleep = controller.apply({
    motion: { pose: 'sleeping', onGround: true },
    performance: { speaking: true, bodyClip: 'clip-online-cheer', updatedAt: 2500 },
  }, 2800);
  assert.equal(Object.hasOwn(asleep, 'performance'), false);
  assert.equal(model.bones.get('Mouth').scale.y, 1);

  // Minimal rig without face/ear/tail bones must not throw.
  const minimalModel = createMockModel(['Head']);
  const minimalCtrl = new PaperYsmAnimation(minimalModel, BASIC_MAIN, { extra: BASIC_EXTRA });
  const minRes = minimalCtrl.apply(
    {
      motion: { horizontalSpeed: 0, onGround: true },
      performance: { speaking: true, text: '[sighs] 好累呀', updatedAt: 3000 },
    },
    3100,
  );
  assert.equal(minRes.errors.length, 0);
  assert.equal(minRes.performance?.mood, 'sad');

  applyYsmPerformanceOverlay(null, { mood: 'happy' }, 3100);
});

test('tracked owner alone receives performance and a reused entity ID cannot inherit it', () => {
  const owner = '00000000-0000-3000-8000-000000000001';
  const guest = '00000000-0000-3000-8000-000000000002';
  const entities = new Map([[1, { id: 1, uuid: owner }], [2, { id: 2, uuid: guest }]]);
  const renderers = new Map([[1, new THREE.Group()], [2, new THREE.Group()]]);
  const sample = { speaking: true, updatedAt: 1000 };
  const frames = new Map();
  const players = new PaperYsmPlayers({
    entity: id => entities.get(id),
    rendered: id => renderers.get(id),
    ownerUuid: () => owner,
    performance: () => sample,
  });
  for (const [entityId, { uuid }] of entities) {
    const rendered = renderers.get(entityId);
    const actor = { root: new THREE.Group(), animate: state => frames.set(uuid, state), dispose() {} };
    rendered.add(actor.root);
    players.states.set(uuid, { playerUuid: uuid, entityId, available: true, performance: sample });
    players.actors.set(uuid, { actor, rendered, hidden: new Map() });
  }
  players.tick(1100);
  assert.equal(frames.get(owner).performance, sample);
  assert.equal(frames.get(guest).performance, null);
  frames.clear();
  entities.get(1).uuid = guest;
  players.tick(1200);
  assert.equal(frames.has(owner), false);
  assert.equal(frames.get(guest).performance, null);
});

test('a hidden capture keeps sampling and never rebinds an in-flight or cached cue to another owner', async () => {
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const source = await readFile(new URL('../tools/minecraft-viewer-content.js',import.meta.url),'utf8');
  let owner='A', next, release, count=0;
  const ctx={
    resolveOwnAvatarEntity:()=>({isSelf:true,uuid:owner}),
    normalizeYsmPerformanceSample,performance,Date,AbortController,AbortSignal,
    document:{hidden:true},cortiContentDisposed:false,
    setTimeout:(cb)=>{next=cb;},
    fetch:async()=>{count++;return {ok:true,json:async()=>({available:true,speaking:true})};},
  };
  runInNewContext(source.slice(source.indexOf('function ownPerformanceUuid'),source.indexOf('const cortiYsmPlayers='))+
    source.slice(source.indexOf('if ((typeof isObsOverlay'),source.indexOf('window.cortiViewerContent=')),ctx);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(count,1);
  assert.equal(ctx.currentCortiPerformance().speaking,true);
  owner='B';
  assert.equal(ctx.currentCortiPerformance(),null);
  ctx.fetch=()=>new Promise(resolve=>{release=resolve;});
  const pending=next();
  owner='A';
  release({ok:true,json:async()=>({available:true,speaking:true})});
  await pending;
  assert.equal(ctx.currentCortiPerformance(),null);
});

test('background capture advances the actor using the sample clock even when RAF is late', async () => {
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const source = await readFile(new URL('../tools/minecraft-viewer-content.js',import.meta.url),'utf8');
  const frame = source.slice(source.indexOf('function cortiAnimateNativeContent(now)'),source.indexOf('  // Keep nested diagnostics'));
  for (const hidden of [true,false]) {
    const times=[], noop=()=>{};
    runInNewContext(frame+'}\ncortiAnimateNativeContent(100)',{
      cortiContentDisposed:false,document:{hidden},performance:{now:()=>210},
      cortiYsmRenderGuard:{world:undefined},cortiYsmPlayers:{tick:t=>times.push(t)},cortiMaids:{tick:noop},
      cortiNativeParticles:{tick:noop},cortiMapPhotos:{tick:noop},cortiTextDisplays:{tick:noop},
      cortiUpdateHeldMap:noop,appearanceUiAt:100,
    });
    assert.deepEqual(times,[210]);
    assert.equal(resolveYsmPerformanceState({updatedAt:205,speaking:true},times[0]).speaking,true);
  }
});
