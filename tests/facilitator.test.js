import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { startHost } from '../src/host.js';
import { createRoom, seedRoom } from '../src/room.js';
import { facilitator } from '../src/facilitator.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const proposal = () => ({
  id: randomUUID(), text:'Make saving visible', focusId:'object-brief', agents:[], kind:'decision',
});

test('only human capability can publish or negotiate, with validated idempotency key', async t => {
  const host = await startHost({ live: {} });
  t.after(() => host.close());
  const post = async (path, token, data) => (await fetch(host.url + path, {
    method: 'POST', headers: {authorization: 'Bearer ' + token}, body: JSON.stringify(data),
  })).status;
  const draft = proposal();
  for (const path of ['/live','/live/approve']) {
    assert.equal(await post(path, host.tokens['agent-alpha'], draft), 401);
  }
  assert.equal(await post('/live', host.bridgeToken, 'offer'), 503);
  const publish = data => post('/live/approve', host.bridgeToken, data);
  assert.equal(await publish({...draft, agents:['untrusted']}), 400);
  assert.equal(host.room.snapshot().objects.length, 2);
  assert.equal(await publish(draft), 201);
  assert.equal(await publish(draft), 400);
  assert.equal(host.room.snapshot().objects.length, 3);
  assert.equal(host.room.snapshot().invocations.length, 0);
});

test('approved worker sees only the original approved card and cannot report on another job', async t => {
  const room = seedRoom(createRoom());
  room.assign({id:'other',agentId:'agent-alpha',sponsorId:'participant-owner',objectIds:['object-board'],objective:'Other work'});
  const outcome = Promise.withResolvers();
  const runner = facilitator(room, async ({ mcpUrl, tokens }) => {
    const client = new Client({ name: 'review-test', version:'1' });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), {
        requestInit: {headers:{authorization:'Bearer ' + tokens['agent-alpha']}},
      }));
      const context = await client.callTool({ name:'agent_context', arguments:{} });
      const denied = await client.callTool({ name:'report_assignment', arguments:{invocationId:'other',status:'completed'} });
      outcome.resolve({context:JSON.parse(context.content[0].text),denied});
    } catch (err) { outcome.reject(err); }
    finally { await client.close(); }
  });
  t.after(() => runner.close());
  const draft = proposal();
  runner.approve({...draft,agents:['agent-alpha']});
  room.patchObject('proposal-' + draft.id, {description:'Unapproved edit'});
  const {context,denied} = await outcome.promise;
  assert.equal(context.objects.length, 1);
  assert.equal(context.objects[0].description, draft.text);
  assert.equal(context.invocations.length, 1);
  assert.equal(denied.isError, true);
  await runner.close();
  assert.deepEqual(room.snapshot().invocations.map(i => i.status), ['assigned','failed']);
});
