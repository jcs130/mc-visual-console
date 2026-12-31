import * as THREE from 'three';
import { createNativeBedrockModel } from '../native-viewer/native-entity-model-bedrock.js';
import { animatePaperMaid, batchMaidGeometry, originalMaidGeometry } from '../native-viewer/native-paper-maid.js';
import { createPaperYsmActor, paperYsmHeadAnchor, alignBoatHips } from './paper-ysm.js';
import { isDowned, verifiedBodyState } from './avatar-motion.js';
import { proneBodyOffset } from './paper-ysm-rest-pose.js';
import { sha256Bytes } from './item-appearances.js';

const SHA = /^[a-f0-9]{64}$/;
const TLM_JAR_SHA256 = 'f6db04195820c8508704277ea76d63723804ff236a7b780369ba59ebe5cd9c27';
const decodeBase64 = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const radToDeg = value => Number.isFinite(value) ? value * 180 / Math.PI : 0;
const MAID_CACHE_MS = 6000;
const MAID_CACHE_LIMIT = 8;
const sameAppearance = (a, b) => a.uuid === b.uuid && a.epoch === b.epoch &&
  a.maidId === b.maidId && a.modelId === b.modelId && a.asset?.available === b.asset?.available &&
  a.asset?.format === b.asset?.format && a.asset?.modelId === b.asset?.modelId &&
  a.asset?.bundleSha256 === b.asset?.bundleSha256 && a.asset?.texture === b.asset?.texture;
const nativeMaid = entity => entity && entity.isValid !== false && entity.name !== 'player' &&
  entity.type !== 'player' && (entity.name === 'allay' || entity.name === 'minecraft:allay' ||
    entity.name === 'touhou_little_maid:maid' || entity.companionKind === 'maid');
const armorLayer = node => /^(?:geometry_)?armor_/.test(node.name);

async function sha256Hex(bytes) {
  if (globalThis.crypto?.subtle) {
    const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(hash)].map(v => v.toString(16).padStart(2, '0')).join('');
  }
  return sha256Bytes(bytes);
}

