/** Follow the streamed dye and shearing states without recoloring the skin. */
const cortiSheepColors = Object.freeze([
  0xf9fffe, 0xf9801d, 0xc74ebd, 0x3ab3da,
  0xfed83d, 0x80c71f, 0xf38baa, 0x474f52,
  0x9d9d97, 0x169c9c, 0x8932b8, 0x3c44aa,
  0x835432, 0x5e7c16, 0xb02e26, 0x1d1d21,
]);

function cortiApplySheepAppearance(entity, attempt = 0) {
  if (canonicalEntityName(entity?.name) !== 'sheep') return;
  const id = String(entity.id);
  const sceneEntity = globalThis.world?.entities?.entities?.[id];
  const layers = sceneEntity?.children?.find((child) => child.name === 'mesh')?.children;
  const wool = layers?.find((child) => child.name === 'geometry_wool');
  if (!wool) {
    if (attempt < 6) requestAnimationFrame(() => {
      const current = entityCache.get(id);
      if (current && canonicalEntityName(current.name) === 'sheep') cortiApplySheepAppearance(current, attempt + 1);
    });
    return;
  }
  const appearance = entity.sheepAppearance;
  const colorId = Number.isInteger(appearance?.colorId) && appearance.colorId >= 0
    && appearance.colorId < cortiSheepColors.length ? appearance.colorId : 0;
  const invisible = isEntityInvisible(entity);
  const undercoat = layers.find((child) => child.name === 'geometry_undercoat');
  const dye = cortiSheepColors[colorId];
  const darken = (shift) => ((dye >>> shift) & 0xff) * 0.75;
  const tint = !undercoat ? dye : colorId === 0 ? 0xe6e6e6
    : (darken(16) << 16) | (darken(8) << 8) | (darken(0) << 0);
  wool.material?.color?.setHex(tint);
  wool.visible = appearance?.sheared !== true && !invisible;
  if (undercoat) {
    undercoat.visible = colorId !== 0 && !invisible;
    if (undercoat.material) {
      // The Java undercoat uses the exact skin mesh; bias only this overlay.
      undercoat.material.polygonOffset = true;
      undercoat.material.polygonOffsetFactor = -1;
      undercoat.material.polygonOffsetUnits = -1;
      undercoat.material.color?.setHex(tint);
    }
  }
}
