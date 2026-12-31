import * as THREE from 'three';
import {isCompanionCarrier} from './local-companion.js';
import {observedHandUse} from './observed-hand-use.js';
import {verifiedBodyState} from './avatar-motion.js';
import {batchStaticYsmBones} from './ysm-bone-batch.js';
import {createNativeBedrockModel} from '../native-viewer/native-entity-model-bedrock.js';
import {PaperYsmAnimation} from './paper-ysm-animation.js';
import {PaperYsmHeldItems} from './paper-ysm-items.js';
import {applyRescuePose,proneBodyOffset,relaxRestTail,supportsRescuePose} from './paper-ysm-rest-pose.js';
import {createPaperSkinActor} from './paper-skin.js';
import {matchesPaperYsmProfile} from './ysm-profile.js';
export {applyPaperYsmAnimation} from './paper-ysm-animation.js';

// The vehicle renderer places the *entity* as if its hip were 12 skin pixels
// above its feet. Authored rigs can both scale the body and lower their pelvis
// inside a boat clip. Align the animated hips in entity space once per pose.
export function alignBoatHips(model,root) {
  const left=model.bones.get('LeftLeg'),right=model.bones.get('RightLeg');
  if(!left||!right)return null;
  const mid=left.getWorldPosition(root.position.clone()).lerp(right.getWorldPosition(root.position.clone()),.5);
  root.parent?.worldToLocal(mid);
  if(!Number.isFinite(mid.y))return null;
  const lift=12/16-mid.y;
  root.position.y+=lift;
  return {source:'animated_hips',lift};
}

/** Describe the received state; missing assignment is not a failed asset download. */
export function paperYsmAvailabilityText(row) {
  if(row?.available===false){
    if(row.stateStatus==='awaiting_model_state'||row.stateStatus==='awaiting_initial_poll')return row.workerConnected===true?'模型服务已连接，等待当前角色的 YSM 模型状态':'等待模型服务返回当前角色的 YSM 模型状态';
    if(row.stateStatus==='worker_offline'||row.workerConnected===false)return 'YSM 模型服务暂未连接';
    if(row.stateStatus==='unsupported')return '当前角色的 YSM 模型状态暂未支持';
    return '服务器尚未提供当前角色的可用 YSM 外观';
  }
  if(row?.available&&!row.renderAvailable){
    if(row.renderReason==='YSM_ENCRYPTED_SOURCE_REQUIRED'||row.webReason==='YSM_ENCRYPTED_SOURCE_REQUIRED')return '原生 YSM 模型已确认；网页需作者提供可公开的模型资源';
    return row.renderReason==='YSM_ASSET_PENDING'?'等待原始 YSM 模型资源':'当前角色的原始 YSM 模型资源暂不可用';
  }
  return '';
}

const json=(bundle,path)=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(bundle.files[path].base64),c=>c.charCodeAt(0))));
/** Visible animated head only: bind-pose bounds may include folded props. */
function paperYsmHeadBounds(model,root) {
  const head=model.bones.get('Head')??model.bones.get('head');if(!head)return null;
  root.updateWorldMatrix(true,true);
  const bounds=new THREE.Box3(),part=new THREE.Box3(),scale=new THREE.Vector3();
  head.traverseVisible(mesh=>{
    if(!mesh.isMesh)return;scale.setFromMatrixScale(mesh.matrixWorld);
    if(![scale.x,scale.y,scale.z].every(n=>Number.isFinite(n)&&Math.abs(n)>=.001))return;
    if(!mesh.geometry.boundingBox)mesh.geometry.computeBoundingBox();part.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);bounds.union(part);
  });
  return bounds.isEmpty()?null:bounds;
}
export function paperYsmHeadAnchor(model,root) {
  const bounds=paperYsmHeadBounds(model,root);if(!bounds)return null;
  const point=bounds.getCenter(new THREE.Vector3());point.y=bounds.max.y+.22;return point;
}
export async function createPaperYsmActor(bundle,textureId,{itemModels={},loadTexture}={}) {
  if(bundle?.format==='minecraft-skin-original')return createPaperSkinActor(bundle,textureId,{loadTexture});
  const definition=json(bundle,'ysm.json'),geometry=json(bundle,bundle.model),animation=json(bundle,bundle.animation);
  const file=bundle.files[bundle.textures[textureId]];if(!file)throw Error('YSM_TEXTURE_UNAVAILABLE');
  if(definition.spec!==2 || definition.properties?.free!==true)throw Error('YSM_DEFINITION_UNSUPPORTED');
  const extra=kind=>{const path=bundle.animations?.[kind]??definition.files?.player?.animation?.[kind];return path&&bundle.files[path]?json(bundle,path):null;};
  return createRigActor({bundle,textureId,geometry,animation,file,properties:definition.properties,
    arm:extra('arm'),extraAnimation:extra('extra'),controllers:definition.files?.player?.animation_controllers,itemModels,loadTexture});
}

function createLocalRigActor(rig,itemModels) {
  // Use the author's motion and held-item clips. Optional parallel controllers
  // depend on native player-init variables; a fixed local pose selects variants.
  const animation={...rig.main,animations:Object.fromEntries(Object.entries(rig.main.animations)
    .filter(([name])=>!/^(?:pre_)?parallel\d+$/.test(name)))};
  return createRigActor({bundle:{modelId:rig.id,assetSha256:rig.digest,sourceSha256:rig.sourceSha256},
    textureId:rig.texture,geometry:rig.geometry,animation,file:{base64:rig.png},properties:rig.properties,
    arm:rig.arm,extraAnimation:null,itemModels,pose:rig});
}

