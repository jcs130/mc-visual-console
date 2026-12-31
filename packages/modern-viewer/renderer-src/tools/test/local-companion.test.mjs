import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import * as THREE from 'three';
import {localCompanionSource} from '../../src/modern-viewer/local-companion.js';
import {PaperYsmPlayers,createPaperYsmActor} from '../../src/modern-viewer/paper-ysm.js';
import {PAPER_YSM_PROFILES} from '../../src/modern-viewer/ysm-profile.js';

const id='00000000-0000-4000-8000-000000000002', asset='a'.repeat(64);
const profile=PAPER_YSM_PROFILES.ysm_native_backend;
const row={schemaVersion:1,source:'ysm_native_backend',ysmVersion:profile.version,
  jarSha256:profile.jar,protocolVersion:profile.protocol,playerUuid:id,entityId:9,epoch:'a',
  available:true,renderAvailable:true,modelId:'party',texture:'one',assetSha256:asset};
const bundle={schemaVersion:1,format:'ysm-bedrock-original',assetSha256:asset,modelId:'party'};
const bytes=JSON.stringify({schema:'local-bedrock-companion/v1',id:'custom',geometry:{},main:{animations:{idle:{}}},png:'iVBORw0KGgo='});
const digest=createHash('sha256').update(bytes).digest('hex');
const doc={querySelectorAll:()=>[{dataset:{subject:id,asset,model:'party',texture:'one'},content:digest}]};
const local={hostname:'127.0.0.1'};
const projectedDoc={querySelectorAll:()=>[{dataset:{...doc.querySelectorAll()[0].dataset,projection:'companion'},content:digest}]};
const projected={id:9,uuid:id,type:'player',companionKind:'companion',companionName:'peer'};

test('skin-only projection requires an explicit local opt-in, a tracked peer UUID and companion kind',async()=>{
  let reads=0;
  const fetcher=async()=>{reads++;return new Response(bytes);};
  assert.equal(localCompanionSource(doc,local,fetcher).projection,undefined);
  assert.equal(localCompanionSource(projectedDoc,{hostname:'viewer.example'},fetcher),null);
  const load=localCompanionSource(projectedDoc,local,fetcher);
  const p=new PaperYsmPlayers({entity:()=>projected,localCompanion:load,ownerUuid:()=>id});
  for(const patch of [{isSelf:true},{uuid:id.replace(/2$/,'3')},{type:'mob'},{companionKind:undefined},{id:'9'}])
    assert.equal(p.projectCompanion({...projected,...patch}),false);
  assert.equal(p.projectCompanion(projected),false);
  p.ownerUuid=()=>null;
  assert.equal(p.projectCompanion(projected),true);
  assert.equal(p.projectCompanion(projected),false);
  assert.equal(reads,0);
  assert.equal((await load.projection(projected).load()).digest,digest);
  assert.equal(reads,1);
  assert.equal(p.assets.size,0);
  assert.equal(p.choices().some(choice=>choice.id===digest),false);
});

