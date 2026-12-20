import {compilePaperMolang} from './paper-ysm-molang.js';
import {applyPaperShieldPose} from './paper-ysm-shield-pose.js';
import {resolveYsmPerformanceState, selectYsmExtraAnimation, applyYsmPerformanceOverlay} from './paper-ysm-performance.js';
const object = v => v && typeof v === 'object' && !Array.isArray(v);
const vector = v => Array.isArray(v) && v.length === 3;
const catmull = (a, b, c, d, t) => .5 * ((2 * b) + (-a + c) * t + (2*a - 5*b + 4*c - d) * t*t + (-a + 3*b - 3*c + d) * t*t*t);
const readVector = (v, channel) => {
  if (channel === 'scale' && (Number.isFinite(v) || typeof v === 'string')) v = [v, v, v];
  if (!vector(v)) throw Error('YSM_KEYFRAME_UNSUPPORTED');
  return v.map(compilePaperMolang);
};
function evaluateVector(expressions,context,out) {
  for(let i=0;i<3;i++)out[i]=expressions[i](context);
  return out;
}
const interpolationScratch = () => ({to:[0,0,0],before:[0,0,0],after:[0,0,0]});
function compileTrack(source, channel) {
  if (vector(source) || Number.isFinite(source) || typeof source === 'string') {
    const v = readVector(source, channel); return (_time, context, out=[0,0,0]) => evaluateVector(v,context,out);
  }
  if (!object(source) || !Object.keys(source).length || Object.keys(source).length > 512) throw Error('YSM_KEYFRAME_UNSUPPORTED');
  const frames = Object.entries(source).map(([key, v]) => {
    if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(key) || Number(key) > 600) throw Error('YSM_KEYFRAME_UNSUPPORTED');
    const structured = object(v), mode = structured ? v.lerp_mode ?? 'linear' : 'linear';
    if (!['linear','catmullrom'].includes(mode) || structured && Object.keys(v).some(k => !['pre','post','lerp_mode'].includes(k))) throw Error('YSM_INTERPOLATION_UNSUPPORTED');
    const pre = readVector(structured ? v.pre ?? v.post : v, channel), post = readVector(structured ? v.post ?? v.pre : v, channel);
    return {time:Number(key),pre,post,mode};
  }).sort((a,b) => a.time-b.time);
  const last = frames.at(-1);
  return (time, context, out=[0,0,0], scratch) => {
    if (time < frames[0].time) return evaluateVector(frames[0].pre,context,out);
    if (time >= last.time) return evaluateVector(last.post,context,out);
    let index=1;
    while(index<frames.length && frames[index].time<=time)index++;
    const a=frames[index-1], b=frames[index];
    // Molang can assign variables. Evaluate complete vectors in author order.
    scratch??=interpolationScratch();
    const from=evaluateVector(a.post,context,out), to=evaluateVector(b.pre,context,scratch.to), t=(time-a.time)/(b.time-a.time);
    if (b.mode === 'catmullrom') {
      const before = evaluateVector(frames[Math.max(0,index-2)].post,context,scratch.before);
      const after = evaluateVector(frames[Math.min(frames.length-1,index+1)].pre,context,scratch.after);
      for(let i=0;i<3;i++)out[i]=catmull(before[i],from[i],to[i],after[i],t);
    } else {
      for(let i=0;i<3;i++)out[i]=from[i]+(to[i]-from[i])*t;
    }
    return out;
  };
}
export function compilePaperYsmClip(definition, name, bones) {
  const clip = definition?.animations?.[name];
  if (!clip || definition.format_version !== '1.8.0') throw Error('YSM_CLIP_UNAVAILABLE:'+name);
  const length = clip.animation_length ?? 0;
  if (!Number.isFinite(length) || length < 0 || length > 3600 || ![undefined,false,true,'hold_on_last_frame'].includes(clip.loop) ||
      Object.keys(clip.bones??{}).length > 512) throw Error('YSM_CLIP_UNSUPPORTED');
  // Shared animation files may include optional bones absent from this model.
  // Bind only actual bones, retaining the omitted names for diagnostics.
  const ignoredBones = Object.keys(clip.bones??{}).filter(bone => !bones.has(bone));
  const tracks = Object.entries(clip.bones??{}).filter(([bone]) => bones.has(bone)).map(([bone, channels]) => {
    if (!object(channels) || Object.keys(channels).some(c => !['rotation','position','scale'].includes(c))) throw Error('YSM_ANIMATION_BONE_UNSUPPORTED:'+bone);
    return [bone, Object.fromEntries(Object.entries(channels).map(([channel, track]) => [channel,compileTrack(track,channel)]))];
  });
  const timeline = Object.entries(clip.timeline??{}).map(([t, commands]) => {
    if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(t) || Number(t)>600) throw Error('YSM_TIMELINE_UNSUPPORTED');
    commands = Array.isArray(commands) ? commands : [commands];
    if(commands.length>32) throw Error('YSM_TIMELINE_BUDGET');
    return {time:Number(t), commands:commands.map(compilePaperMolang)};
  }).sort((a,b)=>a.time-b.time);
  if(timeline.length>128) throw Error('YSM_TIMELINE_BUDGET');
  return {name,length,loop:clip.loop===true,hold:clip.loop==='hold_on_last_frame',tracks,timeline,ignoredBones};
}
function trackError(context,error) {
  if(!Array.isArray(context.errors))throw error;
  context.errors.push(error.message);
}
function beginClip(clip,seconds,context,cursor,loop) {
  const cycle = loop && clip.length ? Math.floor(seconds/clip.length) : 0;
  const time = clip.length ? loop ? seconds%clip.length : Math.min(seconds,clip.length) : 0;
  // Process event keyframes once, including time zero. New action tokens receive
  // a fresh cursor while Molang variables persist for original sword combos.
  const start = cycle === cursor.cycle && time >= cursor.time ? cursor.time : -1;
  context.queries['query.anim_time'] = time;
  for (const event of clip.timeline) if (event.time>start && event.time<=time) for (const command of event.commands) {
    try{command(context);}catch(error){trackError(context,error);}
  }
  cursor.cycle=cycle;cursor.time=time;
  return time;
}
export function samplePaperYsmClip(clip, seconds, context, cursor={cycle:-1,time:-1}) {
  const time=beginClip(clip,seconds,context,cursor,clip.loop);
  const pose=new Map(),scratch=interpolationScratch();
  for(const [name,channels] of clip.tracks) {
    const values={};
    for(const [channel,sample] of Object.entries(channels)){
      try{values[channel]=sample(time,context,undefined,scratch);}catch(error){trackError(context,error);}
    }
    pose.set(name,values);
  }
  return pose;
}
const validComponent = n => Number.isFinite(n)&&Math.abs(n)<=65536;
function applyChannel(bone,initial,channel,v,additiveRotation) {
  if(!v.every(validComponent))throw Error('YSM_ANIMATION_VALUE_INVALID');
  if(channel==='rotation'){
    const base=additiveRotation?bone.rotation:initial.rotation;
    bone.rotation.set(base.x+v[0]*Math.PI/180,base.y+v[1]*Math.PI/180,base.z+v[2]*Math.PI/180,'ZYX');
  }
  else if(channel==='position')bone.position.set(initial.position.x+v[0]/16,initial.position.y-v[1]/16,initial.position.z+v[2]/16);
  else bone.scale.fromArray(v);
}
export function applyPaperYsmPose(model, pose, additiveRotation=false) {
  for (const [name,channels] of pose) {
    const bone=model.bones.get(name), initial=model.initial.get(name);
    for (const [channel,v] of Object.entries(channels)) applyChannel(bone,initial,channel,v,additiveRotation);
  }
}
export function applyPaperYsmAnimation(model,definition,name,seconds,query={}) {
  const queries={...query,'ysm.is_close_eyes':Number(query.closeEyes??false),'ysm.head_yaw':query.headYaw??0,'ysm.head_pitch':query.headPitch??0};
  const clip=compilePaperYsmClip(definition,name,model.bones);model.reset();
  applyPaperYsmPose(model,samplePaperYsmClip(clip,seconds,{variables:Object.create(null),queries}));
}

