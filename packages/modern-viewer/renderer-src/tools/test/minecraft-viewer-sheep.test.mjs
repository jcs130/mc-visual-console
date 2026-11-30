import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { patchRendererSheep } from '../minecraft-viewer-sheep-patch.mjs';

const require = createRequire(import.meta.url);
const pinnedRenderer = await readFile(require.resolve('minecraft-renderer/dist/minecraft-renderer.js'), 'utf8');

function sheepDefinition(version) {
  const source = patchRendererSheep(pinnedRenderer, version);
  const start = source.indexOf('sheep:{identifier:"minecraft:sheep"');
  const end = source.indexOf(',shulker_bullet:', start);
  return JSON.parse(JSON.stringify(runInNewContext(`({${source.slice(start, end)}}).sheep`)));
}

test('exact Java wool assets and UVs replace the pinned Bedrock sheep table', () => {
  const legacy = sheepDefinition('1.21.1');
  assert.equal(legacy.textures.wool, '/textures/1.21.1/entity/sheep/sheep_fur.png');
  assert.equal(legacy.textures.undercoat, undefined);
  const current = sheepDefinition('1.21.11');
  assert.equal(current.textures.wool, '/textures/1.21.11/entity/sheep/sheep_wool.png');
  assert.equal(current.textures.undercoat, '/textures/1.21.11/entity/sheep/sheep_wool_undercoat.png');
  assert.equal(current.geometry.wool.textureheight, 32);
  assert.deepEqual(current.geometry.wool.bones.map(bone => bone.cubes[0].uv[1]), [0, 8, 16, 16, 16, 16]);
  assert.deepEqual(current.geometry.undercoat, current.geometry.default);
});

test('wool and undercoat react to actual sheep states, independently of the base skin', async () => {
  const source = await readFile(new URL('../minecraft-viewer-sheep.js', import.meta.url), 'utf8');
  const layer = (name) => {
    const value = { name: `geometry_${name}`, material: { color: { setHex(tint) { value.tint = tint; } } }, visible: true };
    return value;
  };
  const [skin, wool, undercoat] = ['default', 'wool', 'undercoat'].map(layer);
  const context = {
    canonicalEntityName: name => name,
    isEntityInvisible: entity => entity.invisible === true,
    world: { entities: { entities: { 3: { children: [{ name: 'mesh', children: [skin, wool, undercoat] }] } } } },
  };
  const apply = runInNewContext(source + '\ncortiApplySheepAppearance;', context);
  const entity = { id: 3, name: 'sheep', sheepAppearance: { colorId: 14, sheared: false } };
  const check = (sheared, invisible, colorId, woolShown, undercoatShown) => {
    apply({ ...entity, invisible, sheepAppearance: { sheared, colorId } });
    assert.equal(wool.visible, woolShown);
    assert.equal(undercoat.visible, undercoatShown);
  };
  check(false, false, 14, true, true);
  assert.equal(wool.tint, 0x84221c);
  assert.equal(undercoat.tint, wool.tint);
  assert.equal(undercoat.material.polygonOffset, true);
  check(true, false, 14, false, true);
  check(false, true, 14, false, false);
  check(false, false, 14, true, true);
  check(false, false, 0, true, false);
  assert.equal(wool.tint, 0xe6e6e6);
  assert.equal(skin.tint, undefined);
  assert.equal(skin.visible, true);
});
