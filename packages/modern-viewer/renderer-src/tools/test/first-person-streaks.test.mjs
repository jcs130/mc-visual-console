import test from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, InstancedMesh, MeshBasicMaterial, Scene, ShaderLib } from 'three';
import { applySceneWeather } from '../../src/modern-viewer/scene-quality.js';
import { createSiteOverlay } from '../../src/modern-viewer/blueprint-panel.js';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('loading placeholders are opt-in for first person without disabling repair', () => {
  const src = readFileSync(new URL('../../src/modern-viewer/client.js', import.meta.url), 'utf8');
  const refresh = src.slice(src.indexOf('function refreshChunkLoadingGuards()'), src.indexOf('function disposeChunkLoadingGuards()'));
  for (const [first, debug, expected] of [[true,false,0],[false,false,1],[true,true,1]]) {
    const guards = new Map(), sent = [];
    runInNewContext(refresh + '\nrefreshChunkLoadingGuards()', {
      isFirstPersonView:first, showChunkDiagnostics:debug, chunkLoadingGuards:guards,
      world:{}, latestPosition:{pos:{}}, renderDistance:1, chunkGuardRoot:{add(){}},
      chunkGuardMaterial:{}, chunkGuardGeometry:{}, Mesh:class {position={set(){}};scale={};},
      rendererReady:true, worldPositionReady:true, isObsOverlay:false, lastMissingChunkRequestAt:0,
      columnLoadedAt:new Map(), socket:{connected:true,volatile:{emit:name=>sent.push(name)}},
      unrenderedGuardChunkOrigins:()=>[{x:16,z:0}], stuckLoadedChunkOrigins:()=>[],
      missingLoadedChunkOrigins:()=>[{x:16,z:0}]
    });
    assert.equal(guards.size,expected);
    assert.deepEqual(sent,['requestMissingChunks']);
  }
});

test('rain stays toggleable and only first person attenuates the instanced boxes, once per material', () => {
  const scene = new Scene();
  const rain = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), 1);
  rain.name = 'rain-particles';
  const backend = { setRain(on) { if (on) scene.add(rain); rain.visible = on; } };
  const wet = { raining: true };
  applySceneWeather(backend, {}, wet);
  assert.equal(rain.material.depthWrite, true);
  applySceneWeather(backend, {}, wet, scene);
  const version = rain.material.version;
  applySceneWeather(backend, {weather:false}, wet, scene);
  assert.equal(rain.visible, false);
  applySceneWeather(backend, {}, wet, scene);
  assert.equal(rain.visible, true);
  assert.equal(rain.material.version, version);
  assert.equal(rain.material.depthWrite, false);
  const shader = { vertexShader: ShaderLib.basic.vertexShader };
  rain.material.onBeforeCompile(shader);
  assert.equal(shader.vertexShader.match(/float rainScale/g)?.length, 1);
  assert.match(shader.vertexShader, /smoothstep\(1.5, 4.0/);
  assert.match(shader.vertexShader, /smoothstep\(12.0, 21.0/);
});

test('first person fades distant blueprint edges, overview retains the complete comparison', () => {
  const site = {key:'hut', name:'Hut', size:[2,1,2], anchor:[-11,72,100], matched:1, total:2, layers:['+-..']};
  const near = createSiteOverlay(site, 'all', true);
  const overview = createSiteOverlay(site);
  assert.equal(near.count, overview.count);
  assert.equal(near.material.uniforms.localView.value, 1);
  assert.equal(overview.material.uniforms.localView.value, 0);
  assert.match(near.material.fragmentShader, /alpha \* distanceFade/);
});
