import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { AgentVisualState } from '../../src/modern-viewer/agent-visual-state.js';

const source = readFileSync(new URL('../minecraft-viewer-panels.js', import.meta.url), 'utf8');

function element() {
  return {
    children: [], dataset: {}, style: {},
    append(...nodes) { this.children.push(...nodes); },
    prepend(node) { this.children.unshift(node); },
    replaceChildren() { this.children = []; },
    querySelectorAll(selector) {
      if (!selector.startsWith('.corti-menu-slot')) return [];
      return this.children.flatMap(node => [
        ...(node.className === 'corti-menu-slot' ? [node] : []),
        ...node.querySelectorAll(selector),
      ]);
    },
  };
}

function browser() {
  const events = new Map();
  const keys = new Map();
  const button = { addEventListener: (_name, listener) => { button.click = listener; } };
  const close = { addEventListener: (_name, listener) => { close.click = listener; } };
  const title = { textContent: '' };
  const label = { textContent: '' };
  const body = element();
  const menu = { hidden: true, dataset: {}, querySelectorAll: selector => body.querySelectorAll(selector), querySelector(selector) {
    return { '[data-menu-close]': close, '[data-menu-title]': title,
      '[data-menu-source]': label, '[data-menu-body]': body }[selector] || null;
  } };
  let now = 0;
  let sequence = 0;
  const timers = new Map();
  const visualState = new AgentVisualState({ now: () => now });
  const context = createContext({
    latestPosition: { pos: { x: 1, y: 64, z: 1 } },
    document: { body: { dataset: {} }, head: { append() {} }, createElement: element,
      getElementById: (id) => ({ 'corti-inventory-toggle': button, 'corti-menu': menu }[id] || null),
      querySelector: () => null },
    window: { localStorage: { getItem: () => null }, addEventListener: (name, listener) => keys.set(name, listener) },
    socket: { on: (name, listener) => events.set(name, listener) },
    agentVisualization: { snapshot: () => visualState.snapshot() },
    cortiDurability: () => null,
    cortiItemLabel: item => item.name,
    cortiItemIconUrl: item => `/icons/${item.name}.png`,
    cortiAppendHeadFace() {},
    cortiAppendEnchantmentGlint() {},
    cortiAppendDurability() {},
    performance: { now: () => now },
    setInterval() {},
    setTimeout(callback, delay) {
      const id = ++sequence;
      timers.set(id, { at: now + delay, callback });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
  });
  runInContext(source, context);
  runInContext('cortiRenderInventory = function(parent, inventory) { parent.inventory = inventory; };', context);
  runInContext(`
    const drawCrafting = cortiRenderCrafting;
    cortiRenderCrafting = function(parent, container) { parent.crafting = container; drawCrafting(parent, container); };
    const drawChest = cortiRenderChest;
    cortiRenderChest = function(parent, container, type) { parent.chest = container; drawChest(parent, container, type); };
  `, context);
  const inventory = [{ name: 'diamond_sword' }];
  const subject = { playerUuid: '00000000-0000-3000-8000-000000000001', playerName: 'Player', entityId: 3 };
  const emit = (name, value) => events.get(name)?.(value);
  const avatarAt = (pos) => emit('avatarState', { inventory, entity: { id: subject.entityId, uuid: subject.playerUuid, pos } });
  avatarAt({ x: 1, y: 64, z: 1 });
  const preview = () => emit('inventoryPreview', { open: true, ttlMs: 2400, source: 'idle' });
  const advance = (ms) => {
    const destination = now + ms;
    for (;;) {
      const next = [...timers].filter(([, timer]) => timer.at <= destination)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      const [id, timer] = next;
      now = timer.at;
      timers.delete(id);
      timer.callback();
    }
    now = destination;
  };
  const key = (code) => keys.get('keydown')({ code, preventDefault() {} });
  const operation = (id = 1, windowId = 0, override = {}) => {
    const frame = { schemaVersion: 1, available: true, subject, epoch: 'actual-connection', sequence: id,
      ttlMs: 3500, input: { operations: [{ id, kind: 'inventory', slot: 9, windowId, remainingMs: 3200 }] }, ...override };
    visualState.accept(frame); emit('agentVisualization', frame);
  };
  const changedSlots = () => body.querySelectorAll('.corti-menu-slot').filter(slot => slot.dataset.operationChanged === 'true')
    .map(slot => Number(slot.dataset.viewerSlot));
  return { emit, preview, advance, menu, button, close, key, title, label, body, inventory, timers, operation, subject, avatarAt, changedSlots };
}

function chest(slots = [], id = 6) {
  return { id, type: 'minecraft:generic_9x3', title: 'container.chest',
    slots: Array.from({ length: 63 }, (_, index) => slots[index] ?? null),
    inventoryStart: 27, hotbarStart: 54, containerCount: 27 };
}

function crafting(slots = []) {
  return { id: 5, type: 'minecraft:crafting', title: 'container.crafting',
    slots: Array.from({ length: 46 }, (_, index) => slots[index] ?? null),
    inventoryStart: 10, hotbarStart: 37, containerCount: 10 };
}

function closeChangedChest(h) {
  const before = chest([{ name: 'apple', count: 3 }, { name: 'torch', count: 5 }]);
  const after = chest([{ name: 'apple', count: 6 }, null]);
  h.emit('containerState', before);
  h.emit('containerState', after);
  h.emit('containerState', null);
  return { before, after };
}

test('small movement preserves the same container; travel dismisses it without waiting for a close packet', () => {
  const h = browser();
  const chest = { id: 6, type: 'minecraft:generic_9x3', title: 'container.chest', slots: [] };
  h.emit('containerState', chest);
  h.emit('position', { pos: { x: 3, y: 64, z: 1 } });
  assert.equal(h.menu.hidden, false);
  assert.equal(h.title.textContent, '箱子');
  assert.equal(h.menu.dataset.inventorySource, 'container');
  h.emit('position', { pos: { x: 8, y: 65, z: 8 } });
  assert.equal(h.menu.hidden, true);
  h.emit('containerState', { ...chest, slots: [{ name: 'apple' }] });
  assert.equal(h.menu.hidden, true);
  h.emit('containerState', null);
  assert.equal(h.menu.hidden, true);
  h.emit('containerState', chest);
  assert.equal(h.menu.hidden, false);
});

test('identical snapshots cannot renew a chest; changing slots cannot exceed its hard deadline', () => {
  const h = browser(), chest = { id: 6, type: 'minecraft:generic_9x3', slots: [] };
  h.emit('containerState', chest);
  h.advance(14_999);
  h.emit('containerState', { ...chest });
  h.advance(1);
  assert.equal(h.menu.hidden, true);
  h.emit('containerState', null);
  h.emit('containerState', chest);
  for (const count of [1, 2]) {
    h.advance(10_000);
    h.emit('containerState', { ...chest, slots: [{ name: 'apple', count }] });
  }
  h.advance(9_999);
  assert.equal(h.menu.hidden, false);
  h.advance(1);
  assert.equal(h.menu.hidden, true);
});

test('P pins the current read-only chest and stops applying travel and timeout until unpinned', () => {
  const h = browser(), chest = { id: 6, type: 'minecraft:generic_9x3', slots: [] };
  h.emit('containerState', chest);
  h.key('KeyP');
  h.advance(45_000);
  h.emit('position', { pos: { x: 7, y: 64, z: 1 } });
  assert.equal(h.menu.hidden, false);
  assert.match(h.label.textContent, /已固定/);
  h.key('KeyP');
  h.advance(15_000);
  assert.equal(h.menu.hidden, true);
  h.key('KeyP');
  assert.equal(h.menu.hidden, false);
  h.key('KeyE');
  assert.equal(h.menu.hidden, true);
});

test('an actual window-0 click opens the same player inventory once and expires without replaying it', () => {
  const h = browser();
  h.operation();
  assert.equal(h.menu.hidden, false);
  assert.equal(h.menu.dataset.inventorySource, 'operation');
  assert.equal(h.label.textContent, '物品操作已发送 · 只读');
  assert.equal(h.body.inventory, h.inventory);
  h.advance(2400);
  assert.equal(h.menu.hidden, true);
  h.operation(1);
  assert.equal(h.menu.hidden, true, 'replayed transport frames do not reopen the menu');
  h.operation(2);
  assert.equal(h.menu.hidden, false, 'a new actual click opens a new preview');
});

test('a craft closed before the first draw remains briefly as its actual closed slot snapshot', () => {
  const h = browser(), snapshot = crafting([{ name: 'oak_boat', count: 1 }]);
  h.emit('containerState', snapshot);
  h.emit('containerState', null);
  assert.equal(h.menu.hidden, false);
  assert.equal(h.menu.dataset.inventorySource, 'closed-crafting');
  assert.equal(h.label.textContent, '刚才的合成窗口 · 已关闭 · 只读');
  assert.equal(h.body.crafting, snapshot, 'only actual received slots are retained');
  h.advance(2399);
  assert.equal(h.menu.hidden, false);
  h.advance(1);
  assert.equal(h.menu.hidden, true);
});

test('fast chest transfer shows the observed opening and final slots, with the changed slots marked', () => {
  const h = browser(), { before, after } = closeChangedChest(h);
  assert.equal(h.menu.hidden, false);
  assert.equal(h.menu.dataset.inventorySource, 'closed-container');
  assert.equal(h.menu.dataset.windowReplayPhase, 'before');
  assert.match(h.label.textContent, /箱内原状.*只读/);
  assert.equal(h.body.chest, before);
  h.advance(649);
  assert.equal(h.body.chest, before);
  h.advance(1);
  assert.equal(h.menu.dataset.windowReplayPhase, 'after');
  assert.equal(h.body.chest, after);
  assert.deepEqual(h.changedSlots(), [0, 1]);
  h.emit('containerState', null);
  h.advance(1749);
  assert.equal(h.menu.hidden, false);
  h.advance(1);
  assert.equal(h.menu.hidden, true);
});

test('an unchanged, briefly opened chest gets a short readonly preview without inventing a transfer', () => {
  const h = browser(), snapshot = chest([{ name: 'apple', count: 3 }]);
  h.emit('containerState', snapshot);
  h.emit('containerState', null);
  h.advance(300);
  assert.equal(h.menu.hidden, false);
  assert.equal(h.menu.dataset.inventorySource, 'closed-container');
  assert.equal(h.body.chest, snapshot);
  assert.deepEqual(h.changedSlots(), []);
  h.advance(799);
  assert.equal(h.menu.hidden, false);
  h.advance(1);
  assert.equal(h.menu.hidden, true);
});

test('craft replay retains a received recipe and result after the workbench grid clears', () => {
  const h = browser();
  const input = { name: 'oak_planks', count: 5 }, output = { name: 'oak_boat', count: 1 };
  const beforeSlots = Array(12).fill(null);
  beforeSlots[10] = input;
  const afterSlots = Array(12).fill(null);
  afterSlots[11] = output;
  const before = crafting(beforeSlots);
  const operation = crafting([output, input]);
  const after = crafting(afterSlots);
  for (const state of [before, operation, after, null]) h.emit('containerState', state);
  assert.equal(h.menu.dataset.inventorySource, 'closed-crafting');
  assert.equal(h.menu.dataset.windowReplayPhase, 'before');
  assert.equal(h.body.crafting, before);
  h.advance(550);
  assert.equal(h.menu.dataset.windowReplayPhase, 'operation');
  assert.equal(h.body.crafting, operation);
  assert.equal(h.body.crafting.slots[0], output);
  h.advance(850);
  assert.equal(h.menu.dataset.windowReplayPhase, 'after');
  assert.equal(h.body.crafting, after);
  assert.equal(h.body.crafting.slots[0], null);
  assert.equal(h.body.crafting.slots[11], output);
  h.advance(1000);
  assert.equal(h.menu.hidden, true);
});

test('the routine idle preview close leaves an active closed-window replay visible', () => {
  const h = browser(), { after } = closeChangedChest(h);
  h.emit('inventoryPreview', { open: false });
  assert.equal(h.menu.hidden, false);
  h.advance(650);
  assert.equal(h.body.chest, after);
  assert.equal(h.menu.dataset.inventorySource, 'closed-container');
  h.advance(1750);
  assert.equal(h.menu.hidden, true);
});

for (const [name, clear] of [
  ['movement beyond the window', h => h.avatarAt({ x: 3, y: 64, z: 1 })],
  ['self damage', h => h.emit('entityDamage', { isSelf: true })],
  ['manual close', h => h.close.click()],
  ['viewer reset', h => h.emit('viewerReset')],
  ['disconnect', h => h.emit('disconnect')],
]) test(`${name} cancels a pending chest replay without reopening it later`, () => {
  const h = browser();
  closeChangedChest(h);
  assert.equal(h.menu.hidden, false);
  clear(h);
  assert.equal(h.menu.hidden, true);
  h.advance(3000);
  assert.equal(h.menu.hidden, true);
});

test('a newer real chest supersedes the previous replay and its scheduled slot change', () => {
  const h = browser();
  closeChangedChest(h);
  h.advance(300);
  const next = chest([{ name: 'diamond', count: 1 }], 7);
  h.emit('containerState', next);
  h.advance(650);
  assert.equal(h.menu.hidden, false);
  assert.equal(h.menu.dataset.inventorySource, 'container');
  assert.equal(h.body.chest, next);
  assert.deepEqual(h.changedSlots(), []);
});

test('manual inventory and a newer real window supersede the closed crafting preview', () => {
  const h = browser();
  h.emit('containerState', { ...crafting(), type: 'crafting_table' });
  h.emit('containerState', null);
  h.button.click();
  assert.equal(h.menu.dataset.inventorySource, 'manual');
  h.advance(5000);
  assert.equal(h.menu.hidden, false);
  h.emit('containerState', { id: 6, type: 'inventory', slots: [] });
  assert.equal(h.menu.dataset.inventorySource, 'container');
});

for (const event of ['disconnect', 'viewerReset']) test(`${event} clears closed crafting snapshots and their timer`, () => {
  const h = browser();
  h.emit('containerState', crafting());
  h.emit('containerState', null);
  assert.equal(h.menu.hidden, false);
  h.emit(event);
  assert.equal(h.menu.hidden, true);
  assert.equal(h.timers.size, 0);
  h.advance(5000);
  assert.equal(h.menu.hidden, true);
});

test('another player or a workbench click without a real container snapshot does not invent an inventory screen', () => {
  const h = browser();
  h.operation(1, 0, { subject: { ...h.subject, entityId: 7 } });
  assert.equal(h.menu.hidden, true);
  h.operation(2, 4);
  assert.equal(h.menu.hidden, true);
  h.emit('containerState', { id: 4, type: 'inventory', title: '真实窗口', slots: [] });
  assert.equal(h.menu.hidden, false);
  assert.equal(h.menu.dataset.inventorySource, 'container');
});

for (const event of ['disconnect', 'viewerReset']) test(`${event} clears a persistent game container`, () => {
  const h = browser();
  h.emit('containerState', { id: 6, type: 'inventory', title: '交易', slots: [] });
  assert.equal(h.menu.hidden, false);
  h.emit(event);
  assert.equal(h.menu.hidden, true);
  h.emit('avatarState', { inventory: h.inventory });
  assert.equal(h.menu.hidden, true);
});

test('explicit browser dismissal persists across updates to the same real window', () => {
  const h = browser();
  h.emit('containerState', { id: 6, type: 'inventory', title: '交易', slots: [] });
  h.emit('position', { pos: { x: 1.1, y: 64, z: 1 }, yaw: 2 });
  assert.equal(h.menu.hidden, false);
  h.emit('position', { pos: { x: 1.4, y: 64, z: 1 } });
  assert.equal(h.menu.hidden, false);
  h.close.click();
  assert.equal(h.menu.hidden, true);
  h.emit('containerState', { id: 6, type: 'inventory', title: '交易', slots: [] });
  assert.equal(h.menu.hidden, true, 'same stale window must stay dismissed');
});

test('server closed state and observer subject changes clear copied windows', () => {
  const h = browser();
  const subject = { attached: true, playerUuid: 'a', entityId: 1, worldUuid: 'w', playerName: 'A', windowOpen: true };
  h.emit('viewerSession', subject);
  h.emit('containerState', { id: 6, type: 'inventory', slots: [] });
  h.emit('viewerSession', { ...subject, windowOpen: false });
  assert.equal(h.menu.hidden, true);
  h.emit('containerState', { id: 7, type: 'inventory', slots: [] });
  h.emit('viewerSession', { ...subject, playerUuid: 'b', playerName: 'B' });
  assert.equal(h.menu.hidden, true);
});

test('idle preview is read-only, uses existing avatar inventory and expires after 2.4 seconds', () => {
  const h = browser();
  h.preview();
  assert.equal(h.menu.hidden, false);
  assert.equal(h.menu.dataset.inventorySource, 'idle');
  assert.equal(h.label.textContent, '待机预览 · 只读');
  assert.equal(h.body.inventory, h.inventory);
  h.advance(2399);
  assert.equal(h.menu.hidden, false);
  h.advance(1);
  assert.equal(h.menu.hidden, true);
  assert.equal(h.timers.size, 0);
  h.emit('inventoryPreview', { open: true, ttlMs: 60000 });
  h.advance(2400);
  assert.equal(h.menu.hidden, true);
});

for (const control of ['button', 'keyboard']) test(`manual ${control} owns the menu after idle preview`, () => {
  const h = browser();
  h.preview();
  if (control === 'button') h.button.click();
  else h.key('KeyE');
  assert.equal(h.menu.dataset.inventorySource, 'manual');
  assert.equal(h.label.textContent, '玩家物品 · 只读');
  h.advance(5000);
  h.emit('inventoryPreview', { open: false });
  h.preview();
  assert.equal(h.menu.hidden, false);
  h.emit('entityDamage', { isSelf: true });
  assert.equal(h.menu.hidden, false);
});

for (const control of ['Escape', 'close']) test(`${control} cancels idle preview and its timeout`, () => {
  const h = browser();
  h.preview();
  if (control === 'Escape') h.key('Escape');
  else h.close.click();
  assert.equal(h.menu.hidden, true);
  assert.equal(h.timers.size, 0);
});

test('real game windows take priority and do not revive the idle preview when closed', () => {
  const h = browser();
  h.preview();
  h.emit('containerState', { id: 6, type: 'inventory', title: '真实窗口', slots: [] });
  assert.equal(h.menu.dataset.inventorySource, 'container');
  assert.equal(h.label.textContent, '游戏窗口 · 只读');
  h.preview();
  h.advance(3000);
  assert.equal(h.menu.hidden, false);
  h.emit('containerState', null);
  assert.equal(h.menu.hidden, true);
});

for (const [event, value] of [
  ['entityDamage', { isSelf: true }], ['tacticalAttack', { id: 9 }],
  ['combatFeedback', { damage: 2 }], ['rangedUse', { phase: 'draw' }],
  ['disconnect', undefined], ['viewerReset', undefined],
]) test(`${event} cancels the idle preview`, () => {
  const h = browser();
  h.preview();
  h.emit(event, value);
  assert.equal(h.menu.hidden, true);
  h.advance(5000);
  assert.equal(h.menu.hidden, true);
});

test('recent combat suppresses idle preview while another entity being hurt does not', () => {
  const h = browser();
  h.emit('entityDamage', { isSelf: false });
  h.preview();
  assert.equal(h.menu.hidden, false);
  h.emit('rangedUse', { phase: 'release' });
  h.preview();
  assert.equal(h.menu.hidden, true);
  h.advance(5000);
  h.preview();
  assert.equal(h.menu.hidden, false);
});
