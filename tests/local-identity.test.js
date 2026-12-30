import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceDestination } from '../src/local-identity.js';
import { createPresence } from '../src/presence.js';

test('Workspace navigation has a separate origin and carries no Local state', () => {
  const origin = 'http://localhost:5173';
  assert.equal(workspaceDestination(undefined, origin), null);
  assert.equal(workspaceDestination('/workspace', origin), null);
  assert.equal(workspaceDestination(origin + '/workspace', origin), null);
  assert.equal(workspaceDestination('http://localhost:5190/', origin), null);
  for (const url of ['javascript:alert(1)', 'http://example.com', 'https://user:pass@example.com', 'https://example.com/?token=secret', 'https://example.com/#draft']) {
    assert.equal(workspaceDestination(url, origin), null);
  }
  assert.equal(workspaceDestination('https://workspace.example/entry', origin), 'https://workspace.example/entry');
  assert.equal(workspaceDestination('http://127.0.0.1:5174/', origin), 'http://127.0.0.1:5174/');
});

test('peer identity claims cannot confer verification and new sessions get new IDs', () => {
  let serial = 0, alias = 'Alex';
  const presence = createPresence({
    getPeer: () => null,
    notebook: { author: () => alias, currentTopic: () => null },
  }, {
    uuid: () => (++serial).toString(16).padStart(36, '0'),
    schedule: () => 1, unschedule: () => {},
  });
  presence.status('Connected');
  presence.roster([{ identity: 'peer' }]);
  presence.receive('peer', {
    kind: 'participant-presence', participantId: 'f'.repeat(36), label: 'Alex',
    identityKind: 'verified', verified: true, presenting: false,
    runIds: [], runsVersion: 0, part: 0, parts: 1,
  });
  const [local, guest] = presence.people();
  assert.equal(local.identityKind, 'local');
  assert.equal(guest.identityKind, 'guest');
  assert.notEqual(local.participantId, guest.participantId);
  alias = 'Renamed';
  assert.equal(presence.people()[0].participantId, local.participantId);
  presence.status('Disconnected');
  presence.status('Connected');
  assert.notEqual(presence.people()[0].participantId, local.participantId);
  assert.equal(presence.people().length, 1);
  presence.close();
});
