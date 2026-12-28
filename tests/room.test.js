import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { createRoom, seedRoom, ROOM_ID } from '../src/room.js';

test('seeds stable shared fixtures and publishes snapshots', () => {
  const room = seedRoom(createRoom());
  const seen = [];
  const unsubscribe = room.subscribe(snapshot => seen.push(snapshot));
  room.patchObject('object-brief', { title: 'Updated brief' });
  unsubscribe();
  room.patchObject('object-brief', { title: 'After unsubscribe' });
  assert.equal(room.doc.guid, ROOM_ID);
  assert.equal(room.snapshot().objects.find(x => x.id === 'object-brief').title, 'After unsubscribe');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].objects.find(x => x.id === 'object-brief').title, 'Updated brief');
  assert.ok(room.snapshot().participants.some(x => x.id === 'agent-alpha'));
});

test('independently seeded replicas merge concurrent updates', () => {
  const a = seedRoom(createRoom());
  const b = seedRoom(createRoom(new Y.Doc()));
  Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc));
  a.patchObject('object-brief', { title: 'From A' });
  b.patchObject('object-board', { title: 'From B' });
  const aUpdate = Y.encodeStateAsUpdate(a.doc, Y.encodeStateVector(b.doc));
  const bUpdate = Y.encodeStateAsUpdate(b.doc, Y.encodeStateVector(a.doc));
  Y.applyUpdate(a.doc, bUpdate);
  Y.applyUpdate(b.doc, aUpdate);
  assert.equal(a.snapshot().objects.find(x => x.id === 'object-board').title, 'From B');
  assert.equal(b.snapshot().objects.find(x => x.id === 'object-brief').title, 'From A');
});

test('patches independent allowed fields and validates persistent views', () => {
  const room = seedRoom(createRoom());
  room.patchObject('object-brief', { title: 'New title' });
  room.patchObject('object-brief', { status: 'review' });
  assert.deepEqual({ title: room.snapshot().objects.find(x => x.id === 'object-brief').title, status: room.snapshot().objects.find(x => x.id === 'object-brief').status }, { title: 'New title', status: 'review' });
  assert.throws(() => room.patchObject('object-brief', { dangerous: 'value' }), /field/i);
  const view = room.createView({ id: 'view-review', kind: 'work-list', objectIds: ['object-brief'], status: 'review', config: { compact: true } });
  assert.deepEqual({ id: view.id, kind: view.kind, status: view.status }, { id: 'view-review', kind: 'work-list', status: 'review' });
  assert.throws(() => room.createView({ id: 'unsafe', kind: 'script', source: 'bad' }), /kind|disallowed/i);
  room.removeView('view-review');
  assert.equal(room.snapshot().views.length, 1);
});

test('scopes assignments to known objects and sponsor, and exposes only assigned context', () => {
  const room = seedRoom(createRoom());
  assert.throws(() => room.assign({ sponsorId: 'participant-owner', agentId: 'agent-alpha', objectIds: ['missing'], objective: 'Do work' }), /object/i);
  assert.throws(() => room.assign({ sponsorId: 'participant-reviewer', agentId: 'agent-alpha', objectIds: ['object-brief'], objective: 'Do work' }), /sponsor/i);
  const task = room.assign({ id: 'invocation-one', sponsorId: 'participant-owner', agentId: 'agent-alpha', objectIds: ['object-brief'], objective: 'Review the brief' });
  assert.deepEqual(room.agentContext('agent-alpha').objects.map(x => x.id), ['object-brief']);
  assert.deepEqual(room.agentContext('agent-beta').objects, []);
  assert.deepEqual(room.listAssignments('agent-beta'), []);
  assert.equal(task.status, 'assigned');
  assert.throws(() => room.createAgentView('agent-alpha', { id: 'view-outside', kind: 'object-card', objectId: 'object-board' }), /scope/i);
  assert.equal(room.createAgentView('agent-alpha', { id: 'view-in-scope', kind: 'object-card', objectId: 'object-brief' }).createdBy, 'agent-alpha');
});

test('enforces invocation ownership, terminal transitions, replay-safe artifacts, and revocation', () => {
  const room = seedRoom(createRoom());
  room.assign({ id: 'invocation-one', sponsorId: 'participant-owner', agentId: 'agent-alpha', objectIds: ['object-brief'], objective: 'Review' });
  assert.throws(() => room.report('agent-beta', { invocationId: 'invocation-one', status: 'completed' }), /owner|assigned/i);
  const report = { invocationId: 'invocation-one', status: 'completed', artifact: { type: 'note', content: 'Looks good', id: 'caller-id' } };
  const first = room.report('agent-alpha', report);
  assert.deepEqual(room.report('agent-alpha', report), first);
  assert.equal(room.snapshot().artifacts.length, 1);
  assert.equal(room.snapshot().artifacts[0].id, 'invocation-one');
  assert.throws(() => room.report('agent-alpha', { invocationId: 'invocation-one', status: 'failed' }), /terminal|transition/i);
  room.assign({ id: 'invocation-two', sponsorId: 'participant-owner', agentId: 'agent-alpha', objectIds: ['object-board'], objective: 'Sketch' });
  room.revokeAgent('agent-alpha');
  assert.deepEqual(room.listAssignments('agent-alpha'), []);
  assert.throws(() => room.report('agent-alpha', { invocationId: 'invocation-two', status: 'completed' }), /revok/i);
  assert.throws(() => room.createAgentView('agent-alpha', { id: 'view-revoked', kind: 'object-card', objectId: 'object-brief' }), /scope|revok/i);
  assert.throws(() => room.assign({ sponsorId: 'participant-owner', agentId: 'agent-alpha', objectIds: ['object-brief'], objective: 'Again' }), /revok/i);
});
