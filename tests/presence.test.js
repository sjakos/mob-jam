import test from 'node:test';
import assert from 'node:assert/strict';
import { createPresence } from '../src/presence.js';

function fixture(group, offset = 0) {
  let clock = 0, serial = offset, pulse, sent = [], changes = 0, topic = 'Overview';
  const presence = createPresence({
    group, getPeer: () => ({ sendPresence: m => sent.push(structuredClone(m)) }),
    notebook: { author: () => 'Alex', currentTopic: () => ({ title: topic }) },
    change: () => changes++,
  }, {
    now: () => clock,
    uuid: () => (++serial).toString(16).padStart(36, '0'),
    schedule: fn => { pulse = fn; return 1; },
    unschedule: () => { pulse = undefined; },
  });
  return { presence, sent, advance: n => { clock += n; pulse?.(); }, changes: () => changes,
    topic: value => { topic = value; } };
}
const id = n => n.toString(16).padStart(36, '0');
const packet = (n, fields = {}) => ({ kind: 'participant-presence', participantId: id(n),
  label: 'Alex', presenting: true, topic: 'Decisions', runIds: ['run-one'],
  runsVersion: 0, part: 0, parts: 1, ...fields });

test('direct presence is ephemeral, opt-in and clears on reconnect', () => {
  const f = fixture();
  const p = f.presence;
  p.status('Connected'); p.roster([{ identity: 'peer' }]);
  p.receive('peer', packet(2));
  assert.equal(p.people().length, 2);
  assert.equal(p.people()[1].presenting, true);
  assert.equal(f.sent.at(-1).topic, '');
  p.setTopicSharing(true);
  assert.equal(f.sent.at(-1).topic, 'Overview');
  p.setTopicSharing(false);
  assert.equal(f.sent.at(-1).topic, '');
  p.trackRuns(['run-one', 'run-one', 'bad id']);
  assert.deepEqual(f.sent.at(-1).runIds, ['run-one']);
  p.trackRuns(['run-two']);
  assert.deepEqual(f.sent.at(-1).runIds, ['run-one', 'run-two']);
  p.trackRuns(Array.from({ length: 24 }, (_, i) => 'new-' + i));
  assert.equal(f.sent.at(-1).runIds.length, 24);
  assert.equal(f.sent.at(-1).runIds[0], 'new-0');
  p.setTopicSharing(true);
  f.advance(12001);
  assert.equal(p.people()[1].topic, '');
  assert.deepEqual(p.people()[1].runIds, []);
  p.status('Disconnected');
  assert.deepEqual(p.people(), []);
  p.status('Connected');
  assert.deepEqual(p.people()[0].runIds, []);
  assert.equal(p.people()[0].topic, '');
  p.close();
});

test('group binds claims to roster, handles duplicate labels, simultaneous screens and late join', () => {
  const f = fixture({ identity: 'local' }), p = f.presence;
  p.status('Connected');
  p.roster([{ identity: 'one', sharing: true }, { identity: 'two', sharing: true }]);
  p.receive('intruder', packet(4));
  p.receive('one', packet(2));
  p.receive('two', packet(3));
  const people = p.people();
  assert.equal(people.length, 3);
  assert.equal(people.filter(x => x.presenting).length, 2);
  assert.equal(new Set(people.map(x => x.participantId)).size, 3);
  assert.equal(people[1].label, people[2].label);
  p.receive('two', packet(2));
  assert.equal(p.people()[2].participantId, id(3));
  f.advance(12001);
  p.receive('two', packet(4));
  assert.equal(p.people()[2].participantId, id(3));
  p.roster([{ identity: 'two', sharing: false }, { identity: 'three', sharing: false }]);
  assert.equal(p.people().length, 3);
  assert.equal(p.people()[1].presenting, false);
  assert.equal(p.people()[2].label, 'Guest');
  p.close();
});

test('transport reconnect retains participant identity but clears sharing consent', () => {
  const f = fixture({ identity: 'local' }), p = f.presence;
  p.status('Connected');
  const first = p.people()[0].participantId;
  p.setTopicSharing(true);
  p.setPresenting(true);
  p.status('Reconnecting');
  assert.deepEqual(p.people(), []);
  p.status('Connected');
  assert.equal(p.people()[0].participantId, first);
  assert.equal(p.people()[0].topic, '');
  assert.equal(p.people()[0].presenting, false);
  p.status('Reconnecting');
  p.status('Disconnected');
  p.status('Connected');
  assert.notEqual(p.people()[0].participantId, first);
  p.close();
});

test('all active runs survive chunking, partial batches cannot authorize stale claims', () => {
  const sender = fixture(), receiver = fixture({ identity: 'local' }, 100);
  const a = sender.presence, b = receiver.presence;
  a.status('Connected');
  b.status('Connected'); b.roster([{ identity: 'sender' }]);
  const ids = Array.from({ length: 30 }, (_, i) => 'run-' + i);
  a.setActiveRuns(ids);
  sender.sent.length = 0;
  a.trackRuns(ids);
  const packets = sender.sent.slice();
  assert.equal(packets.length, 2);
  assert.ok(packets.every(m => JSON.stringify(m).length < 4096));
  b.receive('sender', packets[1]);
  assert.deepEqual(b.people()[1].runIds, []);
  b.receive('sender', packets[0]);
  assert.deepEqual(b.people()[1].runIds, ids);
  const old = packets[0];
  sender.sent.length = 0;
  a.setActiveRuns(ids.slice(0, 5));
  const newer = sender.sent.at(-1);
  assert.equal(newer.runIds.length, 5);
  // A completed newer version cannot be overwritten by a delayed earlier version.
  for (const packet of sender.sent) b.receive('sender', packet);
  const current = b.people()[1].runIds;
  b.receive('sender', old);
  assert.deepEqual(b.people()[1].runIds, current);
  assert.equal(a.people()[0].runIds.length, 29);
  a.close(); b.close();
});
