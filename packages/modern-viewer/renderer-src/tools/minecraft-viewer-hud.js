/** Minecraft 1.20.6 survival HUD rendered from the current Mineflayer avatar stream. */
let cortiHudSignature = '';
let cortiHudPoisoned = false;

function cortiSetHudPoisoned(poisoned) {
  const next = poisoned === true;
  if (next === cortiHudPoisoned) return;
  cortiHudPoisoned = next;
  if (typeof pendingAvatarState !== 'undefined') renderCortiSurvivalHud(pendingAvatarState);
}

function renderCortiSurvivalHud(state) {
  const root = document.getElementById('corti-survival');
  if (!root || !state) return;
  const number = (value, fallback = 0) => Number.isFinite(value) ? Number(value) : fallback;
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const slots = Array.isArray(state.hotbar) ? state.hotbar : [];
  const offhand = state.offhand ?? state.equipment?.[1];
  const signature = [state.health, state.maxHealth, state.absorption, state.food, state.armor, state.oxygen,
    state.inWater, state.experienceLevel, state.experienceProgress, state.quickBarSlot, cortiHudPoisoned,
    `${offhand?.name ?? ''}:${cortiItemIconUrl(offhand)}:${offhand?.customName ?? ''}:${cortiHeadKey(offhand)}:${offhand?.enchanted === true}:${offhand?.durability?.left ?? ''}`,
    ...slots.map((row) => `${row?.item?.name ?? ''}:${cortiItemIconUrl(row?.item)}:${row?.item?.count ?? ''}:${row?.item?.customName ?? ''}:${cortiHeadKey(row?.item)}:${row?.item?.enchanted === true}:${row?.item?.durability?.left ?? ''}:${row?.item?.durability?.max ?? ''}`)].join('|');
  if (signature === cortiHudSignature) return;
  cortiHudSignature = signature;

  const sprite = (name) => `/textures/gui/sprites/hud/${name}.png`;
  const icons = (target, count, value, full, half, empty) => {
    const parent = root.querySelector(target);
    if (!parent) return;
    const needed = Math.max(0, Math.min(target === '[data-corti-hearts]' ? 80 : 20, count));
    while (parent.children.length < needed) parent.append(document.createElement('span'));
    while (parent.children.length > needed) parent.lastElementChild.remove();
    for (let i = 0; i < needed; i += 1) {
      const icon = parent.children[i];
      icon.className = 'corti-icon';
      const amount = value - i * 2;
      const overlay = amount >= 2 ? full : amount > 0 ? half : '';
      icon.style.backgroundImage = overlay
        ? `url("${sprite(overlay)}"),url("${sprite(empty)}")`
        : `url("${sprite(empty)}")`;
    }
  };

  const health = clamp(number(state.health), 0, 1024);
  const maxHealth = clamp(number(state.maxHealth, 20), 1, 1024);
  const absorption = clamp(number(state.absorption), 0, 256);
  const food = clamp(number(state.food, 20), 0, 20);
  const armor = clamp(number(state.armor), 0, 20);
  const oxygen = clamp(number(state.oxygen, 20), 0, 20);
  const rpgScaledHearts = maxHealth > 20;
  const displayMax = rpgScaledHearts ? 20 : maxHealth;
  const displayHealth = rpgScaledHearts ? (health / maxHealth) * 20 : health;
  const displayAbsorption = rpgScaledHearts ? Math.min(20, (absorption / maxHealth) * 20) : absorption;
  const baseHearts = Math.ceil(displayMax / 2);
  const goldenHearts = Math.ceil(displayAbsorption / 2);
  icons('[data-corti-hearts]', baseHearts + goldenHearts, displayHealth,
    cortiHudPoisoned ? 'heart/poisoned_full' : 'heart/full',
    cortiHudPoisoned ? 'heart/poisoned_half' : 'heart/half', 'heart/container');
  const hearts = root.querySelector('[data-corti-hearts]');
  const heartRows = Math.max(1, Math.ceil(hearts.children.length / 10));
  hearts.style.display = 'grid';
  hearts.style.gridTemplateColumns = 'repeat(10, 16px)';
  hearts.style.gridAutoRows = '18px';
  hearts.style.width = '160px';
  hearts.style.height = `${heartRows * 18}px`;
  hearts.style.position = 'relative';
  for (let i = 0; i < hearts.children.length; i += 1) {
    hearts.children[i].style.gridColumn = String(i % 10 + 1);
    hearts.children[i].style.gridRow = String(heartRows - Math.floor(i / 10));
  }
  const vitals = root.querySelector('.corti-vitals');
  // Older hosts omit inWater. Passing undefined as classList.toggle's force
  // toggles the class on every update, adding a third grid row without height.
  const hasAir = state.inWater === true && oxygen < 20;
  if (vitals) {
    vitals.classList.toggle('corti-has-air', hasAir);
    vitals.style.height = `${Math.max(36, heartRows * 18 + (rpgScaledHearts ? 18 : 2))}px`;
  }
  const foodIcons = root.querySelector('[data-corti-food]');
  if (foodIcons) foodIcons.style.alignSelf = 'flex-end';
  for (let i = baseHearts; i < hearts.children.length; i += 1) {
    const amount = displayAbsorption - (i - baseHearts) * 2;
    const gold = amount >= 2 ? 'heart/absorbing_full' : 'heart/absorbing_half';
    hearts.children[i].style.backgroundImage =
      `url("${sprite(gold)}"),url("${sprite('heart/container')}")`;
  }
  let hpBadge = root.querySelector('[data-corti-hp-badge]');
  if (rpgScaledHearts && vitals) {
    vitals.style.position = 'relative';
    if (!hpBadge) {
      hpBadge = document.createElement('span');
      hpBadge.dataset.cortiHpBadge = '1';
      hpBadge.style.cssText = 'position:absolute;left:0;top:1px;padding:0 5px;border-radius:4px;background:#140c10cc;border:1px solid #f07b7b99;color:#ffe6e6;font:700 11px/15px system-ui;letter-spacing:.02em;white-space:nowrap;pointer-events:none;text-shadow:0 1px 2px #000';
      vitals.append(hpBadge);
    }
    hpBadge.textContent = `❤ ${Math.round(health)}/${Math.round(maxHealth)}${absorption > 0 ? ` +${Math.round(absorption)}` : ''}`;
    hpBadge.hidden = false;
  } else if (hpBadge) {
    hpBadge.hidden = true;
  }
  icons('[data-corti-food]', 10, food, 'food_full', 'food_half', 'food_empty');
  icons('[data-corti-armor]', armor > 0 ? 10 : 0, armor,
    'armor_full', 'armor_half', 'armor_empty');
  icons('[data-corti-air]', state.inWater && oxygen < 20 ? 10 : 0,
    oxygen, 'air', 'air', 'air_bursting');
  hearts.title = `血量 ${health}/${maxHealth}${absorption > 0 ? ` · 吸收生命 ${absorption}` : ''}`
    + `${cortiHudPoisoned ? ' · 中毒' : ''}`;
  root.querySelector('[data-corti-food]').title = `饥饿值 ${food}/20`;
  root.querySelector('[data-corti-armor]').title = `护甲 ${armor}/20`;
  const level = root.querySelector('[data-corti-level]');
  level.textContent = number(state.experienceLevel) > 0 ? String(Math.floor(state.experienceLevel)) : '';
  level.title = `等级 ${number(state.experienceLevel)}`;
  root.querySelector('[data-corti-xp]').style.width = `${Math.round(clamp(number(state.experienceProgress), 0, 1) * 364)}px`;

  const selection = root.querySelector('[data-corti-selection]');
  selection.style.left = `${-2 + clamp(Math.floor(number(state.quickBarSlot)), 0, 8) * 40}px`;
  const offhandSlot = root.querySelector('[data-corti-offhand]');
  if (offhandSlot) {
    const name = typeof offhand?.name === 'string' ? offhand.name.replace(/^minecraft:/, '') : '';
    const safe = /^[a-z0-9_]+$/.test(name) ? name : '';
    offhandSlot.cortiHeadToken = null; delete offhandSlot.dataset.headStatus;
    offhandSlot.replaceChildren();
    offhandSlot.classList.toggle('corti-enchanted', offhand?.enchanted === true);
    const durability = cortiDurability(offhand);
    offhandSlot.title = offhand ? `副手：${cortiItemLabel(offhand)}${durability ? ` · 耐久 ${durability.left}/${durability.max}` : ''}` : '副手：空';
    if (safe && cortiItemIconUrl(offhand)) {
      const image = document.createElement('img');
      image.alt = '';
      image.src = cortiItemIconUrl(offhand);
      image.onerror = () => {
        if (image.isConnected) image.remove();
      };
      offhandSlot.append(image);
    }
    if (offhand) {
      cortiAppendHeadFace(offhandSlot, offhand, 4);
      cortiAppendEnchantmentGlint(offhandSlot, offhand, 4);
      cortiAppendDurability(offhandSlot, offhand);
    }
  }
  const bar = root.querySelector('[data-corti-slots]');
  while (bar.children.length < 9) {
    const slot = document.createElement('div');
    slot.className = 'corti-slot';
    bar.append(slot);
  }
  for (let i = 0; i < 9; i += 1) {
    const slot = bar.children[i];
    const item = slots[i]?.item;
    const name = typeof item?.name === 'string' ? item.name.replace(/^minecraft:/, '') : '';
    const safe = /^[a-z0-9_]+$/.test(name) ? name : '';
    const identity = `${name}:${cortiItemIconUrl(item)}:${item?.count ?? ''}:${item?.customName ?? ''}:${cortiHeadKey(item)}:${item?.enchanted === true}:${item?.durability?.left ?? ''}:${item?.durability?.max ?? ''}`;
    slot.classList.toggle('corti-enchanted', item?.enchanted === true);
    if (slot.dataset.identity === identity) continue;
    slot.dataset.identity = identity;
    slot.cortiHeadToken = null; delete slot.dataset.headStatus;
    slot.replaceChildren();
    const durability = cortiDurability(item);
    slot.title = item ? `${cortiItemLabel(item)} × ${item.count || 1}${item.enchanted === true ? ' · 附魔' : ''}${durability ? ` · 耐久 ${durability.left}/${durability.max}` : ''}` : `快捷栏 ${i + 1}`;
    if (!item) continue;
    if (safe && cortiItemIconUrl(item)) {
      const image = document.createElement('img');
      image.alt = '';
      image.src = cortiItemIconUrl(item);
      image.onerror = () => {
        if (!image.isConnected) return;
        image.remove();
        const fallback = document.createElement('span');
        fallback.className = 'corti-item-fallback';
        fallback.textContent = String(cortiItemLabel(item)).slice(0, 2);
        slot.prepend(fallback);
      };
      slot.append(image);
    } else {
      const fallback = document.createElement('span');
      fallback.className = 'corti-item-fallback';
      fallback.textContent = String(cortiItemLabel(item)).slice(0, 2);
      slot.append(fallback);
    }
    cortiAppendHeadFace(slot, item, 4);
    cortiAppendEnchantmentGlint(slot, item, 4);
    cortiAppendDurability(slot, item);
    if (number(item.count, 1) > 1) {
      const count = document.createElement('span');
      count.className = 'corti-slot-count';
      count.textContent = String(item.count);
      slot.append(count);
    }
  }
}