export function paperYsmItemCategory(item) {
  const name=String(item?.name??'').replace(/^minecraft:/,'');
  if(!name)return 'empty';
  if(/_(sword|pickaxe|shovel|hoe|axe)$/.test(name))return name.split('_').at(-1);
  return ({trident:'spear',splash_potion:'throwable_potion',lingering_potion:'throwable_potion',potion:'drink',milk_bucket:'drink',honey_bottle:'drink',goat_horn:'toot_horn'})[name]??name;
}
function selectArmClip(definition, kind, hand, item, categoryOverride) {
  const names=definition?.animations??{}, id=item?.name?.includes(':')?item.name:'minecraft:'+item?.name;
  const prefix=kind==='swing' && hand==='mainhand'?'swing':kind+'_'+hand;
  const category=categoryOverride??paperYsmItemCategory(item);
  // Exact ID takes priority over built-in item categories, then generic hold.
  return [prefix+'$'+id,prefix+':'+category,prefix].find(name=>Object.hasOwn(names,name));
}
const seatJoints = ['LeftLeg','RightLeg','LeftLowerLeg','RightLowerLeg','LeftFoot','RightFoot'];

function passengerClip(main, vehicleType) {
  const boat=/(?:^|:|_)(?:boat|raft)$/.test(vehicleType??'');
  const choices=boat?['boat','ride_boat','ride','riding']:['ride','riding'];
  return choices.find(name=>main.animations?.[name]);
}

