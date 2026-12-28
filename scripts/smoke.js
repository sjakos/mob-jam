import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { createRoom, seedRoom } from '../src/room.js';
import { startMcpServer } from '../src/mcp-server.js';

const run = promisify(execFile);
const room = seedRoom(createRoom());
room.assign({ id: 'alpha-task', sponsorId: 'participant-owner', agentId: 'agent-alpha', objectIds: ['object-brief'], objective: 'Review brief' });
room.assign({ id: 'beta-task', sponsorId: 'participant-reviewer', agentId: 'agent-beta', objectIds: ['object-board'], objective: 'Review board' });
const beta = room.snapshot().invocations.find(i => i.id === 'beta-task');
const tokens = { 'agent-alpha': randomUUID(), 'agent-beta': randomUUID() };
const mixed = process.argv.includes('--mixed');
const dir = process.env.HERMES_AGENT_DIR || join(homedir(), '.hermes/hermes-agent');
const python = process.env.HERMES_PYTHON || join(dir, 'venv/bin/python');
const concurrent = mixed || process.argv.includes('--live');
const ready = Promise.withResolvers();
let overlapping = false;
// Synchronize the two workers at startup, without delaying completion reports.
const synchronizedRoom = {
  ...room,
  async report(agent, update) {
    const result = room.report(agent, update);
    if (update.status === 'running') {
      if (room.snapshot().invocations.every(task => task.status === 'running')) {
        overlapping = true;
        ready.resolve();
      }
      const timer = setTimeout(ready.resolve, 20000);
      try { await ready.promise; } finally { clearTimeout(timer); }
    }
    return result;
  },
};
const server = await startMcpServer(concurrent ? synchronizedRoom : room, { tokens });
const adapter = {
  command: python,
  args: [join(import.meta.dirname, 'hermes-smoke.py')],
  env: { HERMES_AGENT_DIR: dir, MOB_MCP_URL: server.url, MOB_TOKEN: tokens['agent-alpha'], MOB_OBJECT_ID: 'object-brief' },
};
try {
  if (concurrent) {
    const { live } = await import('./live.js');
    await live(room, server.url, tokens, mixed ? adapter : null);
    assert.ok(overlapping, 'Both assignments must be running together');
    console.log('Overlapping assignments and both attributed artifacts verified.');
  } else {
    await run(adapter.command, adapter.args, {
      timeout: 45000, env: { PATH: process.env.PATH, HOME: homedir(), ...adapter.env },
    });
    const { invocations, artifacts, views } = room.snapshot();
    assert.deepEqual(invocations.find(i => i.id === beta.id), beta);
    assert.equal(invocations.find(i => i.id === 'alpha-task').status, 'completed');
    assert.equal(artifacts.length, 1);
    assert.equal(artifacts[0].agentId, 'agent-alpha');
    assert.equal(artifacts[0].invocationId, 'alpha-task');
    assert.equal(artifacts[0].kind, 'hermes-mcp-smoke');
    assert.ok(views.some(v => v.createdBy === 'agent-alpha' && v.kind === 'work-list'
      && v.objectIds.length === 1 && v.objectIds[0] === 'object-brief'));
    console.log('Hermes MCP verified scoped view and report. Beta assignment unchanged.');
  }
} finally {
  await server.close();
}