async function createRigActor({bundle,textureId,geometry,animation,file,properties,arm,extraAnimation,controllers,itemModels,loadTexture,pose}) {
  const bounded=value=>{if(typeof value==='number' && (!Number.isFinite(value)||Math.abs(value)>65536))throw Error('YSM_GEOMETRY_VALUE_BUDGET');if(value && typeof value==='object')for(const child of Object.values(value))bounded(child);};
  bounded(geometry);
  const texture=await (loadTexture??(url=>new THREE.TextureLoader().loadAsync(url)))('data:image/png;base64,'+file.base64);
  let material,model,batch;
  try {
    texture.flipY=true;texture.colorSpace=THREE.SRGBColorSpace;texture.magFilter=THREE.NearestFilter;texture.minFilter=THREE.NearestFilter;texture.generateMipmaps=false;texture.needsUpdate=true;
    material=new THREE.MeshLambertMaterial({map:texture,side:THREE.DoubleSide,alphaTest:.1});
    model=createNativeBedrockModel(geometry,material,{maxBones:512,maxCubesPerBone:256,maxCubes:2048,allowNegativeSizes:true});
    // An authored bind pose can contain every optional prop (chairs, parasols,
    // alternate arms). It is not a player's idle state. Keep geometry hidden
    // until the original animation layers have been evaluated from real state.
    model.root.visible=false;
    if(model.cubeCount>2048)throw Error('YSM_GEOMETRY_BUDGET');
    const hidden=(pose?.hidden??[]).map(name=>model.bones.get(name));
    const scaled=Object.entries(pose?.scales??{}).map(([name,value])=>[model.bones.get(name),value]);
    if(hidden.some(b=>!b)||scaled.some(([b])=>!b))throw Error('LOCAL_RIG_POSE');
    batch=batchStaticYsmBones(model,material,[animation,arm,extraAnimation],['LeftArm','LeftForeArm','LeftHand','RightArm','RightForeArm','RightHand',
      ...hidden.map(b=>b.name),...scaled.map(([b])=>b.name)]);
    const root=new THREE.Group(),orientation=new THREE.Group(),content=new THREE.Group();
    root.name='paper-ysm-player';
    root.add(orientation);orientation.add(content);orientation.scale.set(-1,-1,1);orientation.position.y=Math.fround(.01);content.position.y=-1.5;content.add(model.root);
    // YSM2.4.1's documented omitted-property default is .7, not one.
    const width=properties?.width_scale??.7,height=properties?.height_scale??.7;
    if(![width,height].every(n=>Number.isFinite(n)&&n>0&&n<=4))throw Error('YSM_SCALE_UNSUPPORTED');root.scale.set(width,height,width);
    const animationController=new PaperYsmAnimation(model,animation,{arm,extra:extraAnimation,controllers:controllers??[]});
    const held=new PaperYsmHeldItems(model,itemModels);
    let proneOffset=null;
    let presentationSignature = '';
    const box=new THREE.Box3().setFromObject(root),size=box.getSize(new THREE.Vector3());
    return {root,model,assetInfo:{modelId:bundle.modelId,assetSha256:bundle.assetSha256,sourceSha256:bundle.sourceSha256,texture:textureId,bones:model.bones.size,cubes:model.cubeCount,faces:model.faceCount,scale:{width,height},bindSizeBlocks:size.toArray(),completeEntityParityVerified:false},
      setPresentation(policy) {
        if (!policy) return;
        const locked = pose?.pixelSampling === true;
        const smooth = !locked && policy.avatarSampling === 'smooth', anisotropy = locked ? 1 : Math.max(1, Math.min(8, Number(policy.anisotropy) || 1)), shadows = policy.shadows === true;
        const signature = `${smooth}:${anisotropy}:${shadows}`;
        if (presentationSignature === signature) return;
        presentationSignature = signature;
        // Sampling changes only: original PNG, UVs, bones and proportions stay intact.
        // Keep magnified atlas texels crisp: linear sampling bleeds unused dark
        // texels across narrow authored UV islands and looks like a black outline.
        texture.magFilter = THREE.NearestFilter;
        texture.minFilter = smooth ? THREE.NearestMipmapLinearFilter : THREE.NearestFilter;
        texture.generateMipmaps = smooth; texture.anisotropy = anisotropy; texture.needsUpdate = true;
        model.root.traverse(part => { if (part.isMesh) { part.castShadow = shadows; part.receiveShadow = shadows; } });
      },
      animate(state,now) {
        model.root.visible=false;
        this.animationState=animationController.apply(state,now);this.animationReason=this.animationState.errors[0]??null;
        for(const bone of hidden)bone.visible=false;
        for(const [bone,value] of scaled)bone.scale.setScalar(value);
        // Individual unsupported clips retain their existing diagnostics; an
        // otherwise valid static model need not disappear (e.g. no idle clip).
        model.root.visible=true;
        const downed=this.animationState.base==='downed';
        const sleeping=this.animationState.base==='sleep';
        // A presentation pose only: no collision, server position or inventory changes.
        // Living-entity sleep composes bed yaw, a sideways roll, then local
        // Y=270 degrees. Omitting the last rotation turns authored sleep face-down.
        const bedYaw=({south:Math.PI/2,west:0,north:-Math.PI/2,east:Math.PI})[state.motion?.sleepState?.bedFacing];
        const supportedRescue=downed&&supportsRescuePose(model)&&!animation.animations?.downed;
        const legacyDowned=downed&&!supportedRescue&&!animation.animations?.downed;
        root.rotation.set(legacyDowned?Math.PI/2:0,
          sleeping&&Number.isFinite(bedYaw)?bedYaw-(state.renderedYaw??0):0,sleeping?Math.PI/2:0,'YXZ');
        if(sleeping)root.rotateY(3*Math.PI/2);
        root.position.set(0,0,0);
        const bed=state.motion?.sleepState?.bedPosition;
        if(sleeping && Number.isFinite(bedYaw) && bed && [bed.x,bed.y,bed.z].every(Number.isFinite)) {
          const bounds=paperYsmHeadBounds(model,root);
          if(bounds){
            // Anchor the authored head over the confirmed head-half mattress.
            // Both points are converted to parent space; entity interpolation
            // or a different character scale must not slide the sleeper off-bed.
            const from=bounds.getCenter(new THREE.Vector3());from.y=bounds.min.y;
            const to=new THREE.Vector3(bed.x+.5,bed.y+9/16+.01,bed.z+.5);
            root.parent?.worldToLocal(from);root.parent?.worldToLocal(to);
            root.position.add(to.sub(from));
          }
        }
        this.animationState.presentation={};
        if(state.motion?.riding===true && /(?:^|:|_)(?:boat|raft)$/.test(state.motion.vehicleType??'')
          && this.animationState.canAct && !sleeping && this.animationState.base!=='death'){
          this.animationState.presentation.seat=alignBoatHips(model,root);
        }
        if(supportedRescue)this.animationState.presentation.rescue=applyRescuePose(model,root);
        else if(downed)this.animationState.presentation.rescue=animation.animations?.downed?
          {available:true,source:'original-clip',id:'downed'}:{available:false,reason:'articulated_humanoid_rig_unavailable',fallback:'legacy_downed_rotation'};
        if(sleeping||supportedRescue){
          const surface=sleeping&&bed?bed.y+9/16:this.animationState.presentation.rescue?.floorY;
          this.animationState.presentation.tail=relaxRestTail(model,root,surface);
        }
        this.animationIssues??=new Set();
        const activeErrors=new Set(this.animationState.errors);
        for(const issue of [...this.animationIssues]){
          if(issue.startsWith('YSM_MOLANG_INPUT_UNAVAILABLE:')&&!activeErrors.has(issue))this.animationIssues.delete(issue);
        }
        for(const reason of activeErrors)if(this.animationIssues.size<16)this.animationIssues.add(reason);
        held.apply(sleeping||downed?[]:state.motion?.equipment??state.equipment,state.motion?.mainArm??'right');this.heldState=held.stats();
        if(legacyDowned)root.position.copy(proneOffset??=proneBodyOffset(root));
        else proneOffset=null;
      },
      headAnchor(){return paperYsmHeadAnchor(model,root);},
      dispose(){held.dispose();model.dispose();batch.dispose();material.dispose();texture.dispose();root.removeFromParent();root.clear();}};
  } catch(error){batch?.dispose();model?.dispose();material?.dispose();texture.dispose();throw error;}
}

