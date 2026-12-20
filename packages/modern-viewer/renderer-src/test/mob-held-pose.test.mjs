import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';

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

test('actual pillager and piglin OBJ wrists hold the stock, aim along the nose and support the front', () => {
  const build = Function('globalThis', source.slice(source.indexOf('function cortiMobPartName'),
    source.indexOf('function cortiPoseMobPart'))+'return cortiMobRig;')({THREE});
  for(const species of ['pillager','piglin']) for(const side of ['right','left']){
    const url=new URL('../node_modules/minecraft-renderer/src/three/entity/models/'+species+'.obj',import.meta.url);
    const model=new THREE.Group(),obj=new OBJLoader().parse(readFileSync(url,'utf8'));
    model.add(obj);
    const motion={parts:build(model)};
    const visual=cortiRangedVisual(model,motion,'crossbow',side);
    const other=motion.parts.get((side==='right'?'left':'right')+'arm')[0].object;
    const holding=motion.parts.get(side+'arm')[0].object;
    assert.equal(visual.group.parent,holding);
    for(const yaw of [0,Math.PI/2,Math.PI,-Math.PI/2]) for(const charge of [0,.5,1]){
      model.rotation.y=yaw;
      cortiPoseRangedVisual(visual,motion,charge);
      model.updateMatrixWorld(true);
      const stock=visual.item.localToWorld(new THREE.Vector3(.65/4,-.65/4,0));
      const muzzle=visual.item.localToWorld(new THREE.Vector3(-.65/4,.65/4,0));
      const grip=holding.localToWorld(new THREE.Vector3(0,-.59,-.06));
      assert.ok(stock.distanceTo(grip)<1e-5);
      const forward=axis(model,0,0,-1);
      assert.ok(muzzle.sub(stock).normalize().dot(forward)>.94);
      const support=other.localToWorld(new THREE.Vector3(0,-.59,-.06));
      assert.ok(support.distanceTo(grip)<.38);
    }
    obj.rotation.y=Math.PI;
    cortiPoseRangedVisual(visual,motion,1);
    model.updateMatrixWorld(true);
    assert.ok(axis(visual.item,-1,1,0).dot(axis(model,0,0,-1))>.99);
  }
});

test('fallback handheld props switch arms and point out from the wrist', () => {
  const { model, motion } = rig(1 / 16);
  for (const side of ['left', 'right']) {
    cortiMeleeVisual(model, motion, 'iron_axe', 1, side);
    model.updateMatrixWorld(true);
    assert.equal(motion.held.group.parent, motion.parts.get(side + 'arm')[0].object);
    assert.ok(axis(motion.held.item, 1, 1, 0).z < -.9);
  }
});
