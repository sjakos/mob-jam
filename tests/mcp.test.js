import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createRoom, seedRoom } from '../src/room.js';
import { createFixtureRepo } from '../src/fixture-repo.js';
import { startMcpServer } from '../src/mcp-server.js';

const TOKENS = { 'agent-alpha': 'alpha-secret', 'agent-beta': 'beta-secret' };

async function connect(url, token, name = 'test') {
  const client = new Client({ name, version: '0.1.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return client;
}

test('independent CLI processes complete only their scoped fixture assignments', async () => {
  const room = seedRoom(createRoom());
  room.assign({ id: 'alpha-task', sponsorId: 'participant-owner', agentId: 'agent-alpha', objectIds: ['object-brief'], objective: 'Review brief' });
  room.assign({ id: 'beta-task', sponsorId: 'participant-reviewer', agentId: 'agent-beta', objectIds: ['object-board'], objective: 'Review board' });
  const server = await startMcpServer(room, { tokens: TOKENS });
  const fixture=await createFixtureRepo();
  try {
    const launch = (agentId, token) => {
      const child = spawn(process.execPath, ['src/agent-client.js', server.url, token, agentId], { stdio: ['ignore', 'pipe', 'pipe'], env:{...process.env,MOB_FIXTURE_REPO:fixture.path} });
      return new Promise((resolve, reject) => {
        let stdout = ''; let stderr = '';
        child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
        child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
        child.once('error', reject);
        child.once('close', code => code === 0 ? resolve(JSON.parse(stdout)) : reject(new Error(`CLI exited ${code}: ${stderr}`)));
      });
    };
    const [alpha, beta] = await Promise.all([launch('agent-alpha', TOKENS['agent-alpha']), launch('agent-beta', TOKENS['agent-beta'])]);
    assert.deepEqual(alpha.assignments.map(item => item.id), ['alpha-task']);
    assert.deepEqual(beta.assignments.map(item => item.id), ['beta-task']);
    assert.deepEqual(room.snapshot().invocations.map(item => item.status), ['completed', 'completed']);
    assert.deepEqual(room.snapshot().views.filter(view => view.createdBy).map(view => view.createdBy).sort(), ['agent-alpha', 'agent-beta']);
    assert.equal(room.snapshot().artifacts.length, 2);
    assert.ok(room.snapshot().artifacts.every(a=>a.diff.includes('diff --git') && a.testReport.exitCode===0));
  } finally { await server.close(); await fixture.cleanup(); }
});

test('MCP enforces assignment scope, artifact replay safety, and immediate revocation', async () => {
  const room = seedRoom(createRoom());
  room.assign({ id: 'alpha-task', sponsorId: 'participant-owner', agentId: 'agent-alpha', objectIds: ['object-brief'], objective: 'Review brief' });
  const server = await startMcpServer(room, { tokens: TOKENS });
  const alpha = await connect(server.url, TOKENS['agent-alpha'], 'alpha');
  const beta = await connect(server.url, TOKENS['agent-beta'], 'beta');
  try {
    const outOfScope = await alpha.callTool({ name: 'create_view', arguments: { definition: { id: 'outside', kind: 'object-card', objectId: 'object-board' } } });
    assert.equal(outOfScope.isError, true);
    const wrongOwner = await beta.callTool({ name: 'report_assignment', arguments: { invocationId: 'alpha-task', status: 'completed' } });
    assert.equal(wrongOwner.isError, true);
    const artifact = { kind: 'fixture', summary: 'deterministic test result' };
    const completed = await alpha.callTool({ name: 'report_assignment', arguments: { invocationId: 'alpha-task', status: 'completed', artifact } });
    assert.equal(completed.isError, undefined);
    const replay = await alpha.callTool({ name: 'report_assignment', arguments: { invocationId: 'alpha-task', status: 'completed', artifact } });
    assert.equal(replay.isError, undefined);
    const conflict = await alpha.callTool({ name: 'report_assignment', arguments: { invocationId: 'alpha-task', status: 'completed', artifact: { kind: 'other' } } });
    assert.equal(conflict.isError, true);
    room.assign({ id: 'alpha-next', sponsorId: 'participant-owner', agentId: 'agent-alpha', objectIds: ['object-brief'], objective: 'Second task' });
    room.revokeAgent('agent-alpha');
    await assert.rejects(alpha.callTool({ name: 'list_assignments', arguments: {} }), /403|revoked/i);
  } finally {
    await Promise.all([alpha.close(), beta.close()]);
    await server.close();
  }
});

test('HTTP boundary rejects untrusted origins and preexisting sessions', async () => {
  const server = await startMcpServer(seedRoom(createRoom()), { tokens: TOKENS });
  try {
    const origin = await fetch(server.url, { method: 'POST', headers: { authorization: `Bearer ${TOKENS['agent-alpha']}`, origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' });
    assert.equal(origin.status, 403);
    const session = await fetch(server.url, { method: 'POST', headers: { authorization: `Bearer ${TOKENS['agent-alpha']}`, 'mcp-session-id': 'foreign', 'content-type': 'application/json' }, body: '{}' });
    assert.equal(session.status, 400);
  } finally { await server.close(); }
});

test('failed fixture job does not prevent another independent agent completing', async () => {
  const room = seedRoom(createRoom());
  room.assign({ id:'alpha-failed', sponsorId:'participant-owner',agentId:'agent-alpha',objectIds:['object-brief'],objective:'Probe failure' });
  room.assign({ id:'beta-success', sponsorId:'participant-reviewer',agentId:'agent-beta',objectIds:['object-board'],objective:'Probe independent success' });
  const server=await startMcpServer(room,{tokens:TOKENS});
  const fixture=await createFixtureRepo();
  const launch=(agentId,repo)=>new Promise((resolve,reject)=>{
    const p=spawn(process.execPath,['src/agent-client.js',server.url,TOKENS[agentId],agentId],{env:{...process.env,MOB_FIXTURE_REPO:repo},stdio:['ignore','pipe','pipe']});
    let stderr='';p.stderr.on('data',b=>stderr+=b);p.stdout.resume();p.on('error',reject);p.on('close',code=>code===0?resolve():reject(new Error(stderr)));
  });
  try {
    await Promise.all([launch('agent-alpha', fixture.path+'/invalid'),launch('agent-beta',fixture.path)]);
    const status=Object.fromEntries(room.snapshot().invocations.map(x=>[x.id,x.status]));
    assert.deepEqual(status,{'alpha-failed':'failed','beta-success':'completed'});
    assert.equal(room.snapshot().artifacts.find(x=>x.invocationId==='beta-success').testReport.exitCode,0);
  }finally{await server.close();await fixture.cleanup();}
});