test('server state wins in either order and invalidates pending local reads',async()=>{
  const rendered=new THREE.Group();
  let release;
  const localCompanion=localCompanionSource(projectedDoc,local,()=>new Promise(resolve=>{release=resolve;}));
  const p=new PaperYsmPlayers({entity:()=>projected,rendered:()=>rendered,localCompanion});
  p.projectCompanion(projected);p.tick(1);
  assert.equal(p.pending.size,1);
  p.state({...row,mandatory:true,available:false,renderAvailable:false});
  assert.equal(p.pending.size,0);
  release(new Response('bad digest'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(p.projectCompanion(projected),false);
  assert.equal(p.states.get(id).mandatory,true);
  assert.equal(p.failures.size,0);
  p.clear();p.state(row);
  assert.equal(p.projectCompanion(projected),false);
  assert.equal(p.states.get(id).source,row.source);
});

test('projected binding expires on departure, ID reuse, reassignment, or loss of companion status',()=>{
  let entity;
  const localCompanion=localCompanionSource(projectedDoc,local);
  const p=new PaperYsmPlayers({entity:()=>entity,rendered:()=>null,localCompanion});
  for(entity of [null,{...projected,uuid:id.replace(/2$/,'3')},{...projected,companionKind:null},{...projected,isSelf:true}]){
    assert.equal(p.projectCompanion(projected),true);
    p.syncNativeVisibility();
    assert.equal(p.states.size,0);
  }
  p.projectCompanion(projected);
  entity={...projected,id:10};
  assert.equal(p.projectCompanion(entity),true);
  assert.equal(p.states.get(id).entityId,10);
  entity=null;p.tick(1);
  assert.equal(p.states.size,0);
});

test('local material requires the exact tracked subject and server assignment, never a remote page',async()=>{
  let calls=0;
  const read=async(path,options)=>{
    calls++;assert.equal(path,'/player-appearances/assets/'+digest+'.json');
    assert.equal(options.mode,'same-origin');assert.equal(options.redirect,'error');return new Response(bytes);
  };
  assert.equal(localCompanionSource(doc,{hostname:'viewer.example'},read),null);
  const load=localCompanionSource(doc,local,read);
  for(const patch of [{playerUuid:id.slice(0,-1)+'1'},{texture:'two'},{assetSha256:'b'.repeat(64)},
    {mandatory:true},{selectionSource:'web_viewer_override'},{source:'freesia_worker'},
    {modelId:'other'},{available:false},{renderAvailable:false}])assert.equal(load({...row,...patch},bundle),null);
  assert.equal(load(row,{...bundle,assetSha256:'wrong'}),null);
  assert.equal(calls,0);
  const first=load(row,bundle);
  assert.equal(load(row,bundle),first);
  assert.equal((await first).digest,digest);assert.equal(calls,1);
});

test('bad bytes fail closed and a subsequent visit can retry',async()=>{
  let n=0;
  const load=localCompanionSource(doc,local,async()=>new Response(n++?bytes:'changed'));
  await assert.rejects(load(row,bundle),/LOCAL_RIG_HASH/);
  assert.equal((await load(row,bundle)).id,'custom');
});

test('owner and self skip peer binding, offline local file falls back, no late actor after removal',async()=>{
  for(const mode of ['owner','self','offline','left']){
    const rendered=new THREE.Group();let reads=0,disposed=0;
    const p=new PaperYsmPlayers({entity:()=>({uuid:id,isSelf:mode==='self'}),rendered:()=>rendered,
      ownerUuid:()=>mode==='owner'?id:null,
      localCompanion:()=>{reads++;return Promise.reject(Error('offline'));},
      createActor:async()=>({root:new THREE.Group(),assetInfo:{modelId:'party'},dispose(){disposed++;}})});
    p.state(row);p.asset(bundle);p.tick(0);
    if(mode==='left')p.remove(id);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(reads,['self','owner'].includes(mode)?0:1);
    assert.equal(p.stats().rendered,mode==='left'?0:1);
    if(mode!=='left')assert.equal(p.stats().assets[0].selectionSource,'server');
    p.clear();assert.equal(disposed,1);
  }
});


test('a confirmed, locally selected allay carrier can change ID without matching wild allays or bystanders',()=>{
  let entity={...projected,type:'mob',name:'minecraft:allay'};
  const pin=localCompanionSource(projectedDoc,local);
  const p=new PaperYsmPlayers({entity:n=>n===entity?.id?entity:null,rendered:()=>null,localCompanion:pin});
  for(const change of [{uuid:id.replace(/2$/,'3')},{name:'vex'},{companionKind:null},{isSelf:true},{isValid:false}])
    assert.equal(p.projectCompanion({...entity,...change}),false);
  assert.equal(p.projectCompanion(entity),true);
  p.syncNativeVisibility();
  assert.equal(p.states.get(id)?.entityId,9);
  entity={...projected,id:10};
  assert.equal(p.projectCompanion(entity),true);
  p.syncNativeVisibility();
  assert.equal(p.states.get(id)?.entityId,10);
  entity={...projected,id:11,type:'mob',name:'allay'};
  assert.equal(p.projectCompanion(entity),true);
  p.syncNativeVisibility();
  assert.equal(p.states.get(id)?.entityId,11);
  entity.companionKind=undefined;
  p.syncNativeVisibility();
  assert.equal(p.states.size,0);
});

test('a projected peer hides the whole carrier, including late submeshes, and restores it on reassignment',()=>{
  let entity={...projected,type:'mob',name:'allay'};
  const pin=localCompanionSource(projectedDoc,local);
  const group=new THREE.Group(),body=new THREE.Mesh(),wing=new THREE.Mesh(),label=new THREE.Group();
  body.name='entity_mesh';wing.name='wing';label.name='nametag';
  const mesh=new THREE.Group();mesh.name='mesh';mesh.add(label);
  group.add(body,mesh);
  const p=new PaperYsmPlayers({entity:()=>entity,rendered:()=>group,localCompanion:pin});
  assert.equal(p.projectCompanion(entity),true);
  p.syncNativeVisibility();
  assert.equal(body.visible,false);
  const actor={root:new THREE.Group(),dispose(){this.root.removeFromParent()}};
  p.bind(id,p.states.get(id),actor,group);
  group.add(wing);
  body.visible=true;
  p.syncNativeVisibility();
  assert.equal(body.visible,false);
  assert.equal(wing.visible,false);
  assert.equal(actor.root.visible,true);
  assert.equal(label.visible,true);
  entity={...entity,uuid:id.replace(/2$/,'3')};
  p.syncNativeVisibility();
  assert.equal(body.visible,true);
  assert.equal(wing.visible,true);
  assert.equal(actor.root.parent,null);
  assert.equal(p.states.size,0);
});

test('a live companion model follows its UUID to a new carrier without a second load or ghost at the old ID',()=>{
  const skin=new THREE.Group(), fish=new THREE.Group();
  const orig=new THREE.Group();orig.name='entity_mesh';fish.add(orig);
  let entity=projected;
  const localCompanion=localCompanionSource(projectedDoc,local);
  const p=new PaperYsmPlayers({entity:n=>n===entity.id?entity:null,rendered:n=>n===9?skin:fish,localCompanion});
  const actor={root:new THREE.Group(),dispose(){this.root.removeFromParent()}};
  p.projectCompanion(entity);
  p.bind(id,p.states.get(id),actor,skin);
  entity={...projected,type:'mob',name:'allay',id:12};
  assert.equal(p.projectCompanion(entity),true);
  p.syncNativeVisibility();
  assert.equal(actor.root.parent,fish);
  assert.equal(orig.visible,false);
  assert.equal(skin.children.length,0);
  assert.equal(p.actors.size,1);
  assert.equal(p.resumes,1);
  p.clear();
  assert.equal(orig.visible,true);
});

test('a network asset cannot self-assert local access',async()=>{
  const file=value=>({base64:Buffer.from(JSON.stringify(value)).toString('base64')});
  await assert.rejects(createPaperYsmActor({...bundle,model:'m',animation:'a',textures:{one:'t'},
    local:true,files:{'ysm.json':file({spec:2,properties:{free:false}}),m:file({}),a:file({}),t:file({})}},'one'),
    /YSM_DEFINITION_UNSUPPORTED/);
});
