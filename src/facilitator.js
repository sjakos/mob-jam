import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { startMcpServer } from './mcp-server.js';
import { runWorkers } from '../scripts/facilitator-workers.js';

const approval = z.object({
  id: z.uuid(), kind: z.enum(['observation', 'requirement', 'decision']),
  text: z.string().trim().min(1).max(3000), focusId: z.enum(['object-brief','object-board']),
  agents: z.array(z.enum(['agent-alpha','agent-beta'])).max(2).refine(a => new Set(a).size === a.length),
}).strict();

// Use a short-lived gateway per approval. Other pending jobs and later peer edits
// must never enter a worker's context without another approval.
export function facilitator(room, execute = runWorkers) {
  const controller = new AbortController();
  const jobs = new Set();
  async function dispatch(tasks, object) {
    const tokens = Object.fromEntries(tasks.map(task => [task.agentId, randomUUID()]));
    const ids = new Set(tasks.map(task => task.id));
    const scoped = {
      snapshot() {
        const s = room.snapshot();
        return { ...s, invocations: s.invocations.filter(i => ids.has(i.id)), artifacts: s.artifacts.filter(a => ids.has(a.invocationId)) };
      },
      listAssignments(agent) { return tasks.filter(t => t.agentId === agent).map(task => ({
        ...task, status: scoped.snapshot().invocations.find(i => i.id === task.id)?.status,
      })); },
      agentContext(agent) { return { agentId: agent, objects: [object], invocations: scoped.listAssignments(agent) }; },
      createAgentView() { throw new Error('Review only'); },
      report(agent, update) {
        if (!tasks.some(t => t.agentId === agent && t.id === update.invocationId)) throw new Error('Outside review');
        return room.report(agent, update);
      },
    };
    let gateway;
    try {
      gateway = await startMcpServer(scoped, { tokens });
      await execute({ room: scoped, tokens, mcpUrl: gateway.url }, Object.keys(tokens), controller.signal);
    } finally {
      await gateway?.close();
      for (const task of tasks) {
        const current = scoped.snapshot().invocations.find(i => i.id === task.id);
        if (['assigned','running'].includes(current?.status)) {
          room.report(task.agentId, { invocationId: task.id, status: 'failed' });
        }
      }
    }
  }
  return {
    approve(input) {
      const data = approval.parse(input);
      const tasks = room.publishProposal(data);
      if (tasks.length) {
        const object = room.snapshot().objects.find(o => o.id === 'proposal-' + data.id);
        const job = dispatch(tasks, object).catch(() => console.error('Facilitator review failed.'));
        jobs.add(job);
        job.finally(() => jobs.delete(job));
      }
      return { id: data.id, tasks: tasks.map(t => t.id) };
    },
    async close() {
      controller.abort();
      await Promise.allSettled(jobs);
    },
  };
}
