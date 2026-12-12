import test from 'node:test';
import assert from 'node:assert/strict';
import {gateRendererDiagnostics} from '../../src/modern-viewer/renderer-diagnostics.js';

test('hidden debug charts do no canvas or GPU work and keep visible frame pairs intact', () => {
  const calls = [];
  const stats = {markStart(){calls.push('start')},markEnd(){calls.push('end')},
    setVisibility(level){calls.push(level)},dispose(){calls.push('disposed')}};
  const renderer = {stats, config:{statsVisible:0}};
  assert.equal(gateRendererDiagnostics({}), false);
  assert.equal(gateRendererDiagnostics(renderer), true);
  assert.equal(gateRendererDiagnostics(renderer), false);
  for (let i=0;i<60;i++){stats.markStart();stats.markEnd();stats.setVisibility(0)}
  assert.deepEqual(calls,[0]);
  stats.setVisibility(2);
  renderer.config.statsVisible=2;
  stats.markStart();
  renderer.config.statsVisible=0;
  stats.markEnd();
  stats.setVisibility(0);stats.markStart();stats.markEnd();stats.dispose();
  assert.deepEqual(calls,[0,2,'start','end',0,'disposed']);
});
