import assert from 'node:assert/strict';
import test from 'node:test';
import {createRoomConsent} from '../src/room-consent.js';

function seat(identity, roster) {
  const result = { time:0, messages:[] };
  result.vote = createRoomConsent({ identity, send:m => result.messages.push(m), change:s => result.state=s, now:()=>result.time });
  result.vote.roster(roster);
  return result;
}

test('only current senders can grant once, old votes and roster changes fail closed', () => {
  const a = seat('a',['b','c']);
  a.vote.request(false);
  const grant = {type:'grant',id:a.messages[0].id};
  for (const id of ['stranger','b','b']) a.vote.receive(id,grant);
  assert.equal(a.vote.start(),false);
  a.vote.receive('c',grant);
  assert.ok(a.vote.start());
  a.vote.roster(['c','b']);
  assert.ok(a.state.active);
  a.vote.roster(['c','d']);
  assert.equal(a.state,null);
  a.vote.request(true);
  a.vote.receive('c',grant);
  a.vote.receive('d',grant);
  assert.equal(a.vote.start(),false);
});

test('withdrawal and missing renewals stop a direct facilitator and require fresh approval', () => {
  const a=seat(null,['peer']), b=seat(null,['peer']);
  const deliver=(x,y)=>y.vote.receive('peer',x.messages.at(-1));
  a.vote.request(true); deliver(a,b);
  assert.equal(b.state.screen,true);
  assert.equal(a.vote.start(),false);
  b.vote.allow(); deliver(b,a);
  assert.ok(a.vote.start()); deliver(a,b);
  assert.ok(b.state.active);
  b.vote.end(); deliver(b,a);
  assert.equal(a.state,null);
  a.vote.request(false); deliver(a,b);
  b.vote.allow(); deliver(b,a);
  assert.ok(a.vote.start());
  a.time=13000; a.vote.pulse();
  assert.equal(a.state,null);
});

test('rejects requests with incomplete membership and expires pending requests', () => {
  const a=seat('a',['b']), b=seat('b',['a','c']);
  a.vote.request(false);
  b.vote.receive('a',a.messages[0]);
  assert.ok(!b.state);
  a.time=91000; a.vote.pulse();
  assert.equal(a.state,null);
});
