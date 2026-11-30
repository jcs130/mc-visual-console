import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { assertViewerVersion } from '../host/viewer-version.mjs';

function sheepTextures(version) {
  const [major, minor, patch = 0] = assertViewerVersion(version).split('.').map(Number);
  const layeredWool = major > 1 || minor > 21 || (minor === 21 && patch >= 5);
  return { wool: layeredWool ? 'sheep_wool' : 'sheep_fur', undercoat: layeredWool ? 'sheep_wool_undercoat' : null };
}

export async function verifySheepTextures(outputRoot, version) {
  const { wool, undercoat } = sheepTextures(version);
  for (const name of ['sheep', wool, ...(undercoat ? [undercoat] : [])]) {
    const file = path.join(outputRoot, 'public', 'textures', version, 'entity', 'sheep', `${name}.png`);
    const bytes = await readFile(file);
    // UV coordinates use these dimensions; original integer-multiple HD packs
    // are supported by the renderer's own texture repeat handling.
    const width = bytes.length >= 24 ? bytes.readUInt32BE(16) : 0;
    const height = bytes.length >= 24 ? bytes.readUInt32BE(20) : 0;
    if (bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a' || !height || height % 32 !== 0 || width !== 2 * height) {
      throw Error(`VIEWER_SHEEP_TEXTURE_INVALID:${version}:${name}`);
    }
  }
}

/** Adapt the pinned Bedrock sheep mesh to the selected Java resources. */
export function patchRendererSheep(source, version) {
  const { wool, undercoat } = sheepTextures(version);
  const marker = 'sheep:{identifier:"minecraft:sheep",';
  const start = source.indexOf(marker);
  if (start < 0 || start !== source.lastIndexOf(marker)) throw Error('VIEWER_SHEEP_RENDERER_ANCHOR_CHANGED');
  const [original, skin, coat] = source.slice(start).match(/^sheep:\{identifier:"minecraft:sheep",materials:\{default:"sheep"\},textures:\{default:"textures\/entity\/sheep\/sheep",wool:"textures\/entity\/sheep\/sheep_fur"\},geometry:\{default:(\{visible_bounds_width:.*?\]\}),wool:(\{visible_bounds_width:.*?\]\})\}\}/) ?? [];
  if (!original) throw Error('VIEWER_SHEEP_MODEL_ANCHOR_CHANGED');
  if (!coat.includes('textureheight:64') || (coat.match(/uv:\[[0-9]+,(?:32|40|48)\]/g)?.length !== 6)) {
    throw Error('VIEWER_SHEEP_WOOL_UV_CHANGED');
  }
  const javaWool = coat.replace('textureheight:64','textureheight:32')
    .replace(/uv:\[([0-9]+),(32|40|48)\]/g, (_, x, y) => `uv:[${x},${Number(y) - 32}]`);
  const resource = name => JSON.stringify(`/textures/${version}/entity/sheep/${name}.png`);
  const textures = `default:${resource('sheep')},wool:${resource(wool)}`
    + (undercoat ? `,undercoat:${resource(undercoat)}` : '');
  const geometry = `default:${skin},wool:${javaWool}` + (undercoat ? `,undercoat:${skin}` : '');
  const replacement = `${marker}materials:{default:"sheep"},textures:{${textures}},geometry:{${geometry}}}`;
  return source.slice(0, start) + replacement + source.slice(start + original.length);
}
