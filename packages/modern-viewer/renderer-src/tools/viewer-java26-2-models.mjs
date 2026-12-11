/**
 * Compatibility blockstate aliases for Java 26.2-only blocks when rendering on
 * the Java 1.21.11 base asset pack. Only fills missing blockstate keys so
 * 1.21.11 worlds and future native 26.2 packs remain completely untouched.
 */
export const JAVA_26_2_BLOCK_MODEL_ALIASES = Object.freeze({
  golden_dandelion: 'dandelion',
  potted_golden_dandelion: 'potted_dandelion',
  sulfur: 'sandstone',
  potent_sulfur: 'glowstone',
  sulfur_slab: 'sandstone_slab',
  sulfur_stairs: 'sandstone_stairs',
  sulfur_wall: 'sandstone_wall',
  polished_sulfur: 'smooth_sandstone',
  polished_sulfur_slab: 'smooth_sandstone_slab',
  polished_sulfur_stairs: 'smooth_sandstone_stairs',
  polished_sulfur_wall: 'sandstone_wall',
  sulfur_bricks: 'end_stone_bricks',
  sulfur_brick_slab: 'end_stone_brick_slab',
  sulfur_brick_stairs: 'end_stone_brick_stairs',
  sulfur_brick_wall: 'end_stone_brick_wall',
  chiseled_sulfur: 'chiseled_sandstone',
  cinnabar: 'red_sandstone',
  cinnabar_slab: 'red_sandstone_slab',
  cinnabar_stairs: 'red_sandstone_stairs',
  cinnabar_wall: 'red_sandstone_wall',
  polished_cinnabar: 'smooth_red_sandstone',
  polished_cinnabar_slab: 'smooth_red_sandstone_slab',
  polished_cinnabar_stairs: 'smooth_red_sandstone_stairs',
  polished_cinnabar_wall: 'red_sandstone_wall',
  cinnabar_bricks: 'red_nether_bricks',
  cinnabar_brick_slab: 'red_nether_brick_slab',
  cinnabar_brick_stairs: 'red_nether_brick_stairs',
  cinnabar_brick_wall: 'red_nether_brick_wall',
  chiseled_cinnabar: 'chiseled_red_sandstone',
  sulfur_spike: 'pointed_dripstone',
});

export function withJava26_2CompatibleBlockModels(source, version) {
  if (version !== '1.21.11' || !source?.blockstates?.latest) return source;
  const states = { ...source.blockstates.latest };
  let added = 0;
  for (const [blockName, fallbackName] of Object.entries(JAVA_26_2_BLOCK_MODEL_ALIASES)) {
    if (states[blockName] || !states[fallbackName]) continue;
    states[blockName] = states[fallbackName];
    added++;
  }
  if (added === 0) return source;
  return {
    ...source,
    blockstates: {
      ...source.blockstates,
      latest: states,
    },
  };
}
