import { ServerParticles, loadViewerContentAssets } from './server-particles.js';
import { MapPhotos, heldMapId } from './map-photos.js';
import {createHeldMapPreview} from './held-map-preview.js';
import {TextDisplays} from './text-displays.js';
import {loadTextDisplayFont} from './text-display-font.js';
import {PaperYsmPlayers,paperYsmAvailabilityText,installPaperYsmRenderGuard} from './paper-ysm.js';
import {localCompanionSource} from './local-companion.js';
import {ModernViewerMaids} from './paper-maids.js';
import {createCompanionCombat} from './companion-combat.js';
import {normalizeYsmPerformanceSample} from './paper-ysm-performance.js';
import {installAppearanceSettings} from './appearance-settings.js';
import {loadPaperBundledAppearances,PaperBundledAppearanceSelection} from './paper-bundled-appearance.js';
import paperYsmItemModels from 'mc-assets/dist/blockStatesModels.json';
const cortiContentMinecraftVersion = '1.20.6';

const cortiNativeParticles = new ServerParticles({enabled:typeof sceneSettings==='undefined'?true:sceneSettings.particles});
const cortiMapPhotos = new MapPhotos();
const cortiTextDisplays = new TextDisplays();
let cortiTextDisplayError = null;
if (typeof isObsOverlay === 'undefined' || !isObsOverlay) loadTextDisplayFont({minecraftVersion:cortiContentMinecraftVersion}).then(font=>{if(cortiContentDisposed){font.dispose();return;}cortiTextDisplays.setFont(font);})
  .catch(error=>{cortiTextDisplayError=String(error.message);});
let cortiContentEpoch = null;
let cortiContentDisposed = false;
let cortiContentError = null;
const cortiAppearances=new Map();
function ownPerformanceUuid() {
  const entity=resolveOwnAvatarEntity();
  return entity?.isSelf===true && typeof entity.uuid==='string' ? entity.uuid.toLowerCase() : null;
}
let cortiPerformanceState=null;
function bindCortiPerformance(data, owner) {
  const sample=normalizeYsmPerformanceSample(data,performance.now(),Date.now());
  cortiPerformanceState=sample && owner && owner===ownPerformanceUuid() ? {owner,sample} : null;
}
function currentCortiPerformance() {
  if (cortiPerformanceState?.owner!==ownPerformanceUuid()) cortiPerformanceState=null;
  return cortiPerformanceState?.sample ?? null;
}
let cortiPerformanceTimer=null;
let cortiPerformanceRequest=null;
const cortiYsmPlayers=new PaperYsmPlayers({
  localCompanion:localCompanionSource(document,globalThis.location),
  itemModels:paperYsmItemModels.models.latest,
  entity:id=>entityCache.get(String(id))??(pendingAvatarState?.entity?.id===id?pendingAvatarState.entity:null),
  rendered:id=>globalThis.world?.entities?.entities?.[String(id)],
  presentation:()=>activeScenePolicy,
  performance:currentCortiPerformance,
  ownerUuid:ownPerformanceUuid,
});
const cortiMaids=new ModernViewerMaids({
  entity:id=>entityCache.get(String(id))??null,
  rendered:id=>globalThis.world?.entities?.entities?.[String(id)],
  entityIds:()=>entityCache.keys(),
  presentation:()=>activeScenePolicy,
});
function clearCortiPerformance() {
  cortiPerformanceState=null;
  cortiPerformanceRequest?.abort();
}
let cortiYsmRenderGuard=null;
let appearanceSubject=null,appearanceUiAt=-Infinity,cortiLocalAppearance=null,cortiLocalAppearanceError=null,cortiOwnAppearanceEntity=null;
const appearanceUi=installAppearanceSettings({document,window,hidden:isPhotoView||isObsOverlay,
  onChange:id=>{if(appearanceSubject){if(cortiLocalAppearance)cortiLocalAppearance.select(cortiYsmPlayers,appearanceSubject,id);else cortiYsmPlayers.select(appearanceSubject,id);}updateAppearanceUi();},
  onUpload:async(file,model)=>{if(!cortiLocalAppearance)throw Error('人物模型设置尚未就绪');await cortiLocalAppearance.upload(cortiYsmPlayers,resolveOwnAvatarEntity(),file,model);updateAppearanceUi();}});
