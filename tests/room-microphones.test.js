import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomMicrophones } from '../src/room-microphones.js';

test('room bindings follow transport IDs through duplicate names, replacement and reconnect', () => {
  const m = createRoomMicrophones();
  const people = [
    { participantId: 'self', local: true, label: 'Alex' },
    { participantId: 'p1', transportId: 'x', label: 'Alex' },
    { participantId: 'p2', transportId: 'y', label: 'Alex' },
  ];
  const a = { kind: 'audio', id: 'mic' }, b = { kind: 'audio', id: 'mic' };
  m.sync('room-1', people);
  m.audio('x', a, 1); m.audio('y', b, 2); m.localAudio(a, 3);
  const old = m.get('p1'), other = m.get('p2');
  assert.equal(m.get('self').track, a);
  assert.notEqual(old.generation, other.generation);
  m.audio('x', b, 4);
  m.audio('x', null, 1);
  assert.equal(m.current(old), false);
  assert.equal(m.current(other), true);
  assert.equal(m.get('p1').track, b);
  const replacement = m.get('p1');
  m.sync('room-1', people.filter(p => p.transportId !== 'x'));
  assert.equal(m.current(replacement), false);
  m.sync('room-1', [people[0], { ...people[1], participantId: 'p3' }, people[2]]);
  m.audio('x', a, 1);
  assert.equal(m.get('p3'), undefined);
  m.audio('x', a, 5);
  assert.ok(m.get('p3'));
  m.sync('room-2', people);
  assert.equal(m.current(other), false);
  assert.equal(m.get('p3'), undefined);
});

test('a presence ID change invalidates evidence on the same live source', () => {
  const m = createRoomMicrophones();
  m.sync('room', [{ participantId: 'fallback', transportId: 'peer' }]);
  m.audio('peer', { kind: 'audio', id: 'mic' }, 1);
  const before = m.get('fallback');
  m.sync('room', [{ participantId: 'announced', transportId: 'peer' }]);
  assert.equal(m.current(before), false);
  assert.ok(m.get('announced').generation > before.generation);
  m.audio('peer', null, 1);
  assert.equal(m.get('announced'), undefined);
});
