import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createGroupInvite } from '../scripts/group-invite.js';

const credentials = { apiKey: 'test-key', apiSecret: 'test-secret' };

test('invite grants screen sharing, microphone, data and subscription for 30 minutes', async () => {
  const jwt = await createGroupInvite({ room: 'room_1', identity: 'guest-1', ...credentials });
  const [header, payload, signature] = jwt.split('.');
  assert.equal(signature, createHmac('sha256', credentials.apiSecret).update(header + '.' + payload).digest('base64url'));
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
  assert.equal(claims.iss, credentials.apiKey);
  assert.equal(claims.sub, 'guest-1');
  assert.equal(claims.exp - claims.nbf, 1800);
  assert.deepEqual(claims.video, {
    roomJoin: true, room: 'room_1', canPublish: true,
    canPublishSources: ['screen_share', 'microphone'], canPublishData: true,
    canSubscribe: true, roomAdmin: false,
  });
});

test('rejects invalid identifiers and missing credentials', async () => {
  for (const invalid of ['', 'a b', '../room', 'x'.repeat(65), undefined, 123]) {
    await assert.rejects(createGroupInvite({ room: invalid, identity: 'guest', ...credentials }), /Invalid room/);
    await assert.rejects(createGroupInvite({ room: 'room', identity: invalid, ...credentials }), /Invalid participant/);
  }
  await assert.rejects(createGroupInvite({ room: 'room', identity: 'guest', apiKey: 'secret-marker' }), error => {
    assert.match(error.message, /credentials/);
    assert.doesNotMatch(error.message, /secret-marker/);
    return true;
  });
});
