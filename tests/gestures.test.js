import test from 'node:test';
import assert from 'node:assert/strict';
import { validGesture } from '../src/gestures.js';

test('validates bounded stage-scoped ephemeral annotations', () => {
  const base = { kind: 'gestures', stageId: 'view:1', color: '#ffb454' };
  assert.equal(validGesture({ ...base, action: 'stroke', points: [[0, 0], [0.2, 1]] }), true);
  assert.equal(validGesture({ ...base, action: 'arrow', points: [[0, 0], [1, 1]] }), true);
  assert.equal(validGesture({ ...base, action: 'reaction', emoji: '👍' }), true);
  for (const change of [
    { points: [[0, 0], [2, 1]] },
    { points: [[0, 0], [NaN, 1]] },
    { points: Array(121).fill([0, 0]) },
    { color: 'url(evil)' },
    { stageId: '' },
    { action: 'arrow', points: [[0, 0], [0, 1], [1, 1]] }
  ]) assert.equal(validGesture({ ...base, action: 'stroke', points: [[0, 0], [1, 1]], ...change }), false);
  assert.equal(validGesture({ ...base, action: 'reaction', emoji: '<script>' }), false);
});