async function loadMaidTexture(file) {
  const url = URL.createObjectURL(new Blob([decodeBase64(file.base64)], { type: 'image/png' }));
  try {
    return await new THREE.TextureLoader().loadAsync(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function maidEquipmentFlags(equipment) {
  const list = Array.isArray(equipment) ? equipment : [];
  const has = index => {
    const item = list[index];
    return !!(item && item.name && item.name !== 'air' && (item.count === undefined || item.count > 0));
  };
  return {
    hasMainHand: has(0),
    hasHelmet: has(5),
    hasChestPlate: has(4),
    hasLeggings: has(3),
    hasBoots: has(2),
  };
}

/**
 * Mounts original 3D Touhou Little Maid (Bedrock 1.10/1.12) or YSM maid models
 * onto live Mineflayer-projected Allay companion entities in modern-viewer,
 * while suppressing the floating full-size vanilla humanoid armor glitch on all Allays.
 */
export class ModernViewerMaids {
  constructor({ entity, rendered, entityIds, fetcher = fetch, presentation = () => null, clock = () => performance.now() } = {}) {
    this.entity = entity;
    this.rendered = rendered;
    this.entityIds = entityIds ?? (() => []);
    this.fetcher = fetcher === globalThis.fetch ? (...args) => globalThis.fetch(...args) : fetcher;
    this.presentation = presentation;
    this.clock = clock;
    this.states = new Map();
    this.bundles = new Map();
    this.actors = new Map();
    this.detached = new Map();
    this.armor = new Map();
    this.pending = new Map();
    this.failures = new Map();
    this.motion = new Map();
    this.swings = new Map();
    this.swingSequence = 0;
    this.nametags = new WeakMap();
    this.sequence = 0;
  }

  action(event, now = this.clock()) {
    if (event?.animation !== 'oneSwing' || event.isSelf || event.id == null) return false;
    const entity = this.entity(event.id);
    const uuid = entity?.uuid?.toLowerCase(), row = this.states.get(uuid);
    if (!row || entity.isValid === false || entity.bodyState?.canAct === false ||
        String(entity.id) !== String(event.id) || (event.uuid && event.uuid !== uuid) ||
        (Number.isSafeInteger(row.entityId) && row.entityId !== entity.id)) return false;
    const prior = this.swings.get(uuid);
    // A native swing and its hit notification can arrive in either order.
    if (prior?.id === entity.id && now - prior.at < 180) return true;
    this.swings.set(uuid, { id: entity.id, hand: event.hand === 'left' ? 'offhand' : 'mainhand',
      at: now, sequence: ++this.swingSequence });
    return true;
  }

  swingFor(uuid, entity, now) {
    const swing = this.swings.get(uuid);
    if (!swing) return;
    const ageSeconds = Math.max(0, now - swing.at) / 1000;
    if (swing.id !== entity.id || entity.bodyState?.canAct === false || ageSeconds >= .5) {
      this.swings.delete(uuid);
      return;
    }
    return { hand: swing.hand, sequence: swing.sequence, ageSeconds };
  }

  state(row) {
    if (!row || row.schemaVersion !== 1 || typeof row.uuid !== 'string') return;
    const uuid = row.uuid.toLowerCase();
    row = { ...row, uuid };
    const previous = this.states.get(uuid) ?? this.detached.get(uuid)?.row;
    if (previous && !sameAppearance(previous, row)) this.unmount(uuid);
    else if (previous && previous.entityId !== row.entityId) this.park(uuid);
    if (this.states.size < 32 || this.states.has(uuid)) {
      this.states.set(uuid, row);
    }
  }

  remove(uuid) {
    if (typeof uuid !== 'string') return;
    const key = uuid.toLowerCase();
    // Range exits and actual despawns use the same remove event. Keep only
    // detached geometry; a fresh state AND a live entity are needed to remount.
    this.park(key);
    this.pending.delete(key);
    this.failures.delete(key);
    this.states.delete(key);
    this.swings.delete(key);
    this.motion.delete(key);
  }

  clear() {
    for (const uuid of this.states.keys()) this.unmount(uuid);
    this.states.clear();
    this.swings.clear();
    for (const uuid of this.detached.keys()) this.unmount(uuid);
    for (const [part, original] of this.armor) part.visible = original.visible;
    this.armor.clear();
    this.sequence++;
  }

  unmount(uuid) {
    this.swings.delete(uuid);
    const mounted = this.actors.get(uuid);
    if (mounted) {
      this.restore(mounted);
      mounted.actor.dispose();
      this.actors.delete(uuid);
    }
    this.detached.get(uuid)?.actor.dispose();
    this.detached.delete(uuid);
    this.motion.delete(uuid);
    this.pending.delete(uuid);
    this.failures.delete(uuid);
  }

  restore(mounted) {
    mounted.actor.root.removeFromParent();
    for (const [child, visible] of mounted.hidden) child.visible = visible;
    mounted.rendered.traverse(part => {
      const saved = this.nametags.get(part);
      if (saved) {
        part.position.copy(saved);
        this.nametags.delete(part);
      }
    });
  }

  park(uuid) {
    this.swings.delete(uuid);
    const mounted = this.actors.get(uuid);
    if (!mounted) return;
    this.restore(mounted);
    this.actors.delete(uuid);
    this.motion.delete(uuid);
    this.cacheDetached(uuid, mounted.actor);
  }

  cacheDetached(uuid, actor) {
    this.detached.set(uuid, { actor, row: this.states.get(uuid), until: this.clock() + MAID_CACHE_MS });
    if (this.detached.size > MAID_CACHE_LIMIT) this.unmount(this.detached.keys().next().value);
  }

  attach(uuid, actor, rendered) {
    actor.root.removeFromParent();
    const hidden = new Map();
    this.hideVanilla(rendered, actor.root, hidden);
    rendered.add(actor.root);
    const row = this.states.get(uuid), entity = this.resolveEntityForState(row);
    if (entity && (isDowned(entity.bodyState) || actor.downed)) {
      const now = this.clock();
      actor.update(entity, row, this.sampleMotion(uuid, entity, now), now);
    }
    const record = { actor, rendered, hidden, anchorAt: null, anchor: null };
    this.actors.set(uuid, record);
    return record;
  }

  async fetchTlmBundle(asset) {
    const key = asset?.bundleSha256;
    if (!SHA.test(key ?? '') || !Number.isSafeInteger(asset?.bytes) || asset.bytes < 1 || asset.bytes > 6 * 1024 * 1024) {
      throw Error('TLM_ASSET_METADATA_INVALID');
    }
    if (this.bundles.has(key)) return this.bundles.get(key);
    const work = (async () => {
      const fetchFn = this.fetcher;
      const response = await fetchFn(`/api/server-appearance/assets/${key}.json`);
      if (!response.ok) throw Error(`TLM_ASSET_HTTP_${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length !== asset.bytes || await sha256Hex(bytes) !== key) throw Error('TLM_ASSET_HASH_MISMATCH');
      const bundle = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      if (bundle.schemaVersion !== 1 || bundle.format !== 'tlm-bedrock-original' || bundle.jarSha256 !== TLM_JAR_SHA256) {
        throw Error('TLM_BUNDLE_INVALID');
      }
      for (const [name, file] of Object.entries(bundle.files ?? {})) {
        if (!name.startsWith('assets/') || name.includes('..') || /[:\\]/.test(name) || typeof file?.base64 !== 'string') {
          throw Error('TLM_ORIGINAL_FILE_INVALID');
        }
        const data = decodeBase64(file.base64);
        if (data.length !== file.bytes || await sha256Hex(data) !== file.sha256) throw Error('TLM_ORIGINAL_FILE_HASH_MISMATCH');
      }
      const json = name => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decodeBase64(bundle.files[name].base64)));
      if (![bundle.pack, bundle.model, bundle.texture].every(k => bundle.files[k])) throw Error('TLM_BUNDLE_FILES_MISSING');
      const definitions = json(bundle.pack).model_list?.filter(r => r.model_id === bundle.definitionId);
      if (definitions?.length !== 1) throw Error('TLM_DEFINITION_MISSING');
      const rawDef = definitions[0];
      // GeckoLib .json animation clips are not evaluated by animatePaperMaid;
      // drop .json entries so the model falls back cleanly to standard TLM Bedrock animations.
      const safeAnim = Array.isArray(rawDef.animation)
        ? rawDef.animation.filter(id => typeof id === 'string' && !id.endsWith('.json'))
        : undefined;
      const definition = { ...rawDef, animation: safeAnim?.length ? safeAnim : undefined };
      return { bundle, definition, geometry: originalMaidGeometry(json(bundle.model)) };
    })();
    this.bundles.set(key, work);
    while (this.bundles.size > 16) this.bundles.delete(this.bundles.keys().next().value);
    try {
      return await work;
    } catch (error) {
      if (this.bundles.get(key) === work) this.bundles.delete(key);
      throw error;
    }
  }

  async createBedrockMaidActor(row) {
    const { bundle, definition, geometry } = await this.fetchTlmBundle(row.asset);
    const texture = await loadMaidTexture(bundle.files[bundle.texture]);
    texture.flipY = true;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    const material = new THREE.MeshLambertMaterial({ map: texture, side: THREE.DoubleSide, alphaTest: 0.1 });
    let model, batch, disposed = false, proneOffset = null;
    const root = new THREE.Group(), orientation = new THREE.Group(), content = new THREE.Group();
    root.name = 'modern-viewer-tlm-maid';
    root.add(orientation);
    orientation.add(content);
    orientation.scale.set(-1, -1, 1);
    content.position.y = -1.501;
    try {
      model = createNativeBedrockModel(geometry, material, { maxBones: 512, maxCubesPerBone: 256 });
      content.add(model.root);
      batch = batchMaidGeometry(model, material);
      const scale = Number.isFinite(definition.render_entity_scale) && definition.render_entity_scale > 0 && definition.render_entity_scale <= 8
        ? definition.render_entity_scale : 1;
      root.scale.setScalar(scale);
      let presentationSignature = '';
      const assetInfo = {
        modelId: bundle.modelId,
        source: 'tlm-bedrock-original',
        jarSha256: TLM_JAR_SHA256,
        bundleSha256: row.asset.bundleSha256,
        cubeCount: model.cubeCount,
        boneCount: model.bones.size,
        drawCalls: batch.drawCalls,
      };
      return {
        root,
        model,
        assetInfo,
        setPresentation(policy) {
          if (!policy) return;
          const shadows = policy.shadows === true;
          const sig = String(shadows);
          if (sig === presentationSignature) return;
          presentationSignature = sig;
          model.root.traverse(part => { if (part.isMesh) { part.castShadow = shadows; part.receiveShadow = shadows; } });
        },
        update(entity, maidRow, motionState, now) {
          if (disposed) return;
          const eq = maidEquipmentFlags(entity.equipment);
          const downed = this.downed = isDowned(entity.bodyState);
          const ageTicks = downed ? 0 : (now / 50) % 100000;
          const bodyYaw = radToDeg(entity.yaw ?? 0);
          const headYaw = radToDeg(entity.headYaw ?? entity.yaw ?? 0);
          const pitch = -radToDeg(entity.pitch ?? 0);
          const state = {
            uuid: maidRow.uuid,
            ageTicks,
            bodyYaw,
            headYaw: downed ? bodyYaw : headYaw,
            pitch: downed ? 0 : pitch,
            sitting: !downed && maidRow.sitting === true,
            passenger: !downed && entity.riding === true,
            sleeping: false,
            begging: false,
            armRise: false,
            attackAnim: motionState.swing ? Math.min(1, motionState.swing.ageSeconds / .36) % 1 : 0,
            offhandSwing: motionState.swing?.hand === 'offhand',
            usingItem: false,
            offhandUse: false,
            swingTime: motionState.swing && motionState.swing.ageSeconds < .36 ? 1 + Math.floor(motionState.swing.ageSeconds * 20) : 0,
            task: downed ? 'touhou_little_maid:idle' : maidRow.taskId ?? 'touhou_little_maid:idle',
            backpack: 'touhou_little_maid:empty',
            ...eq,
          };
          const anim = animatePaperMaid(model, definition, state, {
            walk: {
              position: motionState.limbPos,
              speed: motionState.limbSpeed,
              speedOld: motionState.limbSpeedOld,
            },
          }, 0);
          root.position.set(0, 0, 0);
          root.rotation.set(downed ? Math.PI/2 : 0, 0, 0);
          content.position.y = -1.501 + anim.translateY;
          root.visible = !((Number(entity.metadata?.[0]) || 0) & 32);
          if (downed && root.visible) root.position.copy(proneOffset ??= proneBodyOffset(root));
          if (!downed) proneOffset = null;
        },
        headAnchor() {
          return paperYsmHeadAnchor(model, root);
        },
        dispose() {
          if (disposed) return;
          disposed = true;
          root.removeFromParent();
          model.dispose();
          batch.dispose();
          material.dispose();
          texture.dispose();
          root.clear();
        },
      };
    } catch (error) {
      model?.dispose();
      batch?.dispose();
      material.dispose();
      texture.dispose();
      root.clear();
      throw error;
    }
  }

  async createYsmMaidActor(row) {
    const key = row.asset?.bundleSha256;
    if (!SHA.test(key ?? '')) throw Error('TLM_YSM_HASH_INVALID');
    const fetchFn = this.fetcher;
    const response = await fetchFn(`/api/server-appearance/assets/${key}.json`);
    if (!response.ok) throw Error(`TLM_YSM_HTTP_${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (await sha256Hex(bytes) !== key) throw Error('TLM_YSM_HASH_MISMATCH');
    const bundle = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    const inner = await createPaperYsmActor(bundle, row.asset.texture, {
      loadTexture: url => loadMaidTexture({ base64: url.slice('data:image/png;base64,'.length) }),
    });
    const root = new THREE.Group();
    root.name = 'modern-viewer-ysm-maid';
    root.add(inner.root);
    let disposed = false;
    return {
      root,
      model: inner.model,
      assetInfo: { ...inner.assetInfo, source: 'tlm-ysm-original', bundleSha256: key },
      setPresentation: policy => inner.setPresentation?.(policy),
      update(entity, maidRow, motionState, now) {
        if (disposed) return;
        const bodyState = verifiedBodyState(entity.bodyState);
        this.downed = isDowned(bodyState);
        const motion = {
          bodyState,
          horizontalSpeed: motionState.speed,
          swing: motionState.swing,
          headPitchDegrees: -radToDeg(entity.pitch ?? 0),
          riding: entity.riding === true && bodyState?.canAct !== false,
          vehicleType: entity.riding ? entity.vehicleType : null,
          equipment: entity.equipment,
          pose: maidRow.sitting ? 'sitting' : 'standing',
        };
        inner.animate({ renderedYaw: entity.yaw ?? 0, pitch: entity.pitch ?? 0, equipment: entity.equipment, motion }, now);
        root.position.set(0, 0, 0);
        root.rotation.set(0, 0, 0);
        if (motion.riding && /(?:^|:|_)(?:boat|raft)$/.test(entity.vehicleType ?? '')) {
          alignBoatHips(inner.model, root);
        }
        root.visible = !((Number(entity.metadata?.[0]) || 0) & 32);
      },
      headAnchor: () => inner.headAnchor?.() ?? null,
      dispose() {
        if (disposed) return;
        disposed = true;
        inner.dispose();
        root.removeFromParent();
        root.clear();
      },
    };
  }

  sampleMotion(uuid, entity, now) {
    const prev = this.motion.get(uuid) ?? { pos: null, at: now, movedAt: 0, speed: 0, limbPos: 0, limbSpeed: 0, limbSpeedOld: 0 };
    const pos = entity.pos ?? entity.position;
    const dt = Math.max(0.001, Math.min(0.25, (now - prev.at) / 1000));
    if (pos && prev.pos) {
      const dist = Math.hypot(pos.x - prev.pos.x, pos.z - prev.pos.z);
      if (dist > 0.001 && dist < 4) {
        prev.speed = Math.min(12, dist / Math.max(0.02, (now - (prev.movedAt || prev.at)) / 1000));
        prev.movedAt = now;
      }
    }
    if (!prev.movedAt || now - prev.movedAt > 250) prev.speed = 0;
    if (verifiedBodyState(entity.bodyState)?.canAct === false) {
      prev.speed = prev.limbSpeed = 0;
      delete prev.swing;
      this.swings.delete(uuid);
    }
    const targetLimbSpeed = Math.min(1, prev.speed / 4.3);
    prev.limbSpeedOld = prev.limbSpeed;
    prev.limbSpeed += (targetLimbSpeed - prev.limbSpeed) * Math.min(1, dt * 10);
    prev.limbPos += prev.limbSpeed * dt * 8;
    prev.pos = pos ? { x: pos.x, y: pos.y, z: pos.z } : null;
    prev.at = now;
    this.motion.set(uuid, prev);
    return prev;
  }

  hideVanilla(rendered, actorRoot, hidden, anchor) {
    const hide = child => {
      if (this.armor.has(child)) return;
      if (!hidden.has(child)) hidden.set(child, child.visible);
      child.visible = false;
    };
    for (const child of rendered.children) {
      if (child === actorRoot) continue;
      if (child.name === 'mesh' && !child.isMesh) {
        for (const part of child.children) {
          if (part.name !== 'nametag') hide(part);
          else if (anchor) {
            if (!this.nametags.has(part)) this.nametags.set(part, part.position.clone());
            part.position.copy(child.worldToLocal(anchor.clone()));
          }
        }
      } else if (child.name === 'nametag') {
        if (anchor) {
          if (!this.nametags.has(child)) this.nametags.set(child, child.position.clone());
          child.position.copy(rendered.worldToLocal(anchor.clone()));
        }
      } else if (child.name.startsWith('geometry_armor_') || child.name === 'entity_mesh') {
        hide(child);
      } else {
        // Hide vanilla non-nametag child meshes (such as prismarine-viewer Allay body parts)
        let hasNametag = false;
        child.traverse?.(node => { if (node.name === 'nametag') hasNametag = true; });
        if (!hasNametag) hide(child);
      }
    }
  }

  // The renderer adds/reparents individual layers asynchronously, sometimes
  // under a mesh group. Never descend into the original TLM/YSM geometry.
  suppressArmor() {
    let resets = 0;
    for (const entry of this.armor.values()) entry.live = false;
    const visit = (node, root) => {
      for (const child of node.children) {
        if (child === root || child.name === 'nametag' || child.name === 'paper-ysm-player') continue;
        if (armorLayer(child)) {
          const entry = this.armor.get(child);
          if (entry) entry.live = true;
          else this.armor.set(child, { visible: child.visible, live: true });
          if (child.visible) resets++;
          child.visible = false;
        }
        if (child.children.length) visit(child, root);
      }
    };
    for (const id of this.entityIds()) {
      const ent = this.entity(id);
      if (!nativeMaid(ent)) continue;
      const obj = this.rendered(id);
      if (obj?.children) visit(obj, this.actors.get(ent.uuid?.toLowerCase())?.actor.root);
    }
    for (const [part, entry] of this.armor) {
      if (!entry.live) {
        part.visible = entry.visible;
        this.armor.delete(part);
      }
    }
    return resets;
  }

  // Entity updates can replace the entire render group between animation RAF
  // and draw. Never display a stale actor, even for that one frame.
  syncNativeVisibility() {
    let resets = this.suppressArmor();
    for (const [uuid, current] of this.actors) {
      const row = this.states.get(uuid);
      const entity = this.resolveEntityForState(row);
      const rendered = this.liveGroup(row, entity);
      if (!rendered) {
        this.park(uuid);
      } else if (current.rendered !== rendered || current.actor.root.parent !== rendered) {
        this.restore(current);
        this.attach(uuid, current.actor, rendered);
        resets++;
      } else {
        this.hideVanilla(rendered, current.actor.root, current.hidden);
      }
    }
    return resets;
  }

  liveGroup(row, entity) {
    if (!entity || entity.isValid === false || !row?.asset?.available) return null;
    const rendered = this.rendered(entity.id ?? row.entityId);
    if (!rendered) return null;
    // A verified YSM projection already owns the body. Never stack a TLM
    // fallback on it, or allow it to hide the projected actor.
    if (nativeMaid(entity)) return rendered.children?.some(child => child.name === 'paper-ysm-player') ? null : rendered;
    // Only the explicit maid projection protocol may replace a skinless
    // companion player. Ordinary players and delivered YSM skins take priority.
    if ((entity.type === 'player' || entity.name === 'player') && row.maidId && row.asset.format === 'tlm-bedrock-original' &&
        !entity.skinUrl && !rendered.getObjectByName('paper-ysm-player')) return rendered;
    return null;
  }

  resolveEntityForState(row) {
    if (!row) return null;
    if (Number.isSafeInteger(row.entityId)) {
      const direct = this.entity(row.entityId);
      if (direct?.uuid?.toLowerCase() === row.uuid) return direct;
    }
    for (const id of this.entityIds()) {
      const ent = this.entity(id);
      if (ent?.uuid?.toLowerCase() === row.uuid) return ent;
    }
    return null;
  }

  tick(now = this.clock()) {
    const clock = this.clock();
    for (const [uuid, cached] of this.detached) {
      if (clock >= cached.until) this.unmount(uuid);
    }
    this.suppressArmor();
    for (const [uuid, row] of this.states) {
      const entity = this.resolveEntityForState(row);
      const rendered = this.liveGroup(row, entity);
      if (!rendered) {
        this.park(uuid);
        continue;
      }
      let current = this.actors.get(uuid);
      if (current && (current.rendered !== rendered || current.actor.root.parent !== rendered)) {
        this.restore(current);
        current = this.attach(uuid, current.actor, rendered);
      }
      const cached = this.detached.get(uuid);
      if (cached) {
        this.detached.delete(uuid);
        current = this.attach(uuid, cached.actor, rendered);
      }
      if (current) {
        current.actor.setPresentation?.(this.presentation());
        const motionState = this.sampleMotion(uuid, entity, now);
        motionState.swing = this.swingFor(uuid, entity, now);
        current.actor.update(entity, row, motionState, now);
        if (!current.anchorAt || now - current.anchorAt >= 120) {
          const anchor = current.actor.headAnchor?.();
          current.anchorAt = now;
          current.anchor = anchor ? rendered.worldToLocal(anchor) : null;
        }
        const worldAnchor = current.anchor ? rendered.localToWorld(current.anchor.clone()) : null;
        this.hideVanilla(rendered, current.actor.root, current.hidden, worldAnchor);
        continue;
      }
      if (this.pending.has(uuid) || this.failures.has(uuid)) continue;
      const marker = ++this.sequence;
      this.pending.set(uuid, marker);
      const factory = row.asset.format === 'ysm-bedrock-original'
        ? this.createYsmMaidActor(row)
        : this.createBedrockMaidActor(row);
      void factory.then(actor => {
        const latest = this.states.get(uuid);
        const latestEntity = latest ? this.resolveEntityForState(latest) : null;
        const latestRendered = this.liveGroup(latest, latestEntity);
        if (this.pending.get(uuid) !== marker || !latest || !sameAppearance(latest, row)) {
          actor.dispose();
          return;
        }
        if (!latestRendered) {
          // A renderer rebuild may briefly remove the group while textures
          // load. Keep it off-scene; never replace a newly projected player.
          if (!latestEntity || nativeMaid(latestEntity)) this.cacheDetached(uuid, actor);
          else actor.dispose();
          return;
        }
        this.suppressArmor();
        this.attach(uuid, actor, latestRendered);
      }).catch(error => {
        if (this.pending.get(uuid) === marker) this.failures.set(uuid, String(error?.message ?? error));
      }).finally(() => {
        if (this.pending.get(uuid) === marker) this.pending.delete(uuid);
      });
    }
  }

  stats() {
    return {
      states: this.states.size,
      rendered: this.actors.size,
      detached: this.detached.size,
      pending: this.pending.size,
      failed: this.failures.size,
      errors: [...this.failures.values()],
      actors: [...this.actors].map(([uuid, entry]) => ({ uuid, asset: entry.actor.assetInfo })),
    };
  }
}
