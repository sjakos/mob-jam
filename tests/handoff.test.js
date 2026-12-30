import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createHandoffs } from '../src/handoff.js';

test('handoffs reject forged senders, duplicates, other recipients and stale sessions', () => {
  let now = 100;
  let roster = [{participantId:'mine', local:true},{participantId:'theirs',transportId:'peer'}];
  const handoffs = createHandoffs({people:() => roster, now:() => now});
  const message = {id:randomUUID(), sender:'theirs', target:'mine', text:'Review the design.', createdAt:now};
  assert.equal(handoffs.receive('impostor',message),false);
  assert.equal(handoffs.receive('peer',{...message,target:'other'}),false);
  assert.equal(handoffs.receive('peer',message),true);
  const [entry] = handoffs.list();
  assert.equal(handoffs.receive('peer',message),false);
  assert.equal(handoffs.isCurrent(entry),true);
  handoffs.clear();
  assert.equal(handoffs.receive('peer',message),false);
  assert.equal(handoffs.isCurrent(entry),false);
  roster = [{participantId:'mine', local:true},{participantId:'new',transportId:'peer'}];
  assert.equal(handoffs.receive('peer',{...message,id:randomUUID()}),false);
  assert.equal(handoffs.receive('peer',{...message,id:randomUUID(),sender:'new'}),true);
  now += 120_000;
  assert.deepEqual(handoffs.list(),[]);
});