if(!isObsOverlay){
  let storage=null;try{storage=window.localStorage;}catch{}
  loadPaperBundledAppearances(new URL('player-appearances/config.json',import.meta.url),{storage}).then(local=>{
    if(cortiContentDisposed)return;cortiLocalAppearance=local??new PaperBundledAppearanceSelection({bundles:[],storage,scope:new URL('./',import.meta.url).href.replace(/\/(third|3dview)\/$/,'/')});
    if(cortiOwnAppearanceEntity)cortiLocalAppearance.attach(cortiYsmPlayers,cortiOwnAppearanceEntity);
    updateAppearanceUi();
  }).catch(error=>{cortiLocalAppearanceError=String(error.message);cortiLocalAppearance=new PaperBundledAppearanceSelection({bundles:[],storage,scope:new URL('./',import.meta.url).href.replace(/\/(third|3dview)\/$/,'/')});
    if(cortiOwnAppearanceEntity)cortiLocalAppearance.attach(cortiYsmPlayers,cortiOwnAppearanceEntity);updateAppearanceUi();});
}
function updateAppearanceUi(){
  const entity=resolveOwnAvatarEntity(),uuid=entity?.uuid?.toLowerCase()??null;
  if(appearanceSubject && appearanceSubject!==uuid)cortiYsmPlayers.resetSelection(appearanceSubject);
  appearanceSubject=uuid;
  const selection=cortiYsmPlayers.selection(uuid);
  if(cortiLocalAppearanceError)selection.status+=' · 网页原模型未加载：'+cortiLocalAppearanceError;
  if(cortiLocalAppearance?.skinError)selection.status+=' · '+cortiLocalAppearance.skinError;
  appearanceUi.update({...selection,subject:entity?.username??pendingAvatarState?.username??'当前观战人物'});
}
socket.on('appearanceAsset',bundle=>cortiYsmPlayers.asset(bundle));
function cortiProjectCompanion(entity) {
  if (!cortiYsmPlayers.localCompanion?.projection) return;
  const uuid = entity.uuid?.toLowerCase();
  if (!uuid) return;
  const row = cortiYsmPlayers.states.get(uuid);
  if (row?.entityId === entity.id) return;
  cortiYsmPlayers.projectCompanion(entity);
}
socket.on('appearanceMotion',event=>cortiYsmPlayers.motion(event));
socket.on('avatarState',event=>{cortiOwnAppearanceEntity=event?.entity??null;if(cortiLocalAppearance&&cortiOwnAppearanceEntity)cortiLocalAppearance.attach(cortiYsmPlayers,cortiOwnAppearanceEntity);cortiYsmPlayers.bodyMotion(event);});
function cortiObservedSwing(event) {
  cortiMaids.action(event);
  cortiYsmPlayers.action(event);
}
const cortiCompanionEffects = createCompanionCombat({
  entity: id => entityCache.get(String(id)),
  dimension: () => typeof cortiCastDimension === 'string' ? cortiCastDimension : null,
  swing: event => {
    cortiObservedSwing(event);
    if (canonicalEntityName(entityCache.get(String(event.id))?.name) === 'player') {
      applyEntityAnimation({ ...event, observedCompanion:true });
    }
  },
  burst: event => cortiSpawnParticleBurst(event),
});
socket.on('entityAnimation', cortiObservedSwing);
socket.on('presentationEvent', cortiCompanionEffects.handle);
socket.on('appearanceReset',()=>{cortiOwnAppearanceEntity=null;cortiAppearances.clear();cortiYsmPlayers.clear();cortiLocalAppearance?.clear();});
socket.on('appearanceRemove',event=>{
  const uuid=event?.playerUuid;
  if(event?.transient){
    const previous=cortiAppearances.get(uuid);
    if(!previous||previous.epoch!==event.epoch||previous.entityId!==event.entityId)return;
    cortiYsmPlayers.leaveView(event);
  }else if(cortiAppearances.has(uuid)||!cortiYsmPlayers.parked.has(uuid)){
    cortiYsmPlayers.remove(uuid);
  }
  cortiAppearances.delete(uuid);
});
socket.on('maidAppearanceReset',()=>{cortiMaids.clear();});
socket.on('maidAppearanceRemove',event=>{cortiMaids.remove(event?.uuid);});
socket.on('maidAppearanceState',event=>{cortiMaids.state(event);});
socket.on('appearanceState',event=>{
  if(event?.schemaVersion!==1||!['freesia_worker','ysm_native_backend'].includes(event.source)||typeof event.playerUuid!=='string'||typeof event.renderAvailable!=='boolean')return;
  if(cortiAppearances.size<40||cortiAppearances.has(event.playerUuid)){cortiAppearances.set(event.playerUuid,event);cortiYsmPlayers.state(event);if(cortiOwnAppearanceEntity)cortiLocalAppearance?.attach(cortiYsmPlayers,cortiOwnAppearanceEntity);}
});
const cortiContentStatus = document.createElement('div');
cortiContentStatus.id = 'corti-content-status';
cortiContentStatus.style.cssText = 'position:fixed;left:12px;bottom:36px;max-width:360px;padding:5px 8px;background:#17222cdd;color:#ffe2a3;font:12px sans-serif;pointer-events:none;z-index:8;display:none';
document.body.append(cortiContentStatus);
const cortiHeldMapPreview=createHeldMapPreview({document});
document.body.append(cortiHeldMapPreview.element);
function cortiUpdateHeldMap() {
  const state=typeof isObsOverlay !== 'undefined' && isObsOverlay ? currentObsHandState() : pendingAvatarState;
  const selected=state ? selectedHotbarItem(state) : null;
  const id=heldMapId(selected)??heldMapId(state?.offhand);
  cortiHeldMapPreview.update({id,map:cortiMapPhotos.maps.get(id),epoch:cortiContentEpoch,revision:cortiMapPhotos.diagnostics.patches});
}
function cortiContentClear(epoch=null) {
  cortiContentEpoch=epoch;cortiNativeParticles.clear();cortiMapPhotos.reset(epoch);cortiTextDisplays.reset(epoch);
  cortiHeldMapPreview.reset();
}
socket.on('contentReset', event => {
  if(event?.schemaVersion!==1||!Number.isSafeInteger(event.epoch)||event.epoch<0)return;
  if(cortiContentEpoch!==null&&event.epoch<cortiContentEpoch)return;
  cortiContentClear(event.epoch);
});
socket.on('particleBatch', event => {
  if(event?.epoch!==cortiContentEpoch)return;
  cortiNativeParticles.handleBatch(event);
});
socket.on('mapPixels', event => cortiMapPhotos.handlePixels(event));
// The OBS page deliberately has no native-world animation loop. Its 2D held
// map/photo preview still follows real inventory/pixel events and clears with
// the attested subject, without mounting item frames or rendering a world.
if (typeof isObsOverlay !== 'undefined' && isObsOverlay) {
  for (const name of ['avatarState', 'mapPixels', 'viewerSession']) socket.on(name, () => cortiUpdateHeldMap());
}
socket.on('mapFrame', event => cortiMapPhotos.handleFrame(event));
socket.on('textDisplay', event => cortiTextDisplays.handle(event));
const cortiAppearanceClear=()=>{cortiCompanionEffects.clear();clearCortiPerformance();cortiOwnAppearanceEntity=null;cortiLocalAppearance?.clear();cortiAppearances.clear();cortiYsmPlayers.clear();cortiMaids.clear();};
socket.on('disconnect', () => {cortiContentClear();cortiAppearanceClear();});
socket.on('viewerReset', () => {cortiContentClear();cortiAppearanceClear();});
loadViewerContentAssets(fetch,{minecraftVersion:cortiContentMinecraftVersion}).then(({assets,texture})=>{
  if(cortiContentDisposed){texture.dispose();return;}
  cortiNativeParticles.setAssets(assets,texture);cortiMapPhotos.setAssets(assets);
}).catch(error=>{cortiContentError=String(error.message);});
let cortiContentStatsAt = -Infinity;
function cortiAnimateNativeContent(now) {
  if(cortiContentDisposed)return;
  if(cortiYsmRenderGuard?.world!==globalThis.world){cortiYsmRenderGuard?.dispose();cortiYsmRenderGuard=installPaperYsmRenderGuard(globalThis.world,{syncNativeVisibility:()=>cortiYsmPlayers.syncNativeVisibility()+cortiMaids.syncNativeVisibility()});}
  if(!document.hidden){cortiNativeParticles.tick(now);cortiMapPhotos.tick();cortiTextDisplays.tick();cortiUpdateHeldMap();}
  // A captured background tab still needs actor frames. The RAF timestamp can
  // precede a relay update already delivered before this callback runs.
  cortiYsmPlayers.tick(performance.now());
  cortiMaids.tick(performance.now());
  if(!document.hidden && now-appearanceUiAt>=500){appearanceUiAt=now;updateAppearanceUi();}
  // Keep nested diagnostics and DOM writes off the animation's frame budget.
  if(now-cortiContentStatsAt<250){requestAnimationFrame(cortiAnimateNativeContent);return;}
  cortiContentStatsAt=now;
  const photos=cortiMapPhotos.stats();
  const texts=cortiTextDisplays.stats();
  const ysm=cortiYsmPlayers.stats();
  const maids=cortiMaids.stats();
  // Per-action limitations remain in the stable model panel, not a flashing
  // overlay. Current frame errors are still available through stats().
  let unavailableAppearance;
  for(const row of cortiAppearances.values())if(row.available===false||!row.renderAvailable){unavailableAppearance=row;break;}
  const ysmMessage=ysm.actors.some(actor=>actor.animation?.base==='downed')?'倒地待救援':ysm.failed?'YSM 模型渲染失败：'+ysm.errors[0]:ysm.unavailable?paperYsmAvailabilityText(unavailableAppearance):ysm.pending?'正在加载原 YSM 模型':ysm.heldUnavailable.length?'部分 YSM 手持物外观暂未适配：'+ysm.heldUnavailable[0].name:'';
  const message=cortiTextDisplayError?'文字气泡字库不可用，请更新匹配版本的网页资源包':texts.unavailable?'部分文字显示格式暂未适配':cortiContentError?'粒子／照片资源暂不可用，请更新匹配版本的网页资源包':photos.waiting?'尚未收到可用照片像素，请靠近展示框或重新手持地图':ysmMessage;
  cortiContentStatus.dataset.ysmStates=String(cortiAppearances.size);cortiContentStatus.dataset.ysmRendererReady=String(ysm.rendered>0);cortiContentStatus.dataset.ysmRendered=String(ysm.rendered);
  cortiContentStatus.dataset.maidStates=String(maids.states);cortiContentStatus.dataset.maidRendered=String(maids.rendered);
  cortiContentStatus.dataset.textDisplays=String(texts.visible);cortiContentStatus.dataset.textDisplayReady=String(texts.ready);
  cortiContentStatus.dataset.textDisplayUpdates=String(texts.updates);cortiContentStatus.dataset.textTextureUpdates=String(texts.textureUpdates);
  cortiContentStatus.dataset.frames=String(photos.visible);cortiContentStatus.dataset.cachedMaps=String(photos.maps);
  const particles=cortiNativeParticles.stats();
  cortiContentStatus.dataset.renderedParticles=String(particles.rendered);
  cortiContentStatus.dataset.activeParticles=String(particles.active);cortiContentStatus.dataset.drawnParticles=String(particles.drawn);cortiContentStatus.dataset.mountedParticles=String(particles.mounted);
  cortiContentStatus.dataset.particlePosition=JSON.stringify(particles.firstScenePosition);
  cortiContentStatus.dataset.epoch=String(cortiContentEpoch);
  if(cortiContentStatus.textContent!==message){cortiContentStatus.textContent=message;cortiContentStatus.style.display=message?'block':'none';}
  requestAnimationFrame(cortiAnimateNativeContent);
}
if (typeof isObsOverlay === 'undefined' || !isObsOverlay) requestAnimationFrame(cortiAnimateNativeContent);
if ((typeof isObsOverlay === 'undefined' || !isObsOverlay) && (typeof isPhotoView === 'undefined' || !isPhotoView)) {
  const pollPerformance = async () => {
    if (cortiContentDisposed) return;
    // A background capture can still be live. Keep samples fresh at reduced frequency.
    let nextDelay = document.hidden ? 700 : 350;
    const owner = ownPerformanceUuid();
    if (!owner) {
      cortiPerformanceState = null;
    } else {
      const request = new AbortController();
      cortiPerformanceRequest = request;
      try {
        const res = await fetch('/overlay/performance.json', {
          cache: 'no-store', signal: AbortSignal.any([request.signal, AbortSignal.timeout(1200)]),
        });
        const data = res.ok ? await res.json() : null;
        if (!request.signal.aborted) {
          bindCortiPerformance(data,owner);
          if (!data?.available) nextDelay = 10_000;
        }
      } catch {
        if (!request.signal.aborted) {
          cortiPerformanceState = null;
          nextDelay = 10_000;
        }
      } finally {
        cortiPerformanceRequest = null;
      }
    }
    if (!cortiContentDisposed) cortiPerformanceTimer = setTimeout(pollPerformance, nextDelay);
  };
  void pollPerformance();
}
window.cortiViewerContent={setParticlesEnabled:value=>cortiNativeParticles.setEnabled(value),setPerformance:value=>{bindCortiPerformance(value && {...value,available:true},ownPerformanceUuid());},stats:()=>({ysm:cortiYsmPlayers.stats(),maids:cortiMaids.stats(),bodyVisibility:cortiYsmRenderGuard?.diagnostics??null,particles:cortiNativeParticles.stats(),photos:cortiMapPhotos.stats(),textDisplays:cortiTextDisplays.stats(),textDisplayError:cortiTextDisplayError,error:cortiContentError,epoch:cortiContentEpoch})};
window.addEventListener('pagehide',()=>{cortiContentDisposed=true;clearCortiPerformance();clearTimeout(cortiPerformanceTimer);cortiYsmRenderGuard?.dispose();cortiYsmRenderGuard=null;appearanceUi.dispose();cortiYsmPlayers.clear();cortiMaids.clear();cortiNativeParticles.dispose();cortiMapPhotos.dispose();cortiTextDisplays.dispose();cortiContentStatus.remove();cortiHeldMapPreview.dispose();},{once:true});
