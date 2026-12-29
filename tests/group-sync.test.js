import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import * as Y from 'yjs';
import { startGroupSync } from '../src/group-sync.js';

function network() {
  const rooms = new Map();
  const packets = [];
  function add(identity) {
    const room = new EventEmitter();
    room.localParticipant = {
      identity,
      async publishData(data, options) {
        assert.equal(options.reliable, true);
        packets.push(data);
        for (const [id, peer] of rooms) {
          if (id !== identity && peer.online && (!options.destinationIdentities || options.destinationIdentities.includes(id))) {
            peer.emit('dataReceived', data, { identity }, 'reliable', options.topic);
          }
        }
      },
    };
    room.online = true;
    rooms.set(identity, room);
    for (const [id, peer] of rooms) if (id !== identity) peer.emit('participantConnected', { identity });
    return room;
  }
  return { add, packets };
}

async function settle() {
  for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve));
}

test('concurrent edits, late join and large image updates converge', async () => {
  const net = network();
  const docs = [new Y.Doc(), new Y.Doc(), new Y.Doc()];
  const errors = [];
  const a = net.add('a');
  const stopA = startGroupSync(a, docs[0], e => errors.push(e));
  const b = net.add('b');
  const stopB = startGroupSync(b, docs[1], e => errors.push(e));
  docs[0].getMap('data').set('a', 'one');
  docs[1].getMap('data').set('b', 'two');
  const jpeg = 'data:image/jpeg;base64,' + 'abcd'.repeat(100000);
  docs[0].getMap('data').set('image', jpeg);
  await settle();
  const c = net.add('c');
  const stopC = startGroupSync(c, docs[2], e => errors.push(e));
  await settle();
  for (const doc of docs) assert.deepEqual(doc.getMap('data').toJSON(), { a: 'one', b: 'two', image: jpeg });
  assert.ok(net.packets.length > 30);
  assert.deepEqual(errors, []);
  stopA(); stopB(); stopC();
});

for (const event of ['reconnecting', 'signalReconnecting']) test(event + ' reconciles offline edits in both directions', async () => {
  const net = network();
  const a = net.add('a'), b = net.add('b');
  const x = new Y.Doc(), y = new Y.Doc();
  const stopA = startGroupSync(a, x), stopB = startGroupSync(b, y);
  await settle();
  b.online = false;
  b.emit(event);
  x.getMap('data').set('a', 1);
  y.getMap('data').set('b', 2);
  await settle();
  b.online = true;
  b.emit('reconnected');
  await settle();
  assert.deepEqual(x.getMap('data').toJSON(), { a: 1, b: 2 });
  assert.deepEqual(y.getMap('data').toJSON(), { a: 1, b: 2 });
  stopA(); stopB();
});

test('rejects malformed frames and detaches listeners', async () => {
  const net = network();
  const a = net.add('a');
  const errors = [];
  const stop = startGroupSync(a, new Y.Doc(), e => errors.push(e));
  a.emit('dataReceived', new Uint8Array(3), { identity: 'b' }, 'reliable', 'mob-group-yjs-v1');
  assert.equal(errors.length, 1);
  stop();
  assert.equal(a.listenerCount('dataReceived'), 0);
  await settle();
});
