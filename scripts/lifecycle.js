import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createRoom, seedRoom } from '../src/room.js';
import { startMcpServer } from '../src/mcp-server.js';
import { withWorkers } from './live.js';

// WSL/POSIX. Give each CLI its own process group so cancellation includes children.
function launch(worker) {
  const args = [...worker.args];
  args[args.length - 1] += ' Wait for running to be acknowledged before reading context. If agent_context returns a temporary error, retry it once before reporting.';
  const child = spawn(worker.command, args, { ...worker.options, detached: true, stdio: 'ignore' });
  const done = once(child, 'close');
  function stop() {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    try { process.kill(-child.pid, 'SIGKILL'); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
  return { done, stop };
}

async function round(cancelled) {
  const room = seedRoom(createRoom());
  const tokens = { 'agent-alpha': randomUUID(), 'agent-beta': randomUUID() };
  const survivor = Object.keys(tokens).find(id => id !== cancelled);
  const ready = Promise.withResolvers();
  let contextAttempts = 0;
  const server = await startMcpServer({
    ...room,
    async report(agent, update) {
      const result = room.report(agent, update);
      if (update.status === 'running') await ready.promise;
      return result;
    },
    agentContext(agent) {
      if (agent === survivor && ++contextAttempts === 1) {
        throw new Error('Temporary context failure. Retry agent_context once.');
      }
      return room.agentContext(agent);
    },
  }, { tokens });
  try {
    await withWorkers(server.url, tokens, null, async workers => {
      const active = new Map();
      const bothRunning = Promise.withResolvers();
      const unsubscribe = room.subscribe(({ invocations }) => {
        for (const worker of workers) {
          const task = invocations.find(i => i.agentId === worker.agentId);
          if (task?.status === 'assigned' && !active.has(worker.agentId)) {
            active.set(worker.agentId, launch(worker));
            console.log(worker.name, 'started on assignment');
          }
          if (task?.status === 'revoked') active.get(worker.agentId)?.stop();
        }
        if (invocations.length === 2 && invocations.every(i => i.status === 'running')) bothRunning.resolve();
      });
      const deadline = Promise.withResolvers();
      const timer = setTimeout(() => deadline.reject(new Error('Lifecycle timed out')), 90000);
      try {
        assert.equal(active.size, 0);
        room.assign({ id: 'alpha-task', sponsorId: 'participant-owner', agentId: 'agent-alpha', objectIds: ['object-brief'], objective: 'Review brief' });
        assert.deepEqual([...active.keys()], ['agent-alpha']);
        room.assign({ id: 'beta-task', sponsorId: 'participant-reviewer', agentId: 'agent-beta', objectIds: ['object-board'], objective: 'Review board' });
        assert.equal(active.size, 2);
        const exits = [...active.values()].map(worker => worker.done.then(() => { throw new Error('Worker exited before acceptance'); }));
        await Promise.race([bothRunning.promise, deadline.promise, ...exits]);
        room.revokeAgent(cancelled);
        ready.resolve();
        const stopped = await Promise.race([active.get(cancelled).done, deadline.promise]);
        assert.deepEqual(stopped, [null, 'SIGKILL']);
        const denied = await fetch(server.url, {
          method: 'POST', headers: { authorization: 'Bearer ' + tokens[cancelled] },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
        });
        assert.equal(denied.status, 403);
        console.log(cancelled, 'stopped and token rejected');
        const finished = await Promise.race([active.get(survivor).done, deadline.promise]);
        assert.deepEqual(finished, [0, null]);
        const { invocations, artifacts } = room.snapshot();
        assert.equal(invocations.find(i => i.agentId === cancelled).status, 'revoked');
        const task = invocations.find(i => i.agentId === survivor);
        assert.equal(task.status, 'completed');
        assert.ok(contextAttempts >= 2, 'Expected retry after injected MCP error');
        assert.equal(artifacts.length, 1);
        assert.equal(artifacts[0].agentId, survivor);
        assert.equal(artifacts[0].invocationId, task.id);
        assert.equal(artifacts[0].kind, 'review');
        assert.ok(artifacts[0].summary.trim());
        console.log(survivor, 'retried context and completed the only review');
      } finally {
        clearTimeout(timer);
        unsubscribe();
        ready.resolve();
        for (const worker of active.values()) worker.stop();
        await Promise.allSettled([...active.values()].map(worker => worker.done));
      }
    });
  } finally {
    await server.close();
  }
}

for (const agent of ['agent-alpha', 'agent-beta']) await round(agent);
