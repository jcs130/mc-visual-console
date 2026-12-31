import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { ModernViewerMaids } from '../../src/modern-viewer/paper-maids.js';

test('an allay carrying a projected YSM actor never stacks another fallback body',()=>{
  const entity={type:'mob',name:'allay',id:17};
  const row={asset:{available:true},entityId:17};
  const group=new THREE.Group(),root=new THREE.Group();
  root.name='paper-ysm-player';
  const manager=new ModernViewerMaids({entity:()=>entity,rendered:()=>group});
  assert.equal(manager.liveGroup(row,entity),group);
  group.add(root);
  assert.equal(manager.liveGroup(row,entity),null);
  group.remove(root);
  assert.equal(manager.liveGroup(row,entity),group);
});


function fixture() {
  const entities = new Map(), groups = new Map(), built = [];
  let now=1000;
  const viewer = new ModernViewerMaids({
    entity: id => entities.get(Number(id)), rendered: id => groups.get(Number(id)),
    entityIds: () => entities.keys(), clock: () => now,
  });
  const row = { schemaVersion:1, uuid:'companion', epoch:'world-one', entityId:10, modelId:'maid',
    asset:{ available:true, bundleSha256:'a'.repeat(64), format:'tlm-bedrock-original', texture:'summer' } };
  const make = () => {
    const root = new THREE.Group();
    const decoration = new THREE.Group();
    decoration.name = 'geometry_armor_costume';
    root.add(decoration);
    const actor = { root, update(){}, disposed:false, dispose(){ this.disposed=true; root.removeFromParent(); } };
    built.push(actor);
    return actor;
  };
  viewer.createBedrockMaidActor = viewer.createYsmMaidActor = async () => make();
  function spawn(id=10, uuid=row.uuid, name='allay') {
    entities.set(id,{id,uuid,name});
    const root = new THREE.Group(), body = new THREE.Group(), layer = new THREE.Group(), mesh = new THREE.Group();
    mesh.name='mesh'; layer.name='geometry_armor_chest_overlay';
    body.add(layer); mesh.add(body); root.add(mesh);
    groups.set(id,root);
    return {root,body,layer};
  }
  return { viewer, groups, entities, row, make, spawn, built, advance: dt=>{now+=dt;} };
}
const flush = () => new Promise(resolve=>setImmediate(resolve));

test('nested Allay armor is masked during I/O and after renderer updates, never on a real player or costume', async ()=>{
  const {viewer, spawn, row, built}=fixture();
  const old=spawn(), player=spawn(22,'ordinary','player');
  viewer.state(row);
  viewer.tick();
  assert.equal(old.layer.visible,false);
  assert.equal(player.layer.visible,true);
  assert.equal(viewer.stats().pending,1);
  const current=spawn();
  await flush();
  assert.equal(built[0].root.parent,current.root);
  viewer.syncNativeVisibility();
  assert.equal(old.layer.visible,true);
  assert.equal(current.body.visible,false);
  current.layer.visible=true;
  assert.ok(viewer.syncNativeVisibility()>0);
  assert.equal(current.layer.visible,false);
  assert.equal(built[0].root.children[0].visible,true);
  const replacement=spawn();
  viewer.syncNativeVisibility();
  assert.equal(current.layer.visible,true);
  assert.equal(current.body.visible,true);
  assert.equal(built[0].root.parent,replacement.root);
  built[0].root.removeFromParent();
  viewer.tick();
  assert.equal(built[0].root.parent,replacement.root);
  assert.equal(built.length,1);
  viewer.clear();
  assert.equal(replacement.body.visible,true);
  assert.equal(replacement.layer.visible,true);
});

test('range loss detaches immediately; only fresh state plus a matching UUID remount the same actor', async ()=>{
  const {viewer,spawn,row,entities,advance,built}=fixture();
  const first=spawn();
  viewer.state(row); viewer.tick(); await flush();
  entities.delete(10);
  viewer.syncNativeVisibility();
  assert.equal(viewer.stats().rendered,0);
  assert.equal(first.body.visible,true);
  assert.equal(built[0].root.parent,null);
  const recycled=spawn(10,'ordinary','player');
  viewer.tick();
  assert.equal(recycled.body.visible,true);
  assert.equal(recycled.layer.visible,true);
  viewer.remove(row.uuid);
  const second=spawn(44);
  viewer.tick();
  assert.equal(built[0].root.parent,null);
  advance(3000);
  viewer.state({...row,entityId:44}); viewer.tick();
  assert.equal(built[0].root.parent,second.root);
  assert.equal(built.length,1);
  viewer.remove(row.uuid);
  advance(7000); viewer.tick();
  assert.equal(built[0].disposed,true);
  assert.equal(viewer.stats().detached,0);
});

