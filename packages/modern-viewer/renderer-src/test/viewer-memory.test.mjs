import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { patchRendererMemory } from '../tools/minecraft-viewer-memory-patch.mjs';
import { patchRendererMovement } from '../tools/minecraft-viewer-movement-patch.mjs';
import { patchRendererEntityVisibility, patchRendererEntityDamage } from '../tools/minecraft-viewer-entity-visibility.mjs';
import { patchRendererPlayerSkin } from '../tools/minecraft-viewer-player-skin.mjs';
import { patchObsRendererAlpha } from '../tools/minecraft-viewer-obs-alpha.mjs';
import { patchOriginalWorldBanners } from '../tools/minecraft-viewer-banner-patch.mjs';
import { patchBoatSeats, patchBoatPassengers } from '../tools/boat-seats.mjs';

test('patchRendererMemory and patchBoatPassengers anchor cleanly on bundled minecraft-renderer after existing patches', async () => {
  const rendererFile = fileURLToPath(
    new URL('../node_modules/minecraft-renderer/dist/minecraft-renderer.js', import.meta.url),
  );
  const raw = await readFile(rendererFile, 'utf8');
  const pipeline = patchRendererMemory(
    patchOriginalWorldBanners(
      patchObsRendererAlpha(
        patchRendererPlayerSkin(
          patchRendererEntityDamage(
            patchRendererEntityVisibility(
              patchRendererMovement(patchBoatPassengers(patchBoatSeats(raw))),
            ),
          ),
        ),
      ),
      '1.21.11',
    ),
  );
  assert.match(pipeline, /cortiNearestTexCache/);
  assert.match(pipeline, /cortiClearNearestTexCache/);
  assert.match(pipeline, /cortiDisposeCanvasTextures/);
  assert.match(pipeline, /forceContextLoss/);
  assert.match(pipeline, /cachedMapsImages=\{\}/);
  assert.ok(!pipeline.includes('if(!p?.playerObject||p===n.localPlayer&&g6(l))continue;'));
});
