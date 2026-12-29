import test from 'node:test';
import assert from 'node:assert/strict';
import { runWorkers } from '../scripts/facilitator-workers.js';

test('rejects invalid selections before starting workers', async () => {
  for (const ids of [[], ['unknown'], ['agent-alpha', 'agent-alpha'], null]) {
    await assert.rejects(runWorkers({}, ids), /Select one or both/);
  }
});

test('does not start an aborted run', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(runWorkers({}, ['agent-beta'], controller.signal), { name: 'AbortError' });
});

test('requires one assigned invocation and a credential for each selected agent', async () => {
  const host = { room: { snapshot: () => ({ invocations: [] }) }, tokens: {} };
  await assert.rejects(runWorkers(host, ['agent-beta']), /one assigned invocation/);
  host.room.snapshot = () => ({ invocations: [{ agentId: 'agent-beta', status: 'assigned' }] });
  await assert.rejects(runWorkers(host, ['agent-beta']), /credentials unavailable/);
});