test('epoch, model, bundle, texture and format invalidate parked actors, reset disposes them', async ()=>{
  for(const delta of [{epoch:'world-two'}, {modelId:'other'}, {asset:{bundleSha256:'b'.repeat(64)}},
    {asset:{modelId:'other'}}, {asset:{texture:'winter'}}, {asset:{format:'ysm-bedrock-original'}}]) {
    const {viewer,spawn,row,built}=fixture();
    spawn(); viewer.state(row); viewer.tick(); await flush();
    viewer.remove(row.uuid);
    viewer.state({...row,...delta,asset:{...row.asset,...delta.asset}});
    viewer.tick(); await flush();
    assert.equal(built[0].disposed,true);
    assert.equal(built.length,2);
    viewer.remove(row.uuid); viewer.clear();
    assert.equal(built[1].disposed,true);
    assert.equal(viewer.stats().detached,0);
  }
});

test('texture completion during a missing frame stays detached and the cache has a hard actor bound', async ()=>{
  const {viewer,spawn,groups,row,built}=fixture();
  spawn(); viewer.state(row); viewer.tick(); groups.clear();
  await flush();
  assert.equal(viewer.stats().rendered,0);
  assert.equal(viewer.stats().detached,1);
  const current=spawn();
  viewer.tick();
  assert.equal(built[0].root.parent,current.root);
  viewer.remove(row.uuid);
  for (let id=20;id<28;id++){
    const uuid='actor-'+id;
    spawn(id,uuid);
    viewer.state({...row,uuid,entityId:id});
    viewer.tick(); await flush(); viewer.remove(uuid);
  }
  assert.equal(viewer.stats().detached,8);
  assert.equal(built[0].disposed,true);
  assert.ok(built.every(actor=>!actor.root.parent));
  viewer.clear();
  assert.ok(built.every(actor=>actor.disposed));
});

test('late completion cannot cover an ordinary player, skin, YSM actor or new world', async ()=>{
  const {viewer,spawn,row,entities,built}=fixture();
  const player=spawn(10,row.uuid,'player');
  viewer.state(row); viewer.tick();
  assert.equal(viewer.stats().pending,0);
  viewer.state({...row,maidId:'server-attested'});
  entities.get(10).skinUrl='skin';
  viewer.tick();
  assert.equal(viewer.stats().pending,0);
  entities.get(10).skinUrl=null;
  viewer.tick();
  const ysm=new THREE.Group(); ysm.name='paper-ysm-player'; player.root.add(ysm);
  await flush();
  assert.equal(built[0].disposed,true);
  assert.equal(player.body.visible,true);
  assert.equal(ysm.visible,true);
  spawn(); viewer.tick(); viewer.clear(); await flush();
  assert.equal(built[1].disposed,true);
  assert.equal(viewer.stats().rendered,0);
});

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
    // Wait for actual bundle verification rather than assuming 30 ms of CPU time.
    const deadline=performance.now()+3000;
    while (maids.pending.has(uuid) && performance.now()<deadline) await new Promise(r=>setTimeout(r,5));
    maids.tick(1100);
    const stats = maids.stats();
    assert.equal(stats.rendered, 1);
    assert.equal(stats.failed, 0);
    assert.equal(body.visible, false);
    assert.equal(armor.visible, false);
    assert.equal(nametag.visible, true);
    const actor=maids.actors.get(uuid).actor;
    entity.bodyState={source:'server',pose:'downed',canAct:false};
    maids.tick(1200);
    assert.equal(actor.root.rotation.x,Math.PI/2);
    const bounds=new THREE.Box3();
    actor.root.updateWorldMatrix(true,true);
    actor.root.traverseVisible(node=>{if(node.isMesh)bounds.expandByObject(node);});
    assert.ok(Math.abs(bounds.min.y)<.01,`expected grounded TLM, got ${bounds.min.y}`);
    entity.bodyState={source:'server',pose:'standing',canAct:true};
    maids.tick(1300);
    assert.equal(actor.root.rotation.x,0);
    assert.deepEqual(actor.root.position.toArray(),[0,0,0]);
    maids.clear();
    assert.equal(maids.stats().rendered, 0);
    assert.equal(body.visible, true);
  } finally {
    THREE.TextureLoader.prototype.loadAsync = origLoadAsync;
  }
});
