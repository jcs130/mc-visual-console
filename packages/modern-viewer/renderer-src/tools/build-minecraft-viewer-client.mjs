import {patchViewerQueueGate} from './viewer-queue-gate.mjs';
import {patchViewerChunkRendering} from './viewer-chunk-rendering-patch.mjs';
import {chunk262Plugin} from './chunk-26.2-compat.mjs';
import {patchRendererMovement} from './minecraft-viewer-movement-patch.mjs';
import {patchRendererMemory} from './minecraft-viewer-memory-patch.mjs';
import {patchViewerProgramReuse} from './viewer-program-reuse.mjs';
import {assertViewerVersion} from '../host/viewer-version.mjs';
import {viewerDataAlias} from './viewer-data-alias.mjs';
import {withViewerMissingMaterial} from './viewer-missing-material.mjs';
import {withJava26_2CompatibleBlockModels} from './viewer-java26-2-models.mjs';
import {withOriginalBlockEntityModels} from './viewer-original-block-entities.mjs';
import {withIntentionalEmptyModels} from './viewer-empty-models.mjs';
import {originalArmorTextures} from './viewer-armor-textures.mjs';
import {patchOriginalWorldBanners,verifyOriginalWorldBannerTextures} from './minecraft-viewer-banner-patch.mjs';
import {patchRendererEntityModels} from './minecraft-viewer-entity-models.mjs';
import {patchRendererSheep,verifySheepTextures} from './minecraft-viewer-sheep-patch.mjs';
/** Build the portable modern viewer source against Minecraft 1.20.6 data. */
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { mkdtemp, mkdir, readFile, copyFile, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { buildBiomeMesherWorker } from './build-minecraft-viewer-biome-worker.mjs'
import { patchAvatarMotion, patchRendererAvatar } from './minecraft-viewer-avatar-patch.mjs'
import { patchBoatSeats, patchBoatPassengers } from './boat-seats.mjs'
import { patchRendererEntityVisibility, patchRendererEntityDamage } from './minecraft-viewer-entity-visibility.mjs'
import { patchRoomOcclusion } from './minecraft-viewer-room-occlusion.mjs'
import { patchRendererPlayerSkin } from './minecraft-viewer-player-skin.mjs'
import { assertMinimapArrowOrientation } from './minecraft-viewer-bundle-check.mjs'
import { normalizeUntintedLeafModels } from './minecraft-viewer-leaf-tints.mjs'
import { writeViewerPages } from '../src/viewer-page.mjs'
import { verifyViewerContentAssets } from './viewer-content-assets.mjs'
import { verifyTextDisplayAssets } from './text-display-assets.mjs'
import { viewerSourceDigest } from './viewer-build-source.mjs'
import { patchObsRendererAlpha } from './minecraft-viewer-obs-alpha.mjs'
import { viewerVersionCss, viewerVersionTexture } from '../host/viewer-version.mjs'
import { prepareItemAppearanceAssets } from './item-appearance-assets.mjs'
import { viewerReactiveModule } from './viewer-reactive-module.mjs'
import { prepareSoundAssetPack } from '../../../../tools/prepare-viewer-assets.mjs'

const [sourceArg, outputArg, ...options] = process.argv.slice(2)
if (!sourceArg || !outputArg) {
  console.error('用法：node tools/build-minecraft-viewer-client.mjs <modern-viewer 源码包> <输出包目录> [--preset=qiandengji] [--no-sounds]')
  process.exit(2)
}
if (options.some(option => !['--preset=qiandengji', '--no-sounds'].includes(option))) throw Error('未知构建选项')
const presetSource = options.includes('--preset=qiandengji')
  ? (await Promise.all(['qiandengji-skills.js', 'qiandengji-guild.js'].map(file =>
    readFile(new URL(`./presets/${file}`, import.meta.url), 'utf8')))).join('\n') : ''
// Presentation presets do not enable the reference package's authored NPC
// identities or game state. Entities retain their streamed vanilla identities/models.
const vanillaPresetModules = {
  'custom-characters.js': `export const CUSTOM_CHARACTER_DEFINITIONS = Object.freeze([]);
    export const resolveCustomCharacterDefinition = () => null;
    export const createCustomCharacter = () => null;`,
  'named-character-identities.js': `export const NAMED_PLAYER_CHARACTER_IDENTITIES = Object.freeze([]);
    export const resolveNamedPlayerCharacterIdentity = () => null;
    export const isNamedPlayerCharacter = () => false;`,
  'character-visual-profiles.js': `export const CHARACTER_VISUAL_PROFILE_SCHEMA_VERSION = 1;
    export const CHARACTER_VISUAL_PROFILES = Object.freeze([]);
    export const getCharacterVisualProfile = () => null;
    export const resolveCharacterVisualProfile = () => null;
    export const createCharacterVisualSignature = () => null;
    export const auditCharacterVisualProfiles = () => [];`,
  'npc-copy.js': `export const villagerIdentityConceptColors = new Map();
    export const NPC_NAMED_ROLE_LABELS = Object.freeze({});
    export const NPC_NAMED_DIALOGUE_LINES = Object.freeze({});
    export const NPC_NAMED_QUEST_TEMPLATES = Object.freeze({});`,
  'npc-portraits.js': `export const CORE_NPC_PORTRAIT_URL = '';
    export const createFallbackNpcPortraitDefinition = () => null;
    export const resolveNpcPortraitSpec = () => null;
    export class NpcPortraitRenderer { clear() {} dispose() {} render() { return null; } }`,
}
const sourceRoot = path.resolve(sourceArg)
const outputRoot = path.resolve(outputArg)
const renderAssets = path.join(outputRoot, 'render-assets')
const sourceManifest = JSON.parse(await readFile(path.join(outputRoot, 'public', 'asset-source.json'), 'utf8'))
const version = sourceManifest.minecraftVersion
// A static inventory thumbnail uses one original frame when the version only exports numbered textures.
const compassIcon = ['compass.png', 'compass_16.png']
  .find(name => Object.hasOwn(sourceManifest.iconHashes ?? {}, name))
const animationManifest = await readFile(path.join(outputRoot, 'public', 'atlas-animations.json'), 'utf8')
  .then(JSON.parse).catch(error => { if (error.code === 'ENOENT') return null; throw error })
if (animationManifest && (animationManifest.minecraftVersion !== version || animationManifest.schemaVersion !== 1)) {
  throw Error('VIEWER_ATLAS_ANIMATION_VERSION_MISMATCH')
}
const armorTextures = await originalArmorTextures(outputRoot,version)
assertViewerVersion(version)
await verifyOriginalWorldBannerTextures(outputRoot,version)
await verifySheepTextures(outputRoot,version)
if (!/^[a-f0-9]{64}$/.test(sourceManifest.clientJarSha256 ?? '')) {
  throw Error('请先从匹配版本的原版客户端 JAR 导出资源')
}
if (!options.includes('--no-sounds')) await prepareSoundAssetPack({ minecraftVersion: version, outputDirectory: outputRoot })
const viewerContent = await verifyViewerContentAssets(outputRoot,sourceManifest.clientJarSha256,{required:version==='1.21.11',version})
const textDisplays = await verifyTextDisplayAssets(outputRoot,sourceManifest.clientJarSha256,version,{required:false})
const itemAppearances = await prepareItemAppearanceAssets(outputRoot, {
  qiandengji: options.includes('--preset=qiandengji'),
  source: fileURLToPath(new URL('../../asset-packs/qiandengji-items-1.20.6/', import.meta.url)),
})
const replacements = {
  'blockStatesModels.json': 'blockStatesModels.json',
  'blocksAtlases.json': 'blocksAtlases.json',
  'itemsAtlases.json': 'itemsAtlases.json',
  'itemDefinitions.json': 'itemDefinitions.json',
  'blocksAtlasLatest.png': 'blocksAtlasLatest.png',
  'blocksAtlasLegacy.png': 'blocksAtlasLatest.png',
  'itemsAtlasLatest.png': 'itemsAtlasLatest.png',
  'itemsAtlasLegacy.png': 'itemsAtlasLatest.png',
}
for (const name of new Set(Object.values(replacements))) {
  if (!(await stat(path.join(renderAssets, name)).catch(() => null))?.isFile()) {
    throw Error(`缺少从 1.20.6 客户端 JAR 导出的渲染资源：${name}`)
  }
}
const sourceRequire = createRequire(path.join(sourceRoot, 'package.json'))
const { build } = sourceRequire('esbuild')
const { polyfillNode } = sourceRequire('esbuild-plugin-polyfill-node')

function correctRendererWorldHeight(source) {
  const sectionLoop = /for\(let ([A-Za-z_$][\w$]*)=this\.worldMinYRender;\1<this\.worldSizeParams\.worldHeight;\1\+=/g
  const matches = [...source.matchAll(sectionLoop)]
  if (matches.length !== 4)
    throw Error(`minecraft-renderer 区块高度循环锚点已变化 (${matches.length})`)
  return source.replace(sectionLoop, (_, variable) =>
    `for(let ${variable}=this.worldMinYRender;${variable}<this.worldSizeParams.minY+this.worldSizeParams.worldHeight;${variable}+=`)
}
const dataPaths = sourceRequire('minecraft-data/minecraft-data/data/dataPaths.json').pc[version]
if (!dataPaths) throw Error('minecraft-data 不支持 1.20.6')

const alias = viewerDataAlias(sourceRequire,version)

const temp = await mkdtemp(path.join(tmpdir(), 'mc-modern-viewer-'))
const aliasFile = path.join(temp, `minecraft-data-${version}.cjs`)
await writeFile(aliasFile, alias)
const clientFile = path.join(sourceRoot, 'src', 'modern-viewer', 'client.js')
// Git's Windows checkout may use CRLF. Anchors describe JavaScript, not EOLs.
const clientSource = (await readFile(clientFile, 'utf8')).replaceAll('\r\n', '\n')
let correctedEntitySkeleton = false
let correctedAvatarMotion = false
const itemIconSource = await readFile(new URL('./minecraft-viewer-item-icon.js', import.meta.url), 'utf8')
const hudTextSource = await readFile(new URL('./minecraft-viewer-hud-text.js', import.meta.url), 'utf8')
const hudSource = await readFile(new URL('./minecraft-viewer-hud.js', import.meta.url), 'utf8')
const motionSource = await readFile(new URL('./minecraft-viewer-motion.js', import.meta.url), 'utf8')
const weaponMotionSource = await readFile(new URL('./minecraft-viewer-weapon-motion.js', import.meta.url), 'utf8')
const shieldSource = await readFile(new URL('./minecraft-viewer-shield.js', import.meta.url), 'utf8')
const entityMotionSource = await readFile(new URL('./minecraft-viewer-entity-motion.js', import.meta.url), 'utf8')
const avatarIntegritySource = await readFile(new URL('./minecraft-viewer-avatar-integrity.js', import.meta.url), 'utf8')
const thirdPersonSwingSource = await readFile(new URL('./minecraft-viewer-third-person-swing.js', import.meta.url), 'utf8')
const droppedItemsSource = await readFile(new URL('./minecraft-viewer-dropped-items.js', import.meta.url), 'utf8')
const castSource = await readFile(new URL('./minecraft-viewer-cast.js', import.meta.url), 'utf8')
const combatSource = await readFile(new URL('./minecraft-viewer-combat.js', import.meta.url), 'utf8')
// agent-visual-overlay.js now owns the tactical canvases and legacy events too.
// Do not install the old independent RAF loop on the same canvas.
const tacticsSource = ''
const eventsSource = await readFile(new URL('./minecraft-viewer-events.js', import.meta.url), 'utf8')
const chatSource = await readFile(new URL('./minecraft-viewer-chat.js', import.meta.url), 'utf8')
const particleSource = await readFile(new URL('./minecraft-viewer-particles.js', import.meta.url), 'utf8')
const contentSource = (await readFile(new URL('./minecraft-viewer-content.js', import.meta.url), 'utf8'))
  .replace("const cortiContentMinecraftVersion = '1.20.6';", `const cortiContentMinecraftVersion = '${version}';`)
const presentationSource = await readFile(new URL('./minecraft-viewer-presentation.js', import.meta.url), 'utf8')
const soundSource = (await readFile(new URL('./minecraft-viewer-sound.js', import.meta.url), 'utf8'))
  .replace("const cortiAudioMinecraftVersion = '1.20.6';", `const cortiAudioMinecraftVersion = '${version}';`)
const biomeStyleSource = await readFile(new URL('./minecraft-viewer-biome-style.js', import.meta.url), 'utf8')
const panelsSource = await readFile(new URL('./minecraft-viewer-panels.js', import.meta.url), 'utf8')
const interactionsSource = await readFile(new URL('./minecraft-viewer-interactions.js', import.meta.url), 'utf8')
const servicePanelSource = await readFile(new URL('./minecraft-viewer-service-panel.js', import.meta.url), 'utf8')
const sheepSource = await readFile(new URL('./minecraft-viewer-sheep.js', import.meta.url), 'utf8')
const paintingFile = path.join(sourceRoot, 'src', 'modern-viewer', 'painting-variants.js')
const paintingSource = (await readFile(paintingFile, 'utf8')).replaceAll('\r\n', '\n')
const paintingRecords = JSON.parse(await readFile(path.join(renderAssets, 'painting-records.json'), 'utf8'))
const changedPaintings = paintingSource.replace(/const records = \[[\s\S]*?\n\];/, `const records = ${JSON.stringify(paintingRecords)};`)
if (changedPaintings === paintingSource) throw Error('modern viewer 画作表格式已变化')
const potionRenderAnchor = '  worldView.emit(isMove ? "entityMoved" : "entity",\n    isMove ? normalized : rendererEntityEquipment(normalized, globalThis.mcData?.itemsByName));'
if (clientSource.split(potionRenderAnchor).length !== 2)
  throw Error('1.20.6 药水实体的渲染入口已变化')
const adaptedClient = clientSource
  .replace('String(version || "1.21.1")', `String(version || "${version}")`)
  .replace('"/textures/1.21.1/entity/villager"', `"/textures/${version}/entity/villager"`)
  // The OBJ uses bottom-origin UVs (face V 0.72–0.88). Three must flip the
  // top-origin 1.20.6 PNG before upload or the face samples transparent legs.
  .replace('  texture.flipY = false;\n  texture.generateMipmaps = false;',
    '  texture.flipY = true;\n  texture.generateMipmaps = false;')
  .replace('    textureHeight: Number.isFinite(textureHeight) ? textureHeight : null,\n    partCounts,',
    '    textureHeight: Number.isFinite(textureHeight) ? textureHeight : null,\n    textureFlippedY: texture?.flipY === true,\n    partCounts,')
  .replace('    && textureHeight === 64\n    && missingParts.length === 0;',
    '    && textureHeight === 64\n    && texture.flipY === true\n    && missingParts.length === 0;')
  .replace('starfield: true,', 'starfield: false,')
  // The reference viewer feeds this value directly into camera displacement
  // (up to 0.9 blocks while sprinting). Keep a subtle first-person stride.
  .replace('  const targetBob = movementState === "NOT_MOVING" ? 0 : movementState === "SPRINTING" ? 0.9 : 0.6;',
    '  const targetBob = movementState === "NOT_MOVING" ? 0 : movementState === "SPRINTING" ? 0.07 : 0.045;')
  .replace('  reactive.itemUsageTicks = state.usingHeldItem === true ? Math.max(1, finiteOr(reactive.itemUsageTicks, 0) + 1) : 0;',
    '  reactive.itemUsageTicks = (state.usingHeldItem === true || (state.usingHeldItem === undefined && cortiRangedUse?.phase === "draw")) ? Math.max(1, finiteOr(reactive.itemUsageTicks, 0) + 1) : 0;')
  .replace('  applyAvatarState();\n  renderInventoryHud();\n  renderMotionHud();',
    '  applyAvatarState();\n  renderCortiSurvivalHud(pendingAvatarState);\n  renderInventoryHud();\n  renderMotionHud();')
  .replace('  updateHandItem("main", equipment?.[0] ?? selectedHotbarItem(state));\n  updateHandItem("off", equipment?.[1]);',
    '  updateHandItem("main", Array.isArray(state.hotbar) ? selectedHotbarItem(state) : equipment?.[0]);\n' +
    '  updateHandItem("off", Object.hasOwn(state, "offhand") ? state.offhand : equipment?.[1]);')
  .replace('if (usesWorldAvatar) handleEntity(entity, entityCache.has(String(entity.id)));',
    'if (usesWorldAvatar) handleEntity(entity, !cortiOwnEquipmentChanged(entity) && entityCache.has(String(entity.id)));')
  .replace('  entityCache.set(id, normalized);',
    '  if (cortiPruneSelfEntities(normalized)) return;\n  entityCache.set(id, normalized);')
  .replace(potionRenderAnchor,
    '  if (!isObservedProjectile(normalized.name) || isObservedArrow(normalized.name))\n' +
    '    worldView.emit(isMove ? "entityMoved" : "entity",\n' +
    '      rendererNameTagEntity(isMove ? normalized : rendererEntityEquipment(normalized, globalThis.mcData?.itemsByName)));')
  .replace('  renderMotionHud();\n}\n\nfunction applyEntityAnimation',
    '  cortiAlignAvatarArmor(state.entity);\n  cortiSyncAvatarShield(state.entity, state.offhand ?? equipment?.[1]);\n  renderMotionHud();\n}\n\nfunction applyEntityAnimation')
  .replace('socket.on("entityAnimation", (event) => applyEntityAnimation(event));',
    'socket.on("digProgress", (event) => cortiApplyDigProgress(event));\n' +
    'socket.on("entityAnimation", (event) => applyEntityAnimation(event));')
  .replace('socket.on("entity", (update) => { if (!isObsOverlay) handleEntity(update, false); });',
    'socket.on("biome", (event) => cortiSetBiome(event));\n' +
    'socket.on("entity", (update) => { if (!isObsOverlay) handleEntity(update, false); });')
  .replaceAll('    maybeApplyVillagerAppearance(entity);',
    '    maybeApplyVillagerAppearance(entity);\n    cortiApplySheepAppearance(entity);')
  .replace('  maybeApplyVillagerAppearance(normalized);',
    '  maybeApplyVillagerAppearance(normalized);\n  cortiApplySheepAppearance(normalized);')
  .replace('    viewer.backend?.backendMethods?.changeHandSwingingState?.(true, event.hand === "left");\n    clearTimeout(handSwingTimer);\n    handSwingTimer = setTimeout(() => {\n      viewer?.backend?.backendMethods?.changeHandSwingingState?.(false, event.hand === "left");\n    }, 280);',
    '    cortiApplyFirstPersonSwing(event);')
  .replace('    rig.trigger("swing", {\n      hand: event.hand === "left" ? "left" : "right",',
    '    rig.trigger("swing", {\n      hand: event.hand === "left" ? "left" : "right",\n' +
    '      style: String((targetId === String(pendingAvatarState?.entity?.id ?? "") ? pendingAvatarState?.entity : entityCache.get(targetId))?.equipment?.[0]?.name ?? "").replace(/^minecraft:/, "").endsWith("_sword") ? "sword" : null,')
  .replace('    enhanceRendererQuality();',
    '    enhanceRendererQuality();\n    cortiInitializeBiomeStyle();\n    cortiInitializeDroppedItems();\n    cortiInitializeWeaponMotion();\n    cortiInitializeShield();')
  .replace('  const { pos, yaw, pitch } = latestPosition;\n  if (usesWorldAvatar) {',
    '  const cameraPose = usesWorldAvatar ? { ...latestPosition, settled: true } : cortiCameraPose(latestPosition, instant);\n  const { pos, yaw, pitch } = cameraPose;\n  if (!cameraPose.settled) scheduleCortiCameraFrame();\n  if (usesWorldAvatar) {')
  .replace('  } else {\n    viewer.updateCamera(\n      pos,',
    '  } else if (!cameraPose.defer) {\n    viewer.updateCamera(\n      pos,')
  .replace('      { instant },\n    );', '      { instant: true },\n    );')
  .replace('    pendingPlayerEntity = { ...pendingPlayerEntity, pos, position: pos, yaw, pitch };',
    '    pendingPlayerEntity = { ...pendingPlayerEntity, pos: latestPosition.pos, position: latestPosition.pos, yaw: latestPosition.yaw, pitch: latestPosition.pitch };')
  .replace('    pitch: finiteOr(data?.pitch, usesWorldAvatar ? -0.22 : 0),\n  };',
    '    pitch: finiteOr(data?.pitch, usesWorldAvatar ? -0.22 : 0),\n    teleport: data?.teleport === true,\n  };')
  .replace('    installDungeonInteractions();', '    // 只读画面不显示可操作交互。')
  .replace('    installDungeonContextMenu();', '    // 只读画面不显示游戏操作菜单。')
  .replaceAll('installNpcGameplay();', '/* 宿主提供 NPC 交互，移除参考项目的本地玩法层。 */')
  .replace('地牢 2.5D 视角；悬停识别对象，接管后点击地面移动，右键或长按目标选择详情、走近、攻击或使用，滚轮缩放', '地牢 2.5D 只读观察视角；滚轮缩放')
  .replaceAll('灯守', 'Minecraft 玩家')
const changedClient = patchRoomOcclusion(adaptedClient)
if (changedClient === clientSource || !changedClient.includes(`String(version || "${version}")`)
    || !clientSource.includes('starfield: true,')
    || !changedClient.includes('  const targetBob = movementState === "NOT_MOVING" ? 0 : movementState === "SPRINTING" ? 0.07 : 0.045;')
    || !changedClient.includes('state.usingHeldItem === undefined && cortiRangedUse?.phase === "draw"')
    || !clientSource.includes('  applyAvatarState();\n  renderInventoryHud();\n  renderMotionHud();')
    || !changedClient.includes('cortiCameraPose(latestPosition, instant);')
    || !changedClient.includes('else if (!cameraPose.defer)')
    || !changedClient.includes('viewer.updateCamera(resolvedTarget?.position || pos, orbitYaw, orbitPitch, { instant: true });')
    || !changedClient.includes('teleport: data?.teleport === true,')
    || !changedClient.includes('socket.on("viewerReset"')
    || !changedClient.includes('socket.on("digProgress"')
    || !changedClient.includes('socket.on("biome"')
    || !changedClient.includes('Array.isArray(state.hotbar) ? selectedHotbarItem(state) : equipment?.[0]')
    || !changedClient.includes('cortiOwnEquipmentChanged(entity)')
    || !changedClient.includes('  if (cortiPruneSelfEntities(normalized)) return;\n  entityCache.set(id, normalized);')
    || !changedClient.includes('  cortiAlignAvatarArmor(state.entity);\n  cortiSyncAvatarShield(state.entity, state.offhand ?? equipment?.[1]);')
    || !changedClient.includes('from "./room-visibility.js"')
    || !changedClient.includes('cutoffWorldY: roomCutoffWorldY(avatar.y, dungeonRoofState.active),')
    || !changedClient.includes('deepRoof || trace.occluded || roomCeiling || unsupportedBody,')
    || !changedClient.includes('patchCutawayMaterial(material, dungeonVisibilityUniforms)')
    || !changedClient.includes('installDungeonObserverControls({')
    || changedClient.includes('    record.mode = "plane";')
    || !changedClient.includes('${item.enchanted === true}` : "empty";')
    || !changedClient.includes('${itemAppearanceKey(item)}:${paperItemAppearances.revision}:')
    || !changedClient.includes('    cortiApplySheepAppearance(entity);')
    || !changedClient.includes('  cortiApplySheepAppearance(normalized);')
    || !changedClient.includes('    cortiApplyFirstPersonSwing(event);')
    || !changedClient.includes('style: String((targetId === String(pendingAvatarState?.entity?.id ?? "")')
    || !changedClient.includes('    cortiInitializeWeaponMotion();\n    cortiInitializeShield();')
    || !clientSource.includes('  texture.flipY = false;\n  texture.generateMipmaps = false;')
    || !changedClient.includes('  texture.flipY = true;\n  texture.generateMipmaps = false;')
    || !changedClient.includes('    textureFlippedY: texture?.flipY === true,')
    || !changedClient.includes('    && texture.flipY === true\n    && missingParts.length === 0;')
    || !changedClient.includes('    cortiInitializeBiomeStyle();\n    cortiInitializeDroppedItems();')
    || !changedClient.includes('  if (pendingBlockEntities) worldView.emit("blockEntities", pendingBlockEntities);\n  for (const event of pendingChunks.values())')) {
  throw Error('modern viewer 源码版本锚点已变化')
}
const clientWithHud = `import * as CortiThree from "three";\nimport { InventoryPlayerPreview, createInventoryPreviewFallback } from "./inventory-player-preview.js";\nimport { createSvcVoicePlayback as cortiCreateSvcVoicePlayback } from "./svc-voice-playback.js";\n${changedClient}\nglobalThis.THREE = CortiThree;\n${presetSource}\n${itemIconSource}\n${hudTextSource}\n${hudSource}\n${motionSource}\n${weaponMotionSource}\n${shieldSource}\n${entityMotionSource}\n${avatarIntegritySource}\n${droppedItemsSource}\n${biomeStyleSource}\n${panelsSource}\n${interactionsSource}\n${servicePanelSource}\n${sheepSource}\n${castSource}\n${combatSource}\n${tacticsSource}\n${chatSource}\n${eventsSource}\n${particleSource}\n${contentSource}\n${presentationSource}\n${soundSource}\n`

await mkdir(path.join(outputRoot, 'dist'), { recursive: true })
await mkdir(path.join(outputRoot, 'public'), { recursive: true })
const buildResult = await build({
  entryPoints: [clientFile], bundle: true, define: {
    'process.env.NODE_ENV': '"production"',
    'globalThis.bundledAtlasAnimationManifest': JSON.stringify(animationManifest),
    'globalThis.bundledCompassIcon': JSON.stringify(compassIcon ? `/icons/${compassIcon}` : null),
    'globalThis.itemAppearancePackAvailable': JSON.stringify(itemAppearances !== null),
  },
  format: 'esm', legalComments: 'none', loader: { '.png': 'dataurl' }, minify: true,
  outfile: path.join(outputRoot, 'dist', 'modern-viewer.js'), platform: 'browser',
  plugins: [chunk262Plugin,
    await viewerReactiveModule(sourceRoot),
    { name: 'cortico-minecraft-1.20.6', setup(context) {
      context.onResolve({ filter: /^minecraft-data$/ }, () => ({ path: aliasFile }))
      // Some optional model loaders bundle older, private copies of Three.
      // Target only the renderer's pinned release.
      const threeBuild = path.dirname(sourceRequire.resolve('three'))
      context.onLoad({ filter: /[\\/]three[\\/]build[\\/]three\.module\.js$/ }, async ({path:file}) => {
        if (path.dirname(file) !== threeBuild) return
        return {contents: patchViewerProgramReuse(await readFile(file, 'utf8')), loader: 'js', resolveDir: threeBuild}
      })
      context.onResolve({ filter: /^mc-assets\/dist\// }, ({ path: request }) => {
        const file = request.slice('mc-assets/dist/'.length)
        const legacyTexture = file.match(/^other-textures\/(?:latest|1\.21\.2)\/(.+\.png)$/)
        if (legacyTexture) {
          const local = path.join(outputRoot, 'public', viewerVersionTexture('textures/' + legacyTexture[1], version))
          return { path: local }
        }
        return replacements[file] ? { path: path.join(renderAssets, replacements[file]) } : undefined
      })
      context.onLoad({ filter: /[\\/]render-assets[\\/]blockStatesModels\.json$/ }, async ({ path: file }) => ({
        contents: JSON.stringify(withViewerMissingMaterial(withJava26_2CompatibleBlockModels(withIntentionalEmptyModels(await withOriginalBlockEntityModels(normalizeUntintedLeafModels(JSON.parse(await readFile(file, 'utf8'))), version),version,{originalBanners:true}), version))),
        loader: 'json',
      }))
      context.onResolve({ filter: /^valtio\/utils$/ }, () => ({ path: path.join(sourceRoot, 'src', 'modern-viewer', 'valtio-utils-shim.js') }))
      context.onLoad({ filter: /[\\/]presets[\\/]qiandengji[\\/][^\\/]+\.js$/ }, async ({ path: file }) => {
        const name = path.basename(file)
        if (vanillaPresetModules[name]) return { contents: vanillaPresetModules[name], loader: 'js', resolveDir: path.dirname(file) }
        if (name !== 'npc-gameplay.js') throw Error(`未处理的服务器预设模块：${name}`)
        const original = (await readFile(file, 'utf8')).replaceAll('\r\n', '\n')
        const loreTable = /export const ORIGINAL_NPC_LORE = Object\.freeze\(\[[\s\S]*?\n\]\);/
        if (!loreTable.test(original)) throw Error('NPC 本地故事表源码锚点已变化')
        return { contents: original.replace(loreTable, 'export const ORIGINAL_NPC_LORE = Object.freeze([]);'), loader: 'js', resolveDir: path.dirname(file) }
      })
      context.onLoad({ filter: /[\\/]modern-viewer[\\/]client\.js$/ }, () => ({ contents: viewerVersionCss(clientWithHud, version), loader: 'js', resolveDir: path.dirname(clientFile) }))
      context.onLoad({ filter: /[\\/]modern-viewer[\\/]avatar-motion\.js$/ }, async ({ path: file }) => {
        correctedAvatarMotion = true
        return { contents: patchAvatarMotion((await readFile(file, 'utf8')).replaceAll('\r\n', '\n'), thirdPersonSwingSource),
          loader: 'js', resolveDir: path.dirname(file) }
      })
      context.onLoad({ filter: /[\\/]minecraft-renderer[\\/]dist[\\/]minecraft-renderer\.js$/ }, async ({ path: file }) => {
        let original = patchRendererSheep(patchViewerQueueGate(await readFile(file, 'utf8')), version)
        original = patchRendererEntityModels(original, version)
        // These are the legacy geometry's default texture keys. Leave explicit server overrides intact.
        if (version === '1.21.11') {
          for (const animal of ['pig', 'cow']) {
            const file = `entity/${animal}/temperate_${animal}.png`
            await stat(path.join(outputRoot, 'public', 'textures', version, file))
            const old = `default:"textures/entity/${animal}/${animal}"`
            if (!original.includes(old)) throw Error('VIEWER_DEFAULT_ANIMAL_TEXTURE_ANCHOR:' + animal)
            original = original.replace(old, `default:"/textures/${version}/${file}"`)
          }
        }
        const anchor = 'for(let _ of t.bones)_.parent&&c[_.parent]?c[_.parent].add(c[_.name]):p.push(c[_.name]);'
        const glintAnchor = 'this.lastUpdate&&s-this.lastUpdate>50&&this.replaceItemModel(this.lastHeldItem)'
        const equipmentAnchor = 'this.applyEntityRenderHints(i,e),this.updateEntityEquipment(i,e);'
        const itemFallbackAnchor = 'let l=a=>a.top??a;'
        const itemUnknownAnchor = 'return o??(o=l(e.currentResources.itemsRenderer.getItemTexture("unknown"))),"type"in o?'
        if (!original.includes(anchor) || !original.includes(glintAnchor) || !original.includes(equipmentAnchor) ||
            !original.includes(itemFallbackAnchor) || !original.includes(itemUnknownAnchor)) throw Error('minecraft-renderer 源码锚点已变化')
        correctedEntitySkeleton = true
        const corrected = patchViewerChunkRendering(correctRendererWorldHeight(patchRendererAvatar(original.replace(anchor, `for(let _ of t.bones)if(_.parent&&c[_.parent]){
          let pivot=t.bones.find(entry=>entry.name===_.parent)?.pivot;
          if(pivot){c[_.name].position.x-=pivot[0];c[_.name].position.y-=pivot[1];c[_.name].position.z-=pivot[2]}
          c[_.parent].add(c[_.name])
        }else p.push(c[_.name]);`).replace(glintAnchor,
          'this.lastUpdate&&s-this.lastUpdate>50&&(!this.lastHeldItem.fullItem?.enchanted||this.worldRenderer.playerStateReactive.itemUsageTicks>0)&&this.replaceItemModel(this.lastHeldItem)')
          .replace(equipmentAnchor, 'this.applyEntityRenderHints(i,e),(!t||s)&&this.updateEntityEquipment(i,e);')
          .replace(itemFallbackAnchor, 'let l=a=>a?.top??a;')
          .replace(itemUnknownAnchor,
            'return o??(o=l(e.currentResources.itemsRenderer.getItemTexture("unknown"))),o??={type:"gui",slice:[0,0,16,16]},"type"in o?' ))));
        return { contents: patchRendererMemory(patchOriginalWorldBanners(patchObsRendererAlpha(patchRendererPlayerSkin(patchRendererEntityDamage(patchRendererEntityVisibility(patchRendererMovement(patchBoatPassengers(patchBoatSeats(corrected))))))),version)), loader: 'js', resolveDir: path.dirname(file) }
      })
      context.onLoad({ filter: /[\\/]modern-viewer[\\/]painting-variants\.js$/ }, () => ({ contents: changedPaintings, loader: 'js', resolveDir: path.dirname(paintingFile) }))
      context.onLoad({ filter: /[\\/]modern-viewer[\\/]player-skins\.js$/ }, () => ({
        contents: `import texture from ${JSON.stringify(path.join(outputRoot, 'public', 'textures', version, 'entity', 'player', 'wide', 'steve.png'))};
          export const DEFAULT_PLAYER_SKIN_ID = 'minecraft-default';
          export const PLAYER_SKINS = Object.freeze([{ id: 'minecraft-default', label: '原版角色', model: 'classic', texture }]);
          export const isPlayerSkinId = value => value === 'minecraft-default';
          export const resolvePlayerSkin = () => PLAYER_SKINS[0];`,
        loader: 'js', resolveDir: sourceRoot,
      }))
      context.onLoad({ filter: /[\\/]modern-viewer[\\/]armor-textures\.js$/ }, async ({path:file}) => ({
        contents:(await readFile(file,'utf8')).replace('const ORIGINAL_ARMOR_TEXTURES = {};',`const ORIGINAL_ARMOR_TEXTURES = ${JSON.stringify(armorTextures)};`),
        loader:'js',resolveDir:path.dirname(file),
      }))
      context.onLoad({ filter: /[\\/]modern-viewer[\\/]player-models\.js$/ }, () => ({
        contents: `export const DEFAULT_PLAYER_MODEL_ID = 'minecraft-classic';
          export const PLAYER_MODELS = Object.freeze([{ id: 'minecraft-classic', label: '原版方块人',
            kind: 'minecraft-classic', assetId: null, presentation: 'classic', accent: 'pixel' }]);
          export const isPlayerModelId = value => value === 'minecraft-classic';
          export const resolvePlayerModel = () => PLAYER_MODELS[0];`,
        loader: 'js', resolveDir: sourceRoot,
      }))
      context.onLoad({ filter: /[\\/]modern-viewer[\\/][^\\/]+\.js$/ }, async ({ path: file }) => ({
        contents: viewerVersionCss(await readFile(file, 'utf8'), version), loader: 'js', resolveDir: path.dirname(file),
      }))
    } },
    polyfillNode({ globals: { buffer: true, process: false } }),
  ],
  metafile: true, sourcemap: false, target: ['chrome103', 'edge103', 'firefox102', 'safari15.4'],
})
const inputs = Object.keys(buildResult.metafile.inputs).map(name => name.replaceAll('\\', '/'))
if (!correctedEntitySkeleton) throw Error('minecraft-renderer 骨架修正未进入浏览器构建')
if (!correctedAvatarMotion) throw Error('第三人称挥剑动作未进入浏览器构建')
for (const filename of ['blockStatesModels.json', 'blocksAtlases.json', 'itemsAtlases.json',
  'blocksAtlasLatest.png', 'itemsAtlasLatest.png', 'itemDefinitions.json']) {
  if (!inputs.some(name => name.endsWith(`/render-assets/${filename}`))) {
    throw Error(`渲染 bundle 未使用 1.20.6 导出文件：${filename}`)
  }
}
if (inputs.some(name => /mc-assets\/dist\/(?:blocksAtlases|itemsAtlases|blockStatesModels|itemDefinitions)\.json$/.test(name))) {
  throw Error('渲染 bundle 混入了 mc-assets 自带的其他版本数据')
}

for (const name of ['mesherWasm.js', 'threeWorker.js', 'minecraft-renderer.js', 'minecraft-renderer.js.meta.json']) {
  const packaged = path.join(sourceRoot, 'public', name)
  const deployed = path.join(outputRoot, 'public', name)
  if ((await stat(packaged).catch(() => null))?.isFile()) await copyFile(packaged, deployed)
  else {
    // Published minecraft-renderer contains these baseline workers. A clean
    // checkout must not depend on a previously generated local public folder.
    const dependency = path.join(path.dirname(sourceRequire.resolve('minecraft-renderer/package.json')), 'dist', name)
    if (!(await stat(dependency).catch(() => null))?.isFile()) throw Error(`minecraft-renderer 缺少基础资源：${name}`)
    await copyFile(dependency, deployed)
  }
}
const biomeWorker = await buildBiomeMesherWorker(sourceRoot, outputRoot, aliasFile, version)
await mkdir(path.join(outputRoot, 'public', 'character-assets'), { recursive: true })
await writeFile(path.join(outputRoot, 'public', 'character-assets', 'manifest.json'), '{"schemaVersion":1,"assets":[]}\n')
const browserBundle = await readFile(path.join(outputRoot, 'dist', 'modern-viewer.js'))
assertMinimapArrowOrientation(browserBundle)
const browserBundleSha256 = createHash('sha256').update(browserBundle).digest('hex')
const mesherSha256 = createHash('sha256').update(await readFile(biomeWorker.outputFile)).digest('hex')
// Existing overlays have their own provenance and audio manifests. Keep
// their checksums synchronized without inventing a second source manifest.
const assetsPath = path.join(outputRoot, 'viewer-assets.json')
const assets = await readFile(assetsPath, 'utf8').then(JSON.parse).catch(error => {
  if (error.code !== 'ENOENT') throw error
})
if (assets) {
  if (assets.minecraftVersion !== version) throw Error('viewer-assets Minecraft version mismatch')
  await writeFile(assetsPath, JSON.stringify({ ...assets, browserBundleSha256, mesherSha256 }, null, 2) + '\n')
}
await writeViewerPages(outputRoot)
await writeFile(path.join(outputRoot, 'viewer-client.json'), `${JSON.stringify({
  minecraftVersion: version, clientJarSha256: sourceManifest.clientJarSha256,
  runtimeRegistryVersion: 1,
  browserBundleSha256, mesherSha256, biomeCount: biomeWorker.biomeCount,
  buildSource: await viewerSourceDigest(sourceRoot),
  preset: options.includes('--preset=qiandengji') ? 'qiandengji' : null,
  viewerContent,
  textDisplays,
  itemAppearances,
  armorTextures,
})}\n`)
console.log(`${version} modern viewer 已生成：${outputRoot}`)
