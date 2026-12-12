import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

const source = readFileSync(new URL('../tools/minecraft-viewer-entity-motion.js', import.meta.url), 'utf8');
const { cortiRangedVisual, cortiPoseRangedVisual, cortiMeleeVisual } = Function(
  'globalThis', 'cortiBowTexture', 'cortiProjectileModel',
  source.slice(source.indexOf('function cortiPoseMobPart'), source.indexOf('function cortiBowTexture')) +
  source.slice(source.indexOf('let cortiItemScaleScratch'), source.indexOf('function cortiMobProjectileLaunch')) +
  'return { cortiRangedVisual, cortiPoseRangedVisual, cortiMeleeVisual };'
)({ THREE }, () => ({ image: {} }), () => new THREE.Group());

function rig(scale) {
  const model = new THREE.Group();
  model.scale.setScalar(scale);
  const motion = { parts: new Map() };
  for (const side of ['right', 'left']) {
    const object = new THREE.Bone();
    object.position.set((side === 'right' ? -.31 : .31) / scale, 1.5 / scale, 0);
    model.add(object);
    motion.parts.set(side + 'arm', [{ object, baseX: 0, baseY: 0, baseZ: 0 }]);
  }
  return { model, motion };
}

const axis = (obj, x, y, z) => new THREE.Vector3(x, y, z).transformDirection(obj.matrixWorld);

for (const weapon of ['bow', 'crossbow']) for (const side of ['left', 'right']) {
  test(weapon + ' on ' + side + ' arm keeps one forward diagonal through model turns and wrist pitch', () => {
    for (const scale of [1, 1 / 16]) {
      const { model, motion } = rig(scale);
      const visual = cortiRangedVisual(model, motion, weapon, side);
      assert.equal(visual.group.parent, motion.parts.get(side + 'arm')[0].object);
      assert.equal(visual.material.side, THREE.DoubleSide);
      for (const yaw of [0, 1.25, Math.PI]) for (const charge of [0, .45, 1]) {
        model.rotation.y = yaw;
        cortiPoseRangedVisual(visual, motion, charge);
        model.updateMatrixWorld(true);
        const forward = axis(visual.item, -1, 1, 0);
        assert.ok(forward.dot(axis(model, 0, 0, -1)) > (charge === 1 ? .99 : .85));
        assert.ok(forward.dot(axis(visual.arrow, 0, 1, 0)) > .999);
        assert.ok(Math.abs(axis(visual.item, 1, 1, 0).y) > .8 === (weapon === 'bow'));
        assert.equal(cortiRangedVisual(model, motion, weapon, side), visual);
      }
      cortiRangedVisual(model, motion, weapon, side === 'right' ? 'left' : 'right');
      assert.equal(visual.group.parent, null);
    }
  });
}

test('fallback handheld props switch arms and point out from the wrist', () => {
  const { model, motion } = rig(1 / 16);
  for (const side of ['left', 'right']) {
    cortiMeleeVisual(model, motion, 'iron_axe', 1, side);
    model.updateMatrixWorld(true);
    assert.equal(motion.held.group.parent, motion.parts.get(side + 'arm')[0].object);
    assert.ok(axis(motion.held.item, 1, 1, 0).z < -.9);
  }
});
