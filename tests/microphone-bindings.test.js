import test from 'node:test';
import assert from 'node:assert/strict';
import { createMicrophoneBindings } from '../src/microphone-bindings.js';

test('microphone generations survive replacement and reject stale removals', () => {
  const events = [];
  const registry = createMicrophoneBindings((...event) => events.push(event));
  const a = { kind: 'audio', id: 'same' };
  const b = { kind: 'audio', id: 'same' };
  const c = { kind: 'audio', id: 'same' };
  const first = registry.bind('connection-1', a);
  const other = registry.bind('connection-2', c);
  assert.notEqual(first.generation, other.generation);
  assert.equal(registry.bind('connection-1', a), first);
  const replacement = registry.bind('connection-1', b);
  assert.ok(replacement.generation > first.generation);
  registry.remove('connection-1', a);
  assert.equal(registry.get('connection-1'), replacement);
  registry.clear();
  const reused = registry.bind('connection-1', a);
  assert.ok(reused.generation > replacement.generation);
  assert.deepEqual(events[2], ['connection-1', null, first.generation]);
  assert.equal(registry.bind('connection-3', { kind: 'video' }), undefined);
  assert.equal(registry.bind('connection-3', { kind: 'audio', readyState: 'ended' }), undefined);
});
