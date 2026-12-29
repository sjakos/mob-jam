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

test('note dispatch rejects stale evidence and mixed public/private requests before starting workers', async t => {
  const room = seedRoom(createRoom());
  const unexpected = () => assert.fail('unapproved dispatch');
  const gateway = facilitator(room, unexpected, unexpected);
  t.after(() => gateway.close());
  const noteId = randomUUID();
  room.doc.getMap('notebookNotes').set(noteId, {
    id: noteId, topic: 'Invite', label: 'Question', text: 'Retry?',
    pin: { x: 0.25, y: 0.5 }, image: 'data:image/jpeg;base64,/9j/AAAA',
  });
  const request = {
    id: randomUUID(), noteId, noteIds: [noteId], agents: ['agent-beta'], mode: 'options',
    text: '[Invite / Question · pin 25% across, 50% down] Retry?',
  };
  assert.throws(() => gateway.ask({...request, text: 'Old revision'}), /Notes changed/);
  assert.throws(() => gateway.ask({...request, image: 'data:image/jpeg;base64,/9j/BBBB'}), /Image changed/);
  assert.throws(() => gateway.ask({...request, mode: 'research'}), /Public query only/);
  assert.throws(() => gateway.ask({...request, mode: 'research', noteIds: [], image: 'data:image/jpeg;base64,/9j/AAAA'}), /Public query only/);
  assert.equal(room.snapshot().invocations.length, 0);
});

test('scoped workers must submit a review summary and can retry rejected reports', async t => {
  const room = seedRoom(createRoom());
  const done = Promise.withResolvers();
  const runner = facilitator(room, async ({room:scoped}) => {
    try {
      const agent = 'agent-alpha';
      const invocationId = scoped.listAssignments(agent)[0].id;
      const complete = artifact => scoped.report(agent,{invocationId,status:'completed',artifact});
      for (const invalid of [undefined,{}, {kind:'review',summary:' '},{kind:'other',summary:'Ok'}]) {
        assert.throws(() => complete(invalid), /review summary/);
      }
      assert.equal(room.snapshot().artifacts.length,0);
      complete({kind:'review',summary:'Check retry behavior.'});
      done.resolve();
    } catch (error) { done.reject(error); }
  });
  t.after(() => runner.close());
  runner.approve({...proposal(),agents:['agent-alpha']});
  await done.promise;
  assert.equal(room.snapshot().invocations[0].status,'completed');
});