/** Mounted only onto a currently tracked vanilla player entity with the same UUID. */
export class PaperYsmPlayers {
  constructor({entity,rendered,itemModels={},createActor=createPaperYsmActor,localCompanion=null,presentation=()=>null,performance=()=>null,ownerUuid=()=>null}={}){this.entity=entity;this.rendered=rendered;this.itemModels=itemModels;this.createActor=createActor;this.presentation=presentation;this.performance=performance;this.ownerUuid=ownerUuid;this.nametags=new WeakMap();this.motions=new Map();this.fallback=new Map();this.states=new Map();this.assets=new Map();this.assetSizes=new Map();this.assetBytes=0;this.actors=new Map();this.pending=new Map();this.failures=new Map();this.sequence=0;this.overrides=new Map();this.selectionNotices=new Map();
    this.localCompanion=localCompanion;
    this.parked=new Map();this.waiting=new Map();this.resumes=0;
  }
  asset(bundle,{maxBytes=8*1024*1024}={}){if(bundle?.schemaVersion!==1||!['ysm-bedrock-original','minecraft-skin-original'].includes(bundle.format)||!bundle.assetSha256)return;
    if(this.assets.has(bundle.assetSha256))return;
    const size=Object.values(bundle.files??{}).reduce((n,f)=>n+(f.base64?.length??0),0);if(size>Math.min(16*1024*1024,maxBytes))return;
    while(this.assets.size>=32 || this.assetBytes+size>32*1024*1024){const key=this.assets.keys().next().value;this.assetBytes-=this.assetSizes.get(key);this.assetSizes.delete(key);this.assets.delete(key);
      for(const [uuid,choice]of this.overrides)if(choice.assetSha256===key){this.overrides.delete(uuid);this.unmount(uuid);this.selectionNotices.set(uuid,'所选资源已过期；已恢复服务器外观');}}
    this.assets.set(bundle.assetSha256,bundle);this.assetSizes.set(bundle.assetSha256,size);this.assetBytes+=size;}
  state(row){if(row?.schemaVersion!==1||!['freesia_worker','ysm_native_backend'].includes(row.source)||row.source==='ysm_native_backend'&&!matchesPaperYsmProfile(row)||typeof row.playerUuid!=='string')return;
    const previous=this.states.get(row.playerUuid);
    if(previous && (previous.source==='local_companion_projection'||previous.epoch!==row.epoch))this.remove(row.playerUuid);
    else if(previous && previous.entityId!==row.entityId)this.leaveView(previous);
    else if(previous && !this.overrides.has(row.playerUuid) && (previous.assetSha256!==row.assetSha256||previous.texture!==row.texture||!row.available||
      (this.localCompanion && (previous.mandatory!==row.mandatory||previous.modelId!==row.modelId||previous.source!==row.source||!row.renderAvailable))))this.unmount(row.playerUuid);
    if(this.states.size<40||this.states.has(row.playerUuid))this.states.set(row.playerUuid,row);}
  // Presentation only. An actual server state, even an unavailable one, wins.
  projectCompanion(entity) {
    const pin=this.localCompanion?.projection?.(entity);
    if(!pin)return false;
    const uuid=entity.uuid.toLowerCase(), previous=this.states.get(uuid);
    if(uuid===this.ownerUuid()?.toLowerCase() || this.overrides.has(uuid))return false;
    if(previous) {
      if(previous.source!=='local_companion_projection'||previous.entityId===entity.id)return false;
      // Reattach the same verified rig to the new carrier on the next draw.
      // No model or motion may stay bound to the released numeric entity ID.
      this.park(uuid);
      this.remove(uuid,true);
    }
    if(this.states.size>=40)return false;
    this.states.set(uuid,{source:'local_companion_projection',playerUuid:uuid,entityId:entity.id,
      available:true,renderAvailable:true,assetSha256:pin.digest,load:pin.load});
    return true;
  }
  projectionBound(row,entity) {
    return isCompanionCarrier(entity) && entity.uuid.toLowerCase()===row.playerUuid && entity.id===row.entityId &&
      row.playerUuid!==this.ownerUuid()?.toLowerCase();
  }
  // A locally configured Web model needs a real tracked body, not a fabricated
  // Freesia assignment. No packet, server model ID or authorisation is invented.
  localEntity(entity,epoch){
    const uuid=entity?.uuid?.toLowerCase();
    if(entity?.isSelf!==true||typeof uuid!=='string'||!Number.isSafeInteger(entity.id)||this.entity(entity.id)?.uuid?.toLowerCase()!==uuid)return false;
    const previous=this.states.get(uuid);
    if(previous?.entityId===entity.id)return true;
    if(previous)this.remove(uuid);
    this.states.set(uuid,{schemaVersion:1,source:'same_connection_entity',playerUuid:uuid,entityId:entity.id,epoch,
      available:false,renderAvailable:false,reason:'YSM_SERVER_STATE_UNAVAILABLE'});return true;
  }
  choices(){
    const choices=[{id:'server',label:'跟随服务器'},{id:'skin',label:'原版玩家皮肤（Web）'}];
    for(const bundle of this.assets.values())for(const [texture,path]of Object.entries(bundle.textures??{})) {
      if(!bundle.files?.[path] || bundle.format==='ysm-bedrock-original'&&(!bundle.files?.[bundle.model] || !bundle.files?.['ysm.json']))continue;
      const label=bundle.source==='browser_upload'?`${bundle.displayLabel} · ${texture==='slim'?'细臂':'宽臂'}（上传皮肤 · Web）`:bundle.source==='plugin_bundled'?`${bundle.displayLabel??bundle.modelId} · ${texture}（Web 原模型）`:`${bundle.modelId} · ${texture}`;
      choices.push({id:`ysm:${bundle.assetSha256}:${encodeURIComponent(texture)}`,label,assetSha256:bundle.assetSha256,modelId:bundle.modelId,texture});
    }
    return choices;
  }
  select(uuid,id){
    const row=this.states.get(uuid),choice=this.choices().find(choice=>choice.id===id);
    if(!row || !choice || this.entity(row.entityId)?.uuid?.toLowerCase()!==uuid)return false;
    this.unmount(uuid);this.selectionNotices.delete(uuid);
    if(id==='server')this.overrides.delete(uuid);else this.overrides.set(uuid,choice);
    return true;
  }
  resetSelection(uuid){this.unmount(uuid);this.overrides.delete(uuid);this.selectionNotices.delete(uuid);}
  effective(row){
    if(!row)return null;
    const choice=this.overrides.get(row.playerUuid);
    if(!choice)return row;
    if(choice.id==='skin')return {...row,available:false,renderAvailable:false,selectionSource:'web_viewer_override'};
    return {...row,available:true,renderAvailable:true,modelId:choice.modelId,assetSha256:choice.assetSha256,texture:choice.texture,selectionSource:'web_viewer_override'};
  }
  selection(uuid){
    const row=this.states.get(uuid),choice=this.overrides.get(uuid),actor=this.actors.get(uuid)?.actor;
    const available=!!row && this.entity(row.entityId)?.uuid?.toLowerCase()===uuid;
    let status=!available?'等待当前观战玩家':choice?.id==='skin'?'Web 显示原版玩家皮肤':choice?'Web 外观替换':'跟随服务器外观';
    const error=this.failures.get(uuid);
    if(error)status+=` · 渲染失败：${error}`;
    else if(this.pending.has(uuid))status+=' · 模型载入中';
    else if(actor)status+=` · ${actor.assetInfo.modelId} / ${actor.assetInfo.texture}${actor.animationIssues?.size?' · 动作兼容提示（详情如下）':''}`;
    else if(!choice){const message=paperYsmAvailabilityText(row);if(message)status+=' · '+message;}
    if(choice&&choice.id!=='skin'&&row?.available===false)status+=' · 服务器模型尚未同步';
    return {available,selected:choice?.id??'server',choices:this.choices(),status:this.selectionNotices.get(uuid)??status,animationIssues:[...(actor?.animationIssues??[])]};
  }
  motion(row,now=performance.now()) {
    const state=this.states.get(row?.playerUuid),previous=this.motions.get(row?.playerUuid);
    if(!state || row.schemaVersion!==1 || row.source!=='same_connection_java_protocol' || state.epoch!==row.epoch || state.entityId!==row.entityId || !Number.isSafeInteger(row.sequence) || previous && previous.row.sequence>=row.sequence || !Number.isFinite(row.horizontalSpeed) || row.horizontalSpeed<0 || row.horizontalSpeed>30)return;
    this.motions.set(row.playerUuid,{row,at:now});
  }
  syncBodyState(uuid,entity,local) {
    const binding=this.states.get(uuid);
    if(!binding || binding.entityId!==entity.id || entity.uuid?.toLowerCase()!==uuid)return;
    const state=verifiedBodyState(entity.bodyState);
    if(!state)return;
    const prior=local.bodyState;
    if(prior?.epoch===binding.epoch && prior.entityId===entity.id &&
       prior.canAct===state.canAct && prior.pose===state.pose)return;
    if(!state.canAct || prior?.canAct===false) {
      delete local.swing;
      this.motions.delete(uuid);
      local.speed=0;
    }
    local.bodyState={...state,epoch:binding.epoch,entityId:entity.id};
  }
  /** Own-body physics already travels with avatarState. It is not a remote
   * player's inferred pose, water-depth guess, or a change to game physics. */
  bodyMotion(row,now=performance.now()) {
    const entity=row?.entity,uuid=entity?.uuid?.toLowerCase(),binding=this.states.get(uuid);
    if(!binding || binding.entityId!==entity.id || this.entity(entity.id)?.uuid?.toLowerCase()!==uuid)return;
    const local=this.fallback.get(uuid)??{};
    this.syncBodyState(uuid,entity,local);
    if(typeof entity.sleepState?.sleeping==='boolean') {
      if(local.sleepState?.sleeping!==entity.sleepState.sleeping){delete local.swing;this.motions.delete(uuid);}
      local.sleepState={...entity.sleepState,epoch:binding.epoch,entityId:entity.id};
    }
    local.body={at:now,epoch:binding.epoch,entityId:entity.id,
      handUse:observedHandUse(entity,row),
      ...(typeof row.inWater==='boolean'?{inWater:row.inWater}:{}),
      ...(typeof row.onGround==='boolean'?{onGround:row.onGround}:{})};
    // avatarState's Mineflayer velocity is blocks/tick; YSM documents m/s.
    if(Number.isFinite(row.verticalSpeed))local.body.verticalSpeed=row.verticalSpeed*20;
    if(Number.isFinite(row.horizontalSpeed)&&row.horizontalSpeed>=0)local.body.horizontalSpeed=row.horizontalSpeed*20;
    for(const key of ['sprinting','sneaking'])if(typeof row[key]==='boolean')local.body[key]=row[key];
    for(const key of ['health','maxHealth'])if(Number.isFinite(row[key]))local.body[key]=row[key];
    this.fallback.set(uuid,local);
  }
  action(event,now=performance.now()) {
    if(!event || event.animation!=='oneSwing')return;
    for(const [uuid,row]of this.states)if(String(row.entityId)===String(event.id)) {
      if(this.fallback.get(uuid)?.bodyState?.canAct===false)return;
      if (event.uuid && event.uuid !== uuid) return;
      const prior=this.fallback.get(uuid)??{};
      // Native oneSwing and a companion hit may describe the same swing.
      if (prior.swing && now-prior.swing.at < 180 && (event.uuid || prior.swing.companion)) return;
      prior.swing={hand:event.hand==='left'?'offhand':'mainhand',sequence:++this.sequence,at:now,
        ...(event.uuid ? {companion:true} : {})};
      this.fallback.set(uuid,prior);
    }
  }
  motionFor(uuid,entity,now) {
    const local=this.fallback.get(uuid)??{},pos=entity.pos??entity.position;
    // Remote bodies travel on entity updates, without an avatarState event.
    // Sample the bound entity even if its model loaded after the last packet.
    this.syncBodyState(uuid,entity,local);
    const latest=this.motions.get(uuid);
    if(pos && local.position && now>local.at) {
      const d=Math.hypot(pos.x-local.position.x,pos.z-local.position.z);
      // Measure between changed network samples, not the preceding render
      // frame: a 100 ms sample rendered at 60 Hz otherwise spikes 6-fold.
      if(d>0){local.speed=d<3?Math.min(30,d*1000/Math.max(1,now-(local.movedAt??local.at))):0;local.movedAt=now;}
    }
    if(!local.movedAt || now-local.movedAt>250)local.speed=0;
    local.position=pos?{...pos}:null;local.at=now;this.fallback.set(uuid,local);
    const motion=latest && now-latest.at<2000?{...latest.row}:{horizontalSpeed:local.speed,equipment:entity.equipment,crouching:!!(Number(entity.metadata?.[0])&2),sprinting:!!(Number(entity.metadata?.[0])&8),pose:entity.metadata?.[6],headPitchDegrees:-(entity.pitch??0)*180/Math.PI};
    if (!latest || now-latest.at>=2000) Object.assign(motion,observedHandUse(entity));
    // Mount links outlive velocity samples. A fresh dismount also wins over
    // a delayed motion packet from before the passenger left the vehicle.
    if(typeof entity.riding==='boolean') {
      motion.riding=entity.riding;
      motion.vehicleType=entity.riding?entity.vehicleType:null;
    }
    if(local.body && now-local.body.at<600 && local.body.entityId===entity.id && local.body.epoch===this.states.get(uuid)?.epoch) {
      for(const key of ['inWater','onGround'])if(typeof local.body[key]==='boolean')motion[key]=local.body[key];
      for(const key of ['verticalSpeed','health','maxHealth'])if(Number.isFinite(local.body[key]))motion[key]=local.body[key];
      if(Number.isFinite(local.body.horizontalSpeed))motion.horizontalSpeed=local.body.horizontalSpeed;
      if(typeof local.body.sprinting==='boolean')motion.sprinting=local.body.sprinting;
      if(typeof local.body.sneaking==='boolean')motion.crouching=local.body.sneaking;
      motion.waterSource='same_connection_body';
      Object.assign(motion,local.body.handUse);
    }
    if(latest?.row.swing)motion.swing={...latest.row.swing,ageSeconds:latest.row.swing.ageSeconds+(now-latest.at)/1000};
    if(latest?.row.hurt)motion.hurt={...latest.row.hurt,ageSeconds:latest.row.hurt.ageSeconds+(now-latest.at)/1000};
    // Legacy host action events cover the owner's locally initiated swing.
    if(local.swing && (!motion.swing || motion.swing.ageSeconds>2))motion.swing={...local.swing,ageSeconds:(now-local.swing.at)/1000};
    // Unlike a velocity sample, an authoritative restriction must not time out.
    delete motion.bodyState;
    if(local.bodyState && local.bodyState.entityId===entity.id && local.bodyState.epoch===this.states.get(uuid)?.epoch && entity.uuid?.toLowerCase()===uuid) {
      motion.bodyState=local.bodyState;
      if(!local.bodyState.canAct){motion.horizontalSpeed=0;motion.usingItem=false;motion.riding=false;delete motion.swing;delete motion.hurt;}
    }
    if(local.sleepState && local.sleepState.entityId===entity.id && local.sleepState.epoch===this.states.get(uuid)?.epoch) {
      motion.sleepState=local.sleepState;
      if(local.sleepState.sleeping){motion.pose='sleeping';motion.horizontalSpeed=0;motion.usingItem=false;delete motion.swing;delete motion.hurt;}
      else if(motion.pose==='sleeping'||motion.pose===2)motion.pose='standing';
    }
    return motion;
  }
  restore(entry, keep = false) {
    if (keep) entry.actor.root.removeFromParent();
    else entry.actor.dispose();
    for (const [child, visible] of entry.hidden) child.visible = visible;
    entry.rendered.traverse(part => {
      const position = this.nametags.get(part);
      if (position) { part.position.copy(position); this.nametags.delete(part); }
    });
  }
  releaseWaiting(uuid) {
    const wait = this.waiting.get(uuid);
    if (!wait) return;
    for (const [child, visible] of wait.hidden) child.visible = visible;
    this.waiting.delete(uuid);
  }
  // A returning projection can precede its appearance packet. Hold the
  // native body very briefly; the model never binds without a fresh state.
  waitForSkin(uuid, rendered, now) {
    let wait = this.waiting.get(uuid);
    if (wait?.rendered !== rendered) {
      this.releaseWaiting(uuid);
      wait = {rendered, until: now + 1200, hidden: new Map()};
      this.waiting.set(uuid, wait);
    }
    if (now >= wait.until || this.failures.has(uuid)) {
      for (const [child, visible] of wait.hidden) child.visible = visible;
      wait.hidden.clear();
    } else this.hideVanilla(rendered, null, wait.hidden, null, this.states.get(uuid)?.source==='local_companion_projection');
  }
  dropParked(uuid) {
    const entry = this.parked.get(uuid);
    entry?.actor.dispose();
    this.parked.delete(uuid);
    this.releaseWaiting(uuid);
  }
  park(uuid) {
    const entry = this.actors.get(uuid);
    if (!entry) return;
    this.dropParked(uuid);
    this.restore(entry, true);
    this.actors.delete(uuid);
    if (this.parked.size >= 4) this.dropParked(this.parked.keys().next().value);
    this.parked.set(uuid, {actor: entry.actor, row: entry.row, until: performance.now() + 16000});
  }
  leaveView(event) {
    const uuid = event.playerUuid, current = this.states.get(uuid);
    if (!current || current.epoch !== event.epoch || current.entityId !== event.entityId) return;
    this.park(uuid);
    this.remove(uuid, true);
  }
  bind(uuid, row, actor, rendered) {
    this.releaseWaiting(uuid);
    const hidden = new Map();
    this.hideVanilla(rendered, actor.root, hidden, null, row.source==='local_companion_projection');
    rendered.add(actor.root);
    const entity=this.entity(row.entityId);
    if(verifiedBodyState(entity?.bodyState)?.canAct===false || actor.animationState?.base==='downed') {
      const now=performance.now();
      actor.animate({...row,renderedYaw:rendered.rotation.y,pitch:entity.pitch,motion:this.motionFor(uuid,entity,now)},now);
    }
    this.actors.set(uuid, {actor, rendered, hidden, row});
  }
  rebind(uuid, row, rendered) {
    const cached = this.parked.get(uuid);
    if (!cached) return;
    if (cached.until <= performance.now() || !row.available ||
        ['epoch','assetSha256','texture','modelId','selectionSource','source','mandatory'].some(k => cached.row[k] !== row[k])) {
      this.dropParked(uuid);
      return;
    }
    if (!row.renderAvailable) return;
    this.parked.delete(uuid);
    this.bind(uuid, row, cached.actor, rendered);
    this.resumes++;
  }
  /** Revalidate binding after native updates but before every draw. */
  syncNativeVisibility() {
    const now = performance.now();
    let resets = 0;
    for (const [uuid, observed] of this.states) {
      const state = this.effective(observed);
      const entity = this.entity(state.entityId);
      if(observed.source==='local_companion_projection' && !this.projectionBound(observed,entity)){this.remove(uuid);continue;}
      const owner = entity?.uuid?.toLowerCase();
      if (owner && owner !== uuid) { this.unmount(uuid); continue; }
      const valid = state.available && owner === uuid;
      const rendered = valid ? this.rendered(state.entityId) : null;
      let current = this.actors.get(uuid);
      if (current && (current.rendered !== rendered || current.actor.root.parent !== rendered)) {
        this.park(uuid);
        current = null;
      }
      if (!rendered) { this.releaseWaiting(uuid); continue; }
      if (!current) {
        this.rebind(uuid, state, rendered);
        current = this.actors.get(uuid);
        if (!current) { this.waitForSkin(uuid, rendered, now); continue; }
      }
      if (rendered.children.some(child => child !== current.actor.root &&
        (child.name === 'mesh' ? child.children.some(part => part.name !== 'nametag' && part.visible)
          : child.name.startsWith('geometry_armor_') && child.visible))) resets++;
      this.hideVanilla(rendered, current.actor.root, current.hidden, null, state.source==='local_companion_projection');
    }
    for (const [uuid, cached] of this.parked) {
      if (cached.until <= now) { this.dropParked(uuid); continue; }
      if (this.states.has(uuid)) continue;
      const id = cached.row.entityId;
      const owner = this.entity(id)?.uuid?.toLowerCase();
      if (owner && owner !== uuid) { this.dropParked(uuid); continue; }
      const rendered = owner === uuid && this.rendered(id);
      if (rendered) this.waitForSkin(uuid, rendered, now);
      else this.releaseWaiting(uuid);
    }
    return resets;
  }
  unmount(uuid, keep = false) {
    this.releaseWaiting(uuid);
    if (!keep) this.dropParked(uuid);
    const actor = this.actors.get(uuid);
    if (actor) { this.restore(actor); this.actors.delete(uuid); }
    this.pending.delete(uuid); this.failures.delete(uuid);
  }
  remove(uuid, keep = false) {
    this.unmount(uuid, keep);
    this.states.delete(uuid); this.motions.delete(uuid); this.fallback.delete(uuid);
    this.overrides.delete(uuid); this.selectionNotices.delete(uuid);
  }
  clear() {
    for (const uuid of this.states.keys()) this.remove(uuid);
    for (const uuid of this.parked.keys()) this.dropParked(uuid);
    this.assets.clear(); this.assetSizes.clear(); this.assetBytes=0; this.sequence++;
  }
  tick(now) {
    const performanceState=this.performance();
    const owner=performanceState?this.ownerUuid()?.toLowerCase():null;
    for(const [uuid,observed]of this.states) {
      const row=this.effective(observed);
      const entity=this.entity(row.entityId),rendered=this.rendered(row.entityId),bound=entity?.uuid?.toLowerCase()===uuid && rendered;
      const projected=observed.source==='local_companion_projection';
      if(projected && !this.projectionBound(observed,entity)){this.remove(uuid);continue;}
      const mounted=this.actors.get(uuid);
      if (entity?.uuid && entity.uuid.toLowerCase() !== uuid) { this.unmount(uuid); continue; }
      if (mounted && (!bound || mounted.rendered !== rendered || mounted.actor.root.parent !== rendered)) this.park(uuid);
      if(!bound || !row.available)continue;
      this.rebind(uuid, row, rendered);
      const current=this.actors.get(uuid);
      if(current){
        current.actor.setPresentation?.(this.presentation());
        current.actor.root.visible=!entity.metadata?.[0] || (entity.metadata[0]&32)===0;
        const motion=this.motionFor(uuid,entity,now);
        // The seat follows the rendered hull. Use the renderer's absolute look
        // sample, never the hidden vanilla head bone: other RAF passes reset it
        // between draws. Match the vanilla boat clamp after wrapping at north.
        const seat=rendered.userData?._passengerVehicleId ?? rendered.userData?._boatPassengerVehicleId;
        const look=rendered.userData?._networkHeadYaw;
        if(motion.riding && rendered.userData?._remoteBoatRotationApplied && seat!=null &&
          (entity.vehicleId==null || String(entity.vehicleId)===String(seat)) && Number.isFinite(look)){
          const hull=this.rendered(Number(seat))?.rotation?.y;
          if(Number.isFinite(hull)){
            const delta=look-hull;
            motion.headYawDegrees=Math.max(-105,Math.min(105,Math.atan2(Math.sin(delta),Math.cos(delta))*180/Math.PI));
          }
        }
        current.actor.animate({...row,renderedYaw:rendered.rotation.y,pitch:entity.pitch,equipment:entity.equipment,motion,performance:uuid===owner?performanceState:null},now);
        if(!current.anchorAt || now-current.anchorAt>=100){const anchor=current.actor.headAnchor?.();current.anchorAt=now;
          current.anchor=anchor?rendered.worldToLocal(anchor):null;
          if(current.anchor)current.actor.framingHeight=Math.max(.5,current.anchor.y-.22);}
        this.hideVanilla(rendered,current.actor.root,current.hidden,current.anchor?rendered.localToWorld(current.anchor.clone()):null,projected);continue;
      }
      if(!row.renderAvailable || this.pending.has(uuid) || this.failures.has(uuid))continue;
      const bundle=this.assets.get(row.assetSha256);if(!projected && (!bundle || bundle.modelId!==row.modelId))continue;
      const marker=++this.sequence;this.pending.set(uuid,marker);
      const local=projected?observed.load():this.localCompanion&&!entity.isSelf&&uuid!==this.ownerUuid()?.toLowerCase()&&this.localCompanion(row,bundle);
      const serverActor=()=>this.createActor(bundle,row.texture,{itemModels:this.itemModels});
      const loading=local?local.then(async rig=>{
        const actor=await createLocalRigActor(rig,this.itemModels);
        actor.assetInfo.selectionSource=projected?'local_companion_projection':'local_companion';
        return actor;
      }).catch(error=>{
        if(projected)throw error;
        console.warn('Local companion unavailable, retaining server presentation',error.message);
        return serverActor();
      }):serverActor();
      void loading.then(actor=>{
        const current=this.effective(this.states.get(uuid));
        if(projected && !this.projectionBound(observed,this.entity(row.entityId))){actor.dispose();return;}
        if(this.pending.get(uuid)!==marker || !current?.available || current.assetSha256!==row.assetSha256 || current.texture!==row.texture || current.epoch!==row.epoch || current.entityId!==row.entityId || !current.renderAvailable || !this.rendered(row.entityId) || this.entity(row.entityId)?.uuid?.toLowerCase()!==uuid){actor.dispose();return;}
        actor.assetInfo={...actor.assetInfo,selectionSource:row.selectionSource??actor.assetInfo?.selectionSource??'server',serverModelId:observed.modelId};
        this.bind(uuid, current, actor, this.rendered(row.entityId));
      }).catch(error=>{if(this.pending.get(uuid)===marker)this.failures.set(uuid,error.message);}).finally(()=>{if(this.pending.get(uuid)===marker)this.pending.delete(uuid);});
    }
  }
  hideVanilla(rendered,actor,hidden,anchor,projected=false) {
    const hide=child=>{if(!hidden.has(child))hidden.set(child,child.visible);child.visible=false;};
    for(const child of rendered.children)if(child!==actor) {
      if(child.name==='mesh' && !(projected && child.isMesh)) {
        // Player skin wrapper also contains the live nametag. Preserve the
        // wrapper/tag and hide only its vanilla body and equipment subtree.
        for(const part of child.children)if(part.name!=='nametag')hide(part);else if(anchor) {
          if(!this.nametags.has(part))this.nametags.set(part,part.position.clone());
          part.position.copy(child.worldToLocal(anchor.clone()));
        }
      }else if(child.name.startsWith('geometry_armor_'))hide(child);
      // A carrier can have a second top-level entity_mesh or loose wings.
      // Recheck after native render as these parts can be replaced mid-frame.
      else if(projected && child.name!=='nametag' && !child.getObjectByName?.('nametag'))hide(child);
    }
  }
  stats(){return {resumes:this.resumes,parked:this.parked.size,states:this.states.size,rendered:this.actors.size,pending:this.pending.size,failed:this.failures.size,unavailable:[...this.states.values()].map(r=>this.effective(r)).filter(r=>r.available&&!r.renderAvailable).length,errors:[...this.failures.values()],animationUnavailable:[...this.actors.values()].map(a=>a.actor.animationReason).filter(Boolean),heldUnavailable:[...this.actors.values()].flatMap(a=>Object.values(a.actor.heldState??{}).filter(hand=>hand.status==='unavailable')),actors:[...this.actors].map(([uuid,a])=>({uuid,animation:a.actor.animationState,held:a.actor.heldState})),assets:[...this.actors.values()].map(a=>a.actor.assetInfo)};}
}

export function installPaperYsmRenderGuard(world, players) {
  const entities=world?.entities;
  if(typeof entities?.render!=='function')return null;
  const original=entities.render;
  const diagnostics={draws:0,nativeVisibilityResets:0};
  const render=function(...args){const result=original.apply(this,args);diagnostics.draws++;diagnostics.nativeVisibilityResets+=players.syncNativeVisibility();return result;};
  entities.render=render;
  return {world,diagnostics,dispose(){if(entities.render===render)entities.render=original;}};
}