// YSM uses Y down, facing -Z. Keep the model pivot and hand layers intact.
function seatMissingLegs(model, authored) {
  for(const [side,sign] of [['Left',-1],['Right',1]]) {
    const name=side+'Leg', bone=model.bones.get(name), initial=model.initial.get(name);
    if(!bone || !initial || authored?.[name]?.rotation)continue;
    const r=initial.rotation;
    bone.rotation.set(r.x-1.4137167,r.y+sign*Math.PI/10,r.z-sign*Math.PI/40,'ZYX');
  }
}

export class PaperYsmAnimation {
  constructor(model,main,{arm=null,extra=null,controllers=[],selectBase=null,lookBone='Head',adaptMainPose=null}={}) {
    this.model=model;this.main=main;this.arm=arm;this.extra=extra;this.controllers=controllers;
    this.selectBase=selectBase;this.lookBone=lookBone;this.adaptMainPose=adaptMainPose;
    this.compiled=new Map();this.layers=new Map();this.variables=Object.create(null);this.selected=[];this.errors=[];this.start=null;
    this.poseBuffers=new WeakMap();this.scratch=interpolationScratch();
  }
  clip(def,name){let map=this.compiled.get(def);if(!map){map=new Map();this.compiled.set(def,map);}if(!map.has(name))map.set(name,compilePaperYsmClip(def,name,this.model.bones));return map.get(name);}
  // Private buffers never escape to pose adapters or public sampler callers.
  // Finish sampling the layer before applying any bones, including on errors.
  sampleIntoModel(clip,seconds,context,cursor,loop,additiveRotation) {
    let rows=this.poseBuffers.get(clip);
    if(!rows){
      rows=clip.tracks.map(([name,channels])=>({
        name, tracks:Object.entries(channels).map(([channel,sample])=>({channel,sample,vector:[0,0,0],valid:false}))
      }));
      this.poseBuffers.set(clip,rows);
    }
    const time=beginClip(clip,seconds,context,cursor,loop);
    for(const row of rows)for(const track of row.tracks) {
      try{track.sample(time,context,track.vector,this.scratch);track.valid=true;}
      catch(error){track.valid=false;trackError(context,error);}
    }
    for(const row of rows){
      const bone=this.model.bones.get(row.name),initial=this.model.initial.get(row.name);
      for(const track of row.tracks)if(track.valid)applyChannel(bone,initial,track.channel,track.vector,additiveRotation);
    }
  }
  // Body packets are usually 150ms apart. A single bob, coast tick or
  // brush against the bed must not reverse an in-flight 220ms root blend.
  // This selects a visual clip only. Never filter physics, look or camera.
  waterClip(m, pose, requested, now, restricted) {
    const prior=this.waterPose;
    const explicit=pose==='swimming' || pose===3;
    const wet=m.inWater===true && m.onGround===false;
    if(restricted || m.riding===true || m.flying===true || pose==='fall_flying' || pose==='spin_attack'
      || m.waterSource!=='same_connection_body' || typeof m.inWater!=='boolean' || typeof m.onGround!=='boolean'
      || (!m.inWater && m.onGround)) {
      this.waterPose=null;
      return requested;
    }
    const current=prior && now>=prior.at && now-prior.at<600 ? prior : null;
    if(explicit || wet) {
      const speed=m.horizontalSpeed??0;
      const moving=explicit || !this.main.animations?.swim_stand ||
        speed > (current?.clip === 'swim' ? .12 : current?.clip === 'swim_stand' ? .30 : .2);
      requested=moving?'swim':'swim_stand';
    } else if(!current) return requested;
    const next=current??{clip:requested,pending:null};
    next.at=now;
    if(explicit || requested===next.clip) {
      next.clip=requested;
      next.pending=null;
    } else if(next.pending!==requested) {
      next.pending=requested;
      next.since=now;
    } else if(now-next.since>=190) {
      next.clip=requested;
      next.pending=null;
    }
    this.waterPose=next;
    return next.clip;
  }
  apply(state,now) {
    const previous=this.waterTransition?.lastPose;
    let shieldFallback=null;
    this.start??=now;this.model.reset();this.errors=[];this.selected=[];
    const m=state.motion??state, speed=m.horizontalSpeed??0, pose=m.pose===2?'sleeping':m.pose;
    this.moving = speed > (this.moving ? 0.03 : 0.08);
    const inhibited=m.bodyState?.source==='server' && m.bodyState.canAct===false;
    const downed=inhibited && m.bodyState.pose==='downed';
    const sleeping=!inhibited && pose==='sleeping', restricted=inhibited||sleeping||pose==='dying';
    let base=pose==='sleeping'?'sleep':pose==='dying'?'death':pose==='spin_attack'?'riptide':pose==='fall_flying'?'elytra_fly':
      pose==='swimming'?'swim':m.flying===true?'fly':m.inWater===true&&m.onGround===false?
        (speed>.2?'swim':this.main.animations?.swim_stand?'swim_stand':'swim'):
        m.onGround===false?'jump':m.crouching===true?(this.moving?'sneak':'sneaking'):this.moving?(m.sprinting===true?'run':'walk'):'idle';
    base=this.waterClip(m,pose,base,now,restricted);
    if(this.selectBase)base=this.selectBase(m,base);
    const seated=!restricted && m.riding===true;
    const seatClip=seated?passengerClip(this.main,m.vehicleType):undefined;
    if(seated)base=seatClip??'ride';
    if(inhibited){base=downed&&this.main.animations?.downed?'downed':'idle';this.waterTransition=null;this.layers.clear();}
    // appearanceMotion stores Java pitch degrees (positive down). YSM's
    // head_pitch query is positive up, as is legacy Mineflayer pitch in radians.
    // Convert here once so authored hair/eye tracks and the Head look agree.
    const headPitch=m.headPitchDegrees!==undefined?-m.headPitchDegrees:(state.pitch??0)*180/Math.PI;
    const performanceState=!restricted && state.performance?resolveYsmPerformanceState(state.performance,now):null;
    const perf=performanceState?.fresh?performanceState:null;
    const queries={'query.life_time':(now-this.start)/1000,'query.ground_speed':speed,'query.is_jumping':Number(m.onGround===false),
      'ysm.head_yaw':m.headYawDegrees??0,'ysm.head_pitch':headPitch,'ysm.is_close_eyes':perf?Number(perf.closeEyes):0};
    if(typeof m.onGround==='boolean')queries['query.is_on_ground']=Number(m.onGround);
    queries['query.is_riding']=Number(seated);
    if(seated){queries['query.ground_speed']=0;queries['query.is_jumping']=0;}
    const equipment=m.equipment??state.equipment??[];
    queries['ysm.has_mainhand']=Number(!!equipment[0]);queries['ysm.has_offhand']=Number(!!equipment[1]);
    for(const [field,query]of [['health','query.health'],['maxHealth','query.max_health'],['verticalSpeed','query.vertical_speed']])if(Number.isFinite(m[field]))queries[query]=m[field];
    const context={queries,variables:this.variables,errors:this.errors};const keep=new Set(),ignoredBones=new Set();
    const layer=(key,definition,name,{token=name,seconds,loop=false,additiveRotation=false}={})=>{
      if(!name)return false;keep.add(key);
      try {
        const clip=this.clip(definition,name);for(const bone of clip.ignoredBones)ignoredBones.add(bone);let row=this.layers.get(key);
        if(!row||row.name!==name||row.token!==token){
          // Preserve gait phase when shifting walk/run, rather than putting
          // the same foot down again on every sprint-state packet.
          const gait=key==='main'&&['walk','run','sneak'].includes(name)&&['walk','run','sneak'].includes(row?.name);
          const phase=gait&&row.length>0?(((now-row.started)/1000/row.length)%1+1)%1:0;
          row={name,token,length:clip.length,started:now-phase*clip.length*1000,cursor:{cycle:-1,time:-1}};this.layers.set(key,row);
        }
        const age=seconds??(now-row.started)/1000;
        const repeat=clip.loop||(loop&&!clip.hold);
        if(key==='main'&&this.adaptMainPose){
          const sampled=samplePaperYsmClip(repeat===clip.loop?clip:{...clip,loop:repeat},age,context,row.cursor);
          this.adaptMainPose(sampled,name);
          applyPaperYsmPose(this.model,sampled,additiveRotation);
        }else this.sampleIntoModel(clip,age,context,row.cursor,repeat,additiveRotation);
        this.selected.push(name);return true;
      }catch(error){this.errors.push(error.message);return false;}
    };
    for(let n=0;n<8;n++)if(this.main.animations?.['pre_parallel'+n])layer('pre'+n,this.main,'pre_parallel'+n,{loop:true});
    if(seated) {
      const applied=seatClip && layer('main',this.main,seatClip,{loop:true});
      if(!applied && this.main.animations?.idle)layer('main',this.main,'idle',{loop:true});
      seatMissingLegs(this.model,applied?this.main.animations[seatClip].bones:null);
    } else layer('main',this.main,base,{loop:base!=='death'});
    this.blendLocomotion(base,now,previous,restricted || this.wasSleeping===true);
    this.wasSleeping=sleeping;
    if(!restricted)for(const [index,hand]of ['mainhand','offhand'].entries()) {
      const item=equipment[index],hold=item?selectArmClip(this.arm,'hold',hand,item):Object.hasOwn(this.arm?.animations??{},'hold_'+hand+':empty')?'hold_'+hand+':empty':null;
      if(hold)layer('hold'+index,this.arm,hold,{loop:true,token:JSON.stringify(item??null)});
      if(m.usingItem===true && (m.activeHand??'mainhand')===hand) {
        const condition=selectArmClip(this.arm,'use',hand,item,m.useKind);
        if(paperYsmItemCategory(item)==='shield' && (!condition || condition==='use_'+hand)) shieldFallback={hand,mainArm:m.mainArm??'right',pitch:headPitch};
        else layer('use'+index,condition?this.arm:this.main,condition??'use_'+hand,{loop:true});
      }
      const swing=m.swing;
      if(swing && (swing.hand??'mainhand')===hand) {
        const condition=selectArmClip(this.arm,'swing',hand,item),def=condition?this.arm:this.main,name=condition??(index?'swing_offhand':'swing_hand');
        try{
          const clip=this.clip(def,name),key='swing'+index;
          if(swing.ageSeconds>=0 && swing.ageSeconds<Math.max(clip.length,.375))layer(key,def,name,{token:swing.sequence,seconds:swing.ageSeconds});
          else if(this.layers.get(key)?.token===swing.sequence) {
            // The terminal timeline often clears combo variables. Execute it
            // once even when the next rendered frame is after the last keyframe.
            samplePaperYsmClip({...clip,loop:false},clip.length,context,this.layers.get(key).cursor);
          }
        }catch(error){this.errors.push(error.message);}
      }
    }
    const hurtActive=Boolean(!restricted && m.hurt && m.hurt.ageSeconds>=0 && m.hurt.ageSeconds<.5);
    if(hurtActive)layer('hurt',this.main,'attacked',{token:m.hurt.sequence,seconds:m.hurt.ageSeconds});
    const explicitExtra=state.animation && !['idle','empty'].includes(state.animation)?state.animation:null;
    const swinging=keep.has('swing0')||keep.has('swing1')||(m.swing?.ageSeconds>=0&&m.swing.ageSeconds<.5);
    const linkedExtra=!explicitExtra && perf&&['idle','sneaking'].includes(base)
      ?selectYsmExtraAnimation(perf,this.extra,{restricted,moving:this.moving,onGround:m.onGround,inWater:m.inWater,hurt:hurtActive,swinging,usingItem:m.usingItem===true}):null;
    const resolvedExtra=explicitExtra??linkedExtra;
    if(!restricted && resolvedExtra)layer('extra',this.extra?.animations?.[resolvedExtra]?this.extra:this.main,resolvedExtra);
    for(let n=0;n<8;n++)if(this.main.animations?.['parallel'+n])layer('parallel'+n,this.main,'parallel'+n,{loop:true,additiveRotation:true});
    // The native Head bone also follows the actual look direction, even when
    // the authored animation has no head channel.
    // The inner model is mounted in Y-down coordinates with reflected X/Y.
    // Convert live look here, once; changing the query sign instead reverses
    // authored whole-body banking (e.g. Cormy's run Root.rotation.z).
    const head=this.model.bones.get(this.lookBone);if(head && !restricted){head.rotation.x-=queries['ysm.head_pitch']*Math.PI/180;head.rotation.y-=queries['ysm.head_yaw']*Math.PI/180;}
    if(perf?.active)applyYsmPerformanceOverlay(this.model,perf,now,{head:!hurtActive&&!swinging&&m.usingItem!==true});
    for(const key of this.layers.keys())if(!keep.has(key))this.layers.delete(key);
    // Only keep lower-body locomotion locked. Live expression, look and hand
    // overlays can still animate while boat motion would otherwise drive gait.
    if(seated)for(const name of seatJoints) {
      const saved=this.waterTransition.lastPose.get(name),bone=this.model.bones.get(name);
      if(saved&&bone){bone.position.copy(saved.position);bone.quaternion.copy(saved.quaternion);bone.scale.copy(saved.scale);}
    }
    if(this.controllers.length)this.errors.push('YSM_CUSTOM_CONTROLLERS_UNSUPPORTED');
    const shieldPose=shieldFallback?applyPaperShieldPose(this.model,shieldFallback.hand,shieldFallback.mainArm,shieldFallback.pitch):null;
    return {base:downed?'downed':base,canAct:!inhibited,shieldPose,waterSource:m.waterSource??(pose==='swimming'?'entity_pose':null),inWater:m.inWater??null,clips:[...this.selected],errors:[...new Set(this.errors)],ignoredBones:[...ignoredBones],...(perf?{performance:{mood:perf.mood,speaking:perf.speaking,singing:perf.singing,extra:resolvedExtra??null}}:{}),completeEntityParityVerified:false};
  }
  // Blend the authored locomotion before applying live look, attacks and held
  // item layers; easing a gait must never delay a hit or reuse an old aim.
  blendLocomotion(base,now,previous,inhibited) {
    const water=base==='swim'||base==='swim_stand',transition=this.waterTransition??={base,water,lastPose:null,from:null,start:now};
    if(base!==transition.base) {
      transition.duration=water||transition.water?220:140;
      transition.from=previous&&!inhibited?new Map([...previous].map(([name,p])=>[name,
        {position:p.position.clone(),quaternion:p.quaternion.clone(),scale:p.scale.clone()}])):null;transition.start=now;
      transition.base=base;transition.water=water;
    }
    const alpha=Math.min(1,Math.max(0,(now-transition.start)/(transition.duration??140))),blend=alpha*alpha*(3-2*alpha);
    if(transition.from && alpha<1)for(const [name,from]of transition.from) {
      const bone=this.model.bones.get(name);if(!bone)continue;
      bone.position.lerpVectors(from.position,bone.position,blend);
      // slerpQuaternions(from, this, blend) overwrites its destination input.
      bone.quaternion.slerp(from.quaternion,1-blend);
      bone.scale.lerpVectors(from.scale,bone.scale,blend);
    }
    else transition.from=null;
    // Reuse the snapshot objects; no per-frame allocation proportional to cubes.
    transition.lastPose??=new Map();
    for(const [name,bone]of this.model.bones) {
      let saved=transition.lastPose.get(name);
      if(!saved){saved={position:bone.position.clone(),quaternion:bone.quaternion.clone(),scale:bone.scale.clone()};transition.lastPose.set(name,saved);}
      else {saved.position.copy(bone.position);saved.quaternion.copy(bone.quaternion);saved.scale.copy(bone.scale);}
    }
  }
}
