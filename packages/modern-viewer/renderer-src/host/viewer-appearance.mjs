import {createYsmAssetReceiver} from './viewer-ysm-assets.mjs';
import {createViewerYsmMotion} from './viewer-ysm-motion.mjs';
import {PAPER_YSM_PROFILES,matchesPaperYsmProfile} from '../src/modern-viewer/ysm-profile.js';
/** Observe reviewed appearance metadata on the existing action connection. */
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const APPEARANCE_CHANNEL='mcagent:appearance';
export const PAPER_YSM_JAR_SHA256='ec51cfae84d219a45fac5098a31bfe980bcb7c2d8b413e8fffbd05a411a85680';
// Compatibility export for older hosts. New hosts instantiate the read-only
// bridge and accept its attested payload format, without a Java-version gate.
export const supportsViewerAppearanceVersion=version=>version==='1.20.6'||version==='1.21.1';
export function parseAppearancePacket(packet) {
  if(packet?.channel!==APPEARANCE_CHANNEL || !(packet.data instanceof Uint8Array) || packet.data.length>2048)return null;
  let value;try {value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(packet.data));}catch{return null;}
  if(!value || value.schemaVersion!==1 || !Object.hasOwn(PAPER_YSM_PROFILES,value.source??'') || !UUID.test(value.epoch??'') || !UUID.test(value.playerUuid??''))return null;
  const base={schemaVersion:1,source:value.source,epoch:value.epoch,playerUuid:value.playerUuid.toLowerCase(),type:value.type};
  if(value.type==='remove')return base;
  if(value.type!=='state' || typeof value.available!=='boolean' || !matchesPaperYsmProfile(value))return null;
  Object.assign(base,{available:value.available,ysmVersion:value.ysmVersion,protocolVersion:value.protocolVersion,jarSha256:value.jarSha256});
  // Older servers omit diagnostics; a connected Worker alone does not confirm a model.
  if(typeof value.workerConnected==='boolean')base.workerConnected=value.workerConnected;
  if(['confirmed','unsupported','awaiting_model_state','worker_offline','awaiting_initial_poll'].includes(value.stateStatus))base.stateStatus=value.stateStatus;
  if(typeof value.message==='string' && value.message.length<=160 && !/[\u0000-\u001f\u007f]/.test(value.message))base.message=value.message;
  if(!value.available)return {...base,reason:value.source==='ysm_native_backend'?(value.reason==='YSM_MODEL_DISABLED'?'YSM_MODEL_DISABLED':'YSM_NATIVE_STATE_UNAVAILABLE'):(value.reason==='YSM_WORKER_STATE_UNSUPPORTED'?'YSM_WORKER_STATE_UNSUPPORTED':'YSM_WORKER_STATE_UNAVAILABLE')};
  if(!Number.isSafeInteger(value.entityId) || value.entityId<0 || value.entityId>2147483647 || typeof value.mandatory!=='boolean'
    || !/^[\p{L}\p{N}_./-]{1,96}$/u.test(value.modelId??'') || value.modelId.includes('..') || value.modelId.startsWith('/') || !/^[\p{L}\p{N}_.-]{1,96}$/u.test(value.texture??'')
    || typeof value.animation!=='string' || value.animation.length>96)return null;
  const web=value.webAvailable===true && /^[a-f0-9]{64}$/.test(value.assetSha256??'') && Number.isInteger(value.assetBytes) && value.assetBytes>0 && value.assetBytes<=2*1024*1024;
  return {...base,entityId:value.entityId,modelId:value.modelId,texture:value.texture,mandatory:value.mandatory,animation:value.animation,
    webAvailable:web,...(web?{assetSha256:value.assetSha256,assetBytes:value.assetBytes}:{webReason:typeof value.webReason==='string'?value.webReason.slice(0,96):'YSM_SOURCE_NOT_REGISTERED'})};
}
export function createViewerAppearanceBridge(bot, {now=Date.now}={}) {
  const records=new Map(),listeners=new Set();let epoch=null,disposed=false;
  // Mineflayer can respawn a projection with the same UUID and entity ID. Object
  // identity distinguishes a late unload of the old projection from the new one.
  const boundEntities=new Map();let departed=new WeakSet();
  const stale=row=>now()-row.receivedAt>15000;
  // Declare mcagent:appearance + mcagent:ysm_asset so the Paper/YSM bridge starts pushing player states.
  const register=()=>{
    if(disposed||bot._client?.state!=='play'||typeof bot._client.write!=='function')return;
    try{bot._client.write('custom_payload',{channel:'minecraft:register',data:Buffer.from(APPEARANCE_CHANNEL+'\0mcagent:ysm_asset')});}
    catch{/* Optional display negotiation must not interrupt game entry. */}
  };
  bot.on('login',register);bot.on('spawn',register);register();
  const errors=new Map();
  const assets=createYsmAssetReceiver(bot,{onAsset:bundle=>{emit('appearanceAsset',bundle);for(const row of records.values())if(row.assetSha256===bundle.assetSha256){const bound=binding(row);if(bound)emit('appearanceState',bound);}},onError:(row,reason)=>{errors.set(row.assetSha256,reason);const bound=binding(row);if(bound)emit('appearanceState',bound);}});
  const emit=(name,row)=>{for(const fn of listeners)try{fn(name,row);}catch{listeners.delete(fn);}};
  const motion=createViewerYsmMotion(bot,{now,emit,binding:id=>{for(const row of records.values())if(row.entityId===id)return binding(row);return null;}});
  const reset=()=>{records.clear();boundEntities.clear();departed=new WeakSet();errors.clear();assets.reset();motion.reset();epoch=null;emit('appearanceReset',{schemaVersion:1});};
  function binding(row) {
    if(records.get(row.playerUuid)!==row || row.epoch!==epoch || stale(row))return null;
    const ownUuid=bot._client.uuid??bot.player?.uuid;
    const own=ownUuid?.toLowerCase()===row.playerUuid;
    const entity=own?bot.entity:bot.entities?.[row.entityId];
    const actualUuid=own?ownUuid:entity?.uuid;
    if(!entity || departed.has(entity) || entity.isValid===false || typeof actualUuid!=='string' || actualUuid.toLowerCase()!==row.playerUuid || row.available && entity.id!==row.entityId)return null;
    if(row.available)boundEntities.set(row.playerUuid,entity);
    const {receivedAt,...publicRow}=row;
    const asset=assets.get(row.assetSha256), renderAvailable=row.available===true && asset?.modelId===row.modelId && Object.hasOwn(asset.textures,row.texture);
    return {...publicRow,entityId:entity.id,renderAvailable,renderReason:renderAvailable?null:errors.get(row.assetSha256)??row.webReason??row.reason??'YSM_ASSET_PENDING',completeEntityParityVerified:false};
  }
  function publish(row) {
    const bound=binding(row);if(!bound)return;
    const bundle=assets.get(row.assetSha256);
    if(bundle)emit('appearanceAsset',bundle);
    emit('appearanceState',bound);
    motion.send(bound);
    if(listeners.size)assets.request(row);
  }
  function remove(playerUuid) {
    records.delete(playerUuid);boundEntities.delete(playerUuid);
    emit('appearanceRemove',{schemaVersion:1,playerUuid});
  }
  function payload(packet) {
    const row=parseAppearancePacket(packet);if(!row)return;
    if(epoch!==row.epoch){reset();epoch=row.epoch;}
    if(row.type==='remove'){remove(row.playerUuid);return;}
    if(records.size>=40 && !records.has(row.playerUuid))return;
    // Reuse an ID only from this epoch's preceding state; binding still checks
    // the current connection's native entity UUID before emitting unavailable.
    if(!row.available)row.entityId=records.get(row.playerUuid)?.entityId;
    row.receivedAt=now();
    boundEntities.delete(row.playerUuid);
    records.set(row.playerUuid,row);
    publish(row);
  }
  const tracked=entity=>{
    if(!entity || (entity!==bot.entity && bot.entities?.[entity.id]!==entity))return;
    departed.delete(entity);
    const row=records.get(entity.uuid?.toLowerCase());
    if(!row || row.entityId!==entity.id)return;
    if(stale(row)){remove(row.playerUuid);return;}
    // Re-emit for viewers that subscribed during the gap. Only a new attested
    // packet may refresh receivedAt, never an entity spawn.
    publish(row);
  };
  const gone=entity=>{
    const uuid=entity?.uuid?.toLowerCase(),row=uuid&&records.get(uuid);
    if(!row?.available || row.entityId!==entity.id || boundEntities.get(uuid)!==entity)return;
    const current=bot.entities?.[entity.id];
    if(current && current!==entity)return;
    if(stale(row)){remove(uuid);return;}
    boundEntities.delete(uuid);
    departed.add(entity);
    emit('appearanceRemove',{schemaVersion:1,playerUuid:uuid,transient:true,epoch:row.epoch,entityId:row.entityId});
  };
  bot._client.on('custom_payload',payload);bot.on('entitySpawn',tracked);bot.on('entityGone',gone);
  bot.on('login',reset);bot.on('respawn',reset);bot.on('end',reset);
  const expire=()=>{for(const [uuid,row] of records)if(stale(row))remove(uuid);};
  const timer=setInterval(expire,1000);timer.unref?.();
  const snapshot=()=>{expire();return Array.from(records.values()).map(binding).filter(Boolean);};
  return {snapshot,subscribeSocket(socket){
    if(disposed)throw Error('viewer_appearance_disposed');
    const sentAssets=new Set();
    const fn=(name,row)=>{
      if(name==='appearanceReset'){sentAssets.clear();socket.emit(name,row);return;}
      if(name==='appearanceAsset'){
        const sha=typeof row?.assetSha256==='string'?row.assetSha256:'';
        if(sha && sentAssets.has(sha))return;
        if(sha)sentAssets.add(sha);
      }
      socket.emit(name,row);
    };
    listeners.add(fn);
    fn('appearanceReset',{schemaVersion:1});for(const row of snapshot()){const bundle=assets.get(row.assetSha256);if(bundle)fn('appearanceAsset',bundle);fn('appearanceState',row);motion.send(row);assets.request(row);}
    return()=>listeners.delete(fn);
  },dispose(){if(disposed)return;disposed=true;assets.dispose();motion.dispose();clearInterval(timer);bot._client.off('custom_payload',payload);bot.off('entitySpawn',tracked);bot.off('entityGone',gone);bot.off('login',reset);bot.off('login',register);bot.off('spawn',register);bot.off('respawn',reset);bot.off('end',reset);records.clear();boundEntities.clear();listeners.clear();}};
}
