import test from 'node:test';
import assert from 'node:assert/strict';
import { attribute, fixtures, run } from '../scripts/speaker-attribution.js';

test('controlled attribution has no wrong suggestions and covers clean turns', () => {
  const results = run();
  assert.equal(results.reduce((n, r) => n + r.wrong, 0), 0);
  assert.deepEqual(results.find(r => r.name === 'clean turns'),
    { name: 'clean turns', correct: 2, wrong: 0, unknown: 0 });
  assert.equal(results.reduce((n, r) => n + r.correct, 0), 6);
  assert.equal(results.reduce((n, r) => n + r.unknown, 0), 8);
});

test('arrival time never changes attribution', () => {
  for (const f of fixtures()) for (const [c] of f.captions) {
    assert.equal(attribute({ ...c, arrival: -10000 }, f.intervals),
      attribute({ ...c, arrival: 100000 }, f.intervals));
  }
});

test('gaps and unconsented audible sources prevent attribution', () => {
  const c = { start: 0, end: 100, aligned: true, generation: 1 };
  const i = { start: 0, end: 40, source: 'A', consent: true, generation: 1 };
  assert.equal(attribute(c, [i, { ...i, start: 60, end: 100 }]), null);
  assert.equal(attribute(c, [{ ...i, end: 100 },
    { ...i, source: 'B', consent: false }]), null);
});
