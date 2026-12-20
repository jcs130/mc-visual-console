import test from 'node:test';
import assert from 'node:assert/strict';
import { createCompanionCombat } from '../../src/modern-viewer/companion-combat.js';
import { ModernViewerMaids } from '../../src/modern-viewer/paper-maids.js';

const actor = { uuid:'00000000-0000-4000-8000-000000000011', entityId:11, position:{x:1,y:65,z:2} };
const target = { uuid:'00000000-0000-4000-8000-000000000012', entityId:12, position:{x:6,y:65,z:4} };
const sample = { kind:'combat', source:'companion', eventId:'00000000-0000-4000-8000-000000000013',
  occurredAt:10000, world:'minecraft:overworld', dimension:'overworld', actor, target, action:'cast', effect:'hit' };

function fixture() {
  const actors=new Map([actor,target].map(row=>[row.entityId,{id:row.entityId,uuid:row.uuid,pos:row.position}]));
  const swings=[], bursts=[];
  const instance=createCompanionCombat({entity:id=>actors.get(id),dimension:()=>'overworld',
    swing:e=>swings.push(e),burst:e=>bursts.push(e),clock:()=>10000});
  return {actors,swings,bursts,...instance};
}

test('cast-only observations show one source burst, never an invented impact',()=>{
  const f=fixture();
  assert.equal(f.handle({...sample,effect:undefined}),false);
  assert.equal(f.handle({...sample,action:'melee',effect:undefined,target:undefined}),false);
  assert.equal(f.handle({...sample,effect:undefined,target:undefined}),true);
  assert.equal(f.swings.length,1);
  assert.equal(f.bursts.length,1);
  assert.equal(f.bursts[0].position.x,actor.position.x);
  assert.equal(f.bursts[0].name,'enchant');
});

test('observed cast plays once on the sender, with a bounded trail and a hit at the target',()=>{
  const f=fixture();
  assert.equal(f.handle(sample),true);
  assert.equal(f.handle(sample),false);
  assert.equal(f.swings.length,1);
  assert.equal(f.swings[0].id,actor.entityId);
  assert.equal(f.bursts[0].position.x,actor.position.x);
  assert.equal(f.bursts.at(-1).position.x,target.position.x);
  assert.ok(f.bursts.length>2 && f.bursts.length<=18);
  assert.ok(f.bursts.every(v=>v.name==='enchant'));
  f.clear();
  assert.equal(f.handle({...sample,action:'melee'}),true);
  assert.equal(f.bursts.at(-1).name,'crit');
});
test('a hidden or recycled target never discloses an old endpoint',()=>{
  const f=fixture();
  f.actors.get(12).uuid=actor.uuid;
  assert.equal(f.handle({...sample,effect:'heal'}),true);
  assert.equal(f.bursts.length,1);
  assert.equal(f.bursts[0].name,'heal');
  f.clear();
  assert.equal(f.handle({...sample,action:'ranged',target:undefined}),true);
  assert.equal(f.bursts.length,2);
});
test('late, fake, other-world and self actions cannot move an unrelated actor',()=>{
  const f=fixture();
  for(const patch of [{world:'minecraft:world_new'},{occurredAt:5000},{dimension:'the_end'},{action:'fake'},
    {actor:undefined},{kind:'skill'},{source:'ambient'}]) assert.equal(f.handle({...sample,...patch}),false);
  f.actors.get(11).isSelf=true;
  assert.equal(f.handle(sample),false);
  f.actors.get(11).isSelf=false;
  f.actors.get(11).uuid=target.uuid;
  assert.equal(f.handle(sample),false);
  assert.equal(f.swings.length+f.bursts.length,0);
});
test('companion actions bind to a single incarnation and expire, including offhand and both event orders',()=>{
  const e={id:11,uuid:actor.uuid};
  const manager=new ModernViewerMaids({entity:()=>e});
  const row={schemaVersion:1,uuid:e.uuid,entityId:e.id};
  manager.state(row);
  const event={animation:'oneSwing',id:11,hand:'left'};
  assert.ok(manager.action(event,0));
  const first=manager.swingFor(e.uuid,e,20);
  assert.equal(first.hand,'offhand');
  manager.action({...event,uuid:e.uuid},80);
  assert.equal(manager.swingFor(e.uuid,e,90).sequence,first.sequence);
  assert.equal(manager.swingFor(e.uuid,e,500),undefined);
  assert.ok(manager.action({...event,uuid:e.uuid},600));
  manager.action(event,680);
  assert.equal(manager.swingFor(e.uuid,e,700).ageSeconds,.1);
  manager.remove(e.uuid);manager.state(row);
  assert.equal(manager.swingFor(e.uuid,e,730),undefined);
  e.bodyState={canAct:false};
  assert.equal(manager.action(event,800),false);
  manager.clear();
});

import { readFileSync } from 'node:fs';
test('a plain player projection uses its real player rig once in either delivery order',()=>{
  const source=readFileSync(new URL('../../src/modern-viewer/client.js',import.meta.url),'utf8');
  const registry=new Map(), resets={}, triggers=[];
  let now=100;
  const select=(begin,end)=>source.slice(source.indexOf(begin),source.indexOf(end,source.indexOf(begin)));
  const apply=Function('entityCache','socket','performance','ensureAvatarRig',
    'const rendererReady=true,isObsOverlay=false,isFirstPersonView=false,pendingAvatarState=null,'+
    'playerModelInstance=null,customCharacterInstances=new Map(),sceneEntityForAvatarRig=()=>null,canonicalEntityName=s=>s;let avatarActionSequence=0;'+
    select('const playerSwingSources =','const stopConnectionStatus =')+
    select('function applyEntityAnimation(','function applyEntityDamage(')+
    select('function playerRigKeyForAnimation(','function normalizeMovementState(')+'return applyEntityAnimation;'
  )(registry,{on:(k,f)=>resets[k]=f},{now:()=>now},id=>({trigger:action=>triggers.push([id,action])}));
  const raw={id:actor.entityId,animation:'oneSwing'};
  const cast={...raw,uuid:actor.uuid,observedCompanion:true};
  const body={name:'player',id:actor.entityId,uuid:actor.uuid};
  registry.set(String(raw.id),body);
  apply(raw); now+=30;apply(cast);
  assert.deepEqual(triggers,[['11','swing']]);
  now+=250;apply(cast);now+=25;apply(raw);assert.equal(triggers.length,2);
  body.uuid=target.uuid;apply(cast);assert.equal(triggers.length,2);
  apply(raw);assert.equal(triggers.length,3);
  resets.viewerReset();apply({...cast,uuid:target.uuid});assert.equal(triggers.length,4);
  body.bodyState={canAct:false};now+=250;apply(raw);assert.equal(triggers.length,4);
});
