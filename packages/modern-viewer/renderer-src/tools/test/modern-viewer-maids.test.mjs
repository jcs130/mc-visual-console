import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { ModernViewerMaids } from '../../src/modern-viewer/paper-maids.js';

test('ModernViewerMaids strips full-size humanoid armor off Allay entities immediately', () => {
  const rendered = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.6, 0.35), new THREE.MeshBasicMaterial());
  body.name = 'mesh';
  const armor = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.8, 0.8), new THREE.MeshBasicMaterial());
  armor.name = 'geometry_armor_chest';
  armor.visible = true;
  rendered.add(body, armor);

  const entities = new Map([['666', { id: 666, name: 'allay', uuid: 'af86ae0c-c524-467b-a28c-8da5af88d45e', companionKind: 'maid' }]]);
  const maids = new ModernViewerMaids({
    entity: id => entities.get(String(id)) ?? null,
    rendered: id => String(id) === '666' ? rendered : null,
    entityIds: () => [...entities.keys()],
  });

  const resets = maids.syncNativeVisibility();
  assert.equal(resets, 1);
  assert.equal(armor.visible, false);
});

test('ModernViewerMaids mounts verified TLM 1.5.3 bundle onto entity root, animates, and hides vanilla body + armor', async t => {
  const catalogPath = 'I:\\Cormy\\assets\\live-viewer\\1.21.1\\tlm-bedrock-catalog\\catalog.json';
  if (!existsSync(catalogPath)) { t.skip('tlm-bedrock-catalog not exported on disk'); return; }
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
  const entry = catalog.models['touhou_little_maid:hakurei_reimu'];
  assert.ok(entry?.available);
  const bundlePath = `I:\\Cormy\\assets\\live-viewer\\1.21.1\\tlm-bedrock-catalog\\assets\\${entry.bundleSha256}.json`;
  const bundleBytes = readFileSync(bundlePath);

  // Stub URL.createObjectURL & THREE.TextureLoader in Node for unit test
  const origLoadAsync = THREE.TextureLoader.prototype.loadAsync;
  THREE.TextureLoader.prototype.loadAsync = async () => {
    const tex = new THREE.Texture();
    tex.image = { width: 128, height: 128 };
    return tex;
  };
  try {
    const rendered = new THREE.Group();
    const meshGroup = new THREE.Group();
    meshGroup.name = 'mesh';
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.6, 0.35), new THREE.MeshBasicMaterial());
    body.name = 'body';
    const nametag = new THREE.Object3D();
    nametag.name = 'nametag';
    nametag.position.set(0, 0.7, 0);
    meshGroup.add(body, nametag);
    const armor = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.8, 0.8), new THREE.MeshBasicMaterial());
    armor.name = 'geometry_armor_helmet';
    rendered.add(meshGroup, armor);

    const uuid = 'af86ae0c-c524-467b-a28c-8da5af88d45e';
    const entity = {
      id: 666, name: 'allay', uuid, companionKind: 'maid',
      pos: { x: 1, y: 64, z: 2 }, yaw: 0.4, headYaw: 0.5, pitch: 0.1,
      riding: false, metadata: [0], equipment: [{ name: 'blaze_rod', count: 1 }],
    };
    const maids = new ModernViewerMaids({
      entity: id => String(id) === '666' ? entity : null,
      rendered: id => String(id) === '666' ? rendered : null,
      entityIds: () => ['666'],
      fetcher: async function strictWindowFetch(url) {
        assert.notEqual(this, maids, 'fetcher must not be invoked with ModernViewerMaids as `this` (browser Illegal invocation)');
        assert.equal(url, `/api/server-appearance/assets/${entry.bundleSha256}.json`);
        return { ok: true, status: 200, arrayBuffer: async () => bundleBytes.buffer.slice(bundleBytes.byteOffset, bundleBytes.byteOffset + bundleBytes.byteLength) };
      },
    });
    maids.state({
      schemaVersion: 1, epoch: 'e1', uuid, entityId: 666, name: '肥鱼', modelId: entry.modelId, sitting: false,
      asset: { available: true, format: 'tlm-bedrock-original', modelId: entry.modelId, jarSha256: catalog.jarSha256, bundleSha256: entry.bundleSha256, bytes: entry.bytes },
    });
    maids.tick(1000);
    await new Promise(r => setTimeout(r, 30));
    maids.tick(1100);
    const stats = maids.stats();
    assert.equal(stats.rendered, 1);
    assert.equal(stats.failed, 0);
    assert.equal(body.visible, false);
    assert.equal(armor.visible, false);
    assert.equal(nametag.visible, true);
    maids.clear();
    assert.equal(maids.stats().rendered, 0);
    assert.equal(body.visible, true);
  } finally {
    THREE.TextureLoader.prototype.loadAsync = origLoadAsync;
  }
});
