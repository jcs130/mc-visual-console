import assert from 'node:assert/strict';
import test from 'node:test';
import { blockModelDiagnostics } from '../../src/modern-viewer/block-model-diagnostics.js';

const info = (id, ...issues) => [String(id), { cacheKey: String(id), issues }];

test('debug model reports separate mesh failures from air and fluids', () => {
  const report = blockModelDiagnostics(new Map([
    info(0, 'No valid models after transformation for block air'),
    info(86, 'No valid models after transformation for block water'),
    info(14666, 'No valid models after transformation for block shulker_box'),
    info(14999, 'No valid models after transformation for block lava', 'Other failure'),
    info(15091),
  ]));
  assert.deepEqual(report, { count: 2, examples: [
    { state: '14666', message: 'No valid models after transformation for block shulker_box' },
    { state: '14999', message: 'Other failure' },
  ] });
  assert.deepEqual(blockModelDiagnostics(undefined), { count: 0, examples: [] });
});

test('report stays bounded as new block model failures arrive', () => {
  const entries = Array.from({ length: 20 }, (_, i) => info(i, 'x'.repeat(200)));
  const result = blockModelDiagnostics(new Map(entries));
  assert.equal(result.count, 20);
  assert.equal(result.examples.length, 8);
  assert.equal(result.examples[0].message.length, 160);
});
