import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveSession } from '../src/live-session.js';

test('creates a client-delegated Live WebRTC session', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => ({ transport: { type: 'webrtc', sdp: 'answer' } }),
  }));
  assert.equal(await createLiveSession('offer', 'secret'), 'answer');
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, 'https://api.openai.com/v1/live/sessions');
  assert.equal(options.method, 'POST');
  assert.equal(options.headers.Authorization, 'Bearer secret');
  assert.ok(options.signal instanceof AbortSignal);
  const body = JSON.parse(options.body);
  assert.deepEqual(body.transport, { type: 'webrtc', sdp: 'offer' });
  assert.equal(body.session.model, 'gpt-live-1.2');
  assert.deepEqual(body.session.delegation, { type: 'client' });
  assert.match(body.session.instructions, /approval/);
});

test('rejects missing inputs before contacting the API', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected'); });
  await assert.rejects(createLiveSession('', 'secret'), /required/);
  await assert.rejects(createLiveSession('offer', ''), /required/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('does not expose upstream errors or malformed responses', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('secret'); });
  await assert.rejects(createLiveSession('offer', 'secret'), { message: 'Live session creation failed' });
  fetch.mock.mockImplementation(async () => ({ ok: false, text: async () => 'secret' }));
  await assert.rejects(createLiveSession('offer', 'secret'), { message: 'Live session creation failed' });
  fetch.mock.mockImplementation(async () => ({ ok: true, json: async () => ({ transport: { type: 'webrtc' } }) }));
  await assert.rejects(createLiveSession('offer', 'secret'), { message: 'Live session creation failed' });
});
