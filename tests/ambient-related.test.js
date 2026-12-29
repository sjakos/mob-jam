import test from 'node:test';
import assert from 'node:assert/strict';
import { relatedNotes } from '../src/ambient-related.js';

test('finds text overlap across topics and explains it', () => {
  const note = { id: 'a', topic: 'delivery', text: 'Cache invalidation needs a retry queue.' };
  const result = relatedNotes('Retry queue for cache invalidation', [note, { id: 'b', topicTitle: 'Cache invalidation', text: 'Unrelated material' }]);
  assert.equal(result.length, 1);
  assert.equal(result[0].note, note);
  assert.match(result[0].reason, /Shared terms: /);
});

test('empty, generic, single-term and title-only overlap do not match', () => {
  assert.deepEqual(relatedNotes('', []), []);
  assert.deepEqual(relatedNotes('the team should make notes', [{ text: 'the team should make notes' }]), []);
  assert.deepEqual(relatedNotes('Cache rollout', [{ text: 'Cache policy' }, { topicTitle: 'Cache rollout', text: 'Other material' }]), []);
  assert.deepEqual(relatedNotes('Cache rollout', null), []);
});

test('limits results and breaks ties deterministically', () => {
  const notes = ['d', 'b', 'a', 'c'].map(id => ({ id, text: 'Cache rollout plan ' + id }));
  assert.deepEqual(relatedNotes('Cache rollout', notes).map(r => r.note.id), ['a', 'b', 'c']);
});
