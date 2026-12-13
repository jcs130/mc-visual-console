import test from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, InstancedMesh, MeshBasicMaterial, Scene, ShaderLib } from 'three';
import { applySceneWeather } from '../../src/modern-viewer/scene-quality.js';
import { createSiteOverlay } from '../../src/modern-viewer/blueprint-panel.js';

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
