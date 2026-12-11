import * as THREE from 'three';
import { createNativeBedrockModel } from '../native-viewer/native-entity-model-bedrock.js';
import { animatePaperMaid, batchMaidGeometry, originalMaidGeometry } from '../native-viewer/native-paper-maid.js';
import { createPaperYsmActor, paperYsmHeadAnchor, alignBoatHips } from './paper-ysm.js';
import { sha256Bytes } from './item-appearances.js';

const SHA = /^[a-f0-9]{64}$/;
const TLM_JAR_SHA256 = 'f6db04195820c8508704277ea76d63723804ff236a7b780369ba59ebe5cd9c27';
const decodeBase64 = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const radToDeg = value => Number.isFinite(value) ? value * 180 / Math.PI : 0;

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
  constructor({ entity, rendered, entityIds, fetcher = fetch, presentation = () => null } = {}) {
    this.entity = entity;
    this.rendered = rendered;
    this.entityIds = entityIds ?? (() => []);
    this.fetcher = fetcher === globalThis.fetch ? (...args) => globalThis.fetch(...args) : fetcher;
    this.presentation = presentation;
    this.states = new Map();
    this.bundles = new Map();
    this.actors = new Map();
    this.pending = new Map();
    this.failures = new Map();
    this.motion = new Map();
    this.nametags = new WeakMap();
    this.sequence = 0;
  }

  state(row) {
    if (!row || row.schemaVersion !== 1 || typeof row.uuid !== 'string') return;
    const uuid = row.uuid.toLowerCase();
    const previous = this.states.get(uuid);
    if (previous && (previous.epoch !== row.epoch || previous.entityId !== row.entityId
        || previous.asset?.bundleSha256 !== row.asset?.bundleSha256
        || previous.asset?.texture !== row.asset?.texture)) {
      this.unmount(uuid);
    }
    if (this.states.size < 32 || this.states.has(uuid)) {
      this.states.set(uuid, { ...row, uuid });
    }
  }

  remove(uuid) {
    if (typeof uuid !== 'string') return;
    const key = uuid.toLowerCase();
    this.unmount(key);
    this.states.delete(key);
    this.motion.delete(key);
  }

  clear() {
    for (const uuid of [...this.states.keys()]) this.remove(uuid);
    this.sequence++;
  }

  unmount(uuid) {
    const mounted = this.actors.get(uuid);
    if (mounted) {
      this.restore(mounted);
      this.actors.delete(uuid);
    }
    this.pending.delete(uuid);
    this.failures.delete(uuid);
  }

  restore(mounted) {
    mounted.actor.dispose();
    for (const [child, visible] of mounted.hidden) child.visible = visible;
    mounted.rendered.traverse(part => {
      const saved = this.nametags.get(part);
      if (saved) {
        part.position.copy(saved);
        this.nametags.delete(part);
      }
    });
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
    let model, batch, disposed = false;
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
          const ageTicks = (now / 50) % 100000;
          const bodyYaw = radToDeg(entity.yaw ?? 0);
          const headYaw = radToDeg(entity.headYaw ?? entity.yaw ?? 0);
          const pitch = -radToDeg(entity.pitch ?? 0);
          const state = {
            uuid: maidRow.uuid,
            ageTicks,
            bodyYaw,
            headYaw,
            pitch,
            sitting: maidRow.sitting === true,
            passenger: entity.riding === true,
            sleeping: false,
            begging: false,
            armRise: false,
            attackAnim: 0,
            offhandSwing: false,
            usingItem: false,
            offhandUse: false,
            swingTime: 0,
            task: maidRow.taskId ?? 'touhou_little_maid:idle',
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
          root.rotation.set(0, 0, 0);
          content.position.y = -1.501 + anim.translateY;
          root.visible = !((Number(entity.metadata?.[0]) || 0) & 32);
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
        const motion = {
          horizontalSpeed: motionState.speed,
          headPitchDegrees: -radToDeg(entity.pitch ?? 0),
          riding: entity.riding === true,
          vehicleType: entity.riding ? entity.vehicleType : null,
          equipment: entity.equipment,
          pose: maidRow.sitting ? 'sitting' : 'standing',
        };
        inner.animate({ renderedYaw: entity.yaw ?? 0, pitch: entity.pitch ?? 0, equipment: entity.equipment, motion }, now);
        root.position.set(0, 0, 0);
        root.rotation.set(0, 0, 0);
        if (entity.riding && /(?:^|:|_)(?:boat|raft)$/.test(entity.vehicleType ?? '')) {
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
      if (!hidden.has(child)) hidden.set(child, child.visible);
      child.visible = false;
    };
    for (const child of rendered.children) {
      if (child === actorRoot) continue;
      if (child.name === 'mesh') {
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

  /**
   * Re-applies vanilla body/armor suppression right before WebGL draw AND strips
   * mis-scaled humanoid armor meshes off any vanilla Allay entity (which otherwise
   * swallows the tiny 0.35x0.6 Allay inside floating white iron armor).
   */
  syncNativeVisibility() {
    let resets = 0;
    for (const [uuid, current] of this.actors) {
      const state = this.states.get(uuid);
      const entity = state ? this.entity(state.entityId) : null;
      if (!state || entity?.uuid?.toLowerCase() !== uuid || this.rendered(state.entityId) !== current.rendered || current.actor.root.parent !== current.rendered) continue;
      if (current.rendered.children.some(child => child !== current.actor.root && child.name.startsWith('geometry_armor_') && child.visible)) resets++;
      this.hideVanilla(current.rendered, current.actor.root, current.hidden);
    }
    // Always suppress full humanoid armor layers on Allay entities (server vanilla_compat_projection).
    for (const id of this.entityIds()) {
      const ent = this.entity(id);
      if (!ent || (ent.name !== 'allay' && ent.companionKind !== 'maid')) continue;
      const obj = this.rendered(id);
      if (!obj?.children) continue;
      for (const child of obj.children) {
        if (child.name?.startsWith('geometry_armor_') && child.visible) {
          child.visible = false;
          resets++;
        }
      }
    }
    return resets;
  }

  resolveEntityForState(row) {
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

  tick(now = performance.now()) {
    for (const [uuid, row] of this.states) {
      const entity = this.resolveEntityForState(row);
      const entityId = entity?.id ?? row.entityId;
      const rendered = entityId != null ? this.rendered(entityId) : null;
      const bound = !!(entity && entity.uuid?.toLowerCase() === uuid && rendered);
      const mounted = this.actors.get(uuid);
      if (mounted && (!bound || mounted.rendered !== rendered)) {
        this.restore(mounted);
        this.actors.delete(uuid);
      }
      if (!bound || !row.asset?.available) continue;
      const current = this.actors.get(uuid);
      if (current) {
        current.actor.setPresentation?.(this.presentation());
        const motionState = this.sampleMotion(uuid, entity, now);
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
        const latestRendered = latestEntity ? this.rendered(latestEntity.id) : null;
        if (this.pending.get(uuid) !== marker || !latest?.asset?.available
            || latest.asset.bundleSha256 !== row.asset.bundleSha256
            || latestRendered !== rendered || latestEntity?.uuid?.toLowerCase() !== uuid) {
          actor.dispose();
          return;
        }
        const hidden = new Map();
        this.hideVanilla(rendered, actor.root, hidden);
        rendered.add(actor.root);
        this.actors.set(uuid, { actor, rendered, hidden, anchorAt: 0, anchor: null });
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
      pending: this.pending.size,
      failed: this.failures.size,
      errors: [...this.failures.values()],
      actors: [...this.actors].map(([uuid, entry]) => ({ uuid, asset: entry.actor.assetInfo })),
    };
  }
}
