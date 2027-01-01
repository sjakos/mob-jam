import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { startMcpServer } from './mcp-server.js';
import { runWorkers } from '../scripts/facilitator-workers.js';
import { createRoom, seedRoom } from './room.js';
import { contextText, objectives } from './note-context.js';
import { researchPublic } from '../scripts/public-research.js';
import { captureAi, flushAnalytics, logAgentReview } from './ai-observability.js';

// The model both Codex paths pass to the CLI. Hermes uses the participant's own
// configured model, which is not known here.
const CODEX = { $ai_model: 'gpt-6-luna', $ai_provider: 'openai' };

const privateTurn = z.object({
  question: z.string().trim().min(1).max(12000),
  agent: z.enum(['agent-alpha','agent-beta']),
}).strict();
const prototype = z.object({
  title: z.string().trim().min(1).max(150),
  description: z.string().trim().min(1).max(600),
  action: z.string().trim().min(1).max(100),
  success: z.string().trim().min(1).max(400),
}).strict();

const ask = z.object({
  id: z.uuid(), noteId: z.uuid(),
  agents: z.array(z.enum(['agent-alpha','agent-beta'])).min(1).max(2).refine(a => new Set(a).size === a.length),
  mode: z.enum(['document','options','critique','research','prototype']),
  noteIds: z.array(z.uuid()).max(8),
  text: z.string().min(1).max(12000),
  image: z.string().max(90000).regex(/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/).optional(),
}).strict();

const approval = z.object({
  id: z.uuid(), kind: z.enum(['observation', 'requirement', 'decision']),
  text: z.string().trim().min(1).max(3000), focusId: z.enum(['object-brief','object-board']),
  agents: z.array(z.enum(['agent-alpha','agent-beta'])).max(2).refine(a => new Set(a).size === a.length),
}).strict();

// Use a short-lived gateway per approval. Other pending jobs and later peer edits
// must never enter a worker's context without another approval.
export function facilitator(room, execute = runWorkers, research = researchPublic, requestedBy) {
  const controller = new AbortController();
  const jobs = new Set();
  const sessionId = randomUUID();
  // One metadata-only generation per agent CLI run.
  function recordRuns(target, tasks, { traceId, started }) {
    const snapshot = target.snapshot();
    for (const task of tasks) {
      const done = snapshot.invocations.find(i => i.id === task.id)?.status === 'completed';
      captureAi('$ai_generation', {
        $ai_session_id: sessionId,
        $ai_trace_id: traceId,
        $ai_span_name: task.agentId === 'agent-beta' ? 'codex_run' : 'hermes_run',
        ...(task.agentId === 'agent-beta' ? CODEX : {}),
        $ai_latency: (Date.now() - started) / 1000,
        $ai_is_error: !done,
      });
    }
    // Private investigations are not logged.
    if (!isPrivate) logAgentReview({
      agentCount: tasks.length,
      failedCount: tasks.filter(task => snapshot.invocations.find(i => i.id === task.id)?.status !== 'completed').length,
      durationMs: Date.now() - started,
    });
  }
  async function dispatch(target, tasks, object, image, query, signal = controller.signal) {
    const traceId = randomUUID();
    let run;
    // Room tool calls made by a worker become spans in the same trace, without payloads.
    function traced(name, call) {
      const started = Date.now();
      let failed = true;
      try {
        const result = call();
        failed = false;
        return result;
      } finally {
        captureAi('$ai_span', {
          $ai_session_id: sessionId, $ai_trace_id: traceId, $ai_parent_id: traceId,
          $ai_span_id: randomUUID(), $ai_span_name: name,
          $ai_latency: (Date.now() - started) / 1000, $ai_is_error: failed,
        });
      }
    }
    const tokens = Object.fromEntries(tasks.map(task => [task.agentId, randomUUID()]));
    const ids = new Set(tasks.map(task => task.id));
    const scoped = {
      approvedImage() { signal.throwIfAborted(); return image?.split(',')[1]; },
      snapshot() {
        signal.throwIfAborted();
        const s = target.snapshot();
        return { ...s, invocations: s.invocations.filter(i => ids.has(i.id)), artifacts: s.artifacts.filter(a => ids.has(a.invocationId)) };
      },
      listAssignments(agent) { return tasks.filter(t => t.agentId === agent).map(task => ({
        ...task, status: scoped.snapshot().invocations.find(i => i.id === task.id)?.status,
      })); },
      agentContext(agent) { return traced('agent_context', () => { signal.throwIfAborted(); return { agentId: agent, objects: [object], invocations: scoped.listAssignments(agent) }; }); },
      createAgentView() { throw new Error('Review only'); },
      report(agent, update) { return traced('report_assignment', () => {
        signal.throwIfAborted();
        if (!tasks.some(t => t.agentId === agent && t.id === update.invocationId)) throw new Error('Outside review');
        if (update.status === 'completed') {
          const { kind, summary } = update.artifact ?? {};
          if (kind !== 'review' || typeof summary !== 'string' || !summary.trim()) throw new Error('A review summary is required');
          if (object.type === 'prototype') prototype.parse(update.artifact.prototype);
        }
        return target.report(agent, update);
      }); },
    };
    let gateway;
    try {
      signal.throwIfAborted();
      if (query) {
        const task = tasks[0];
        target.report(task.agentId, { invocationId: task.id, status: 'running' });
        run = { traceId, started: Date.now() };
        const findings = await research(query, signal);
        target.report(task.agentId, { invocationId: task.id, status: 'completed', artifact: { kind: 'research', ...findings } });
        return;
      }
      gateway = await startMcpServer(scoped, { tokens });
      run = { traceId, started: Date.now() };
      await execute({ room: scoped, tokens, mcpUrl: gateway.url }, Object.keys(tokens), signal);
    } finally {
      // Queued before the gateway closes, so its flush includes these events.
      if (run) recordRuns(target, tasks, run);
      await gateway?.close();
      for (const task of tasks) {
        const current = target.snapshot().invocations.find(i => i.id === task.id);
        if (['assigned','running'].includes(current?.status)) {
          target.report(task.agentId, { invocationId: task.id, status: 'failed' });
        }
      }
    }
  }
  function publish(data, image, query) {
    const tasks = room.publishProposal({ ...data, requestedBy });
    if (tasks.length) {
      const object = room.snapshot().objects.find(o => o.id === 'proposal-' + data.id);
      const job = dispatch(room, tasks, object, image, query).catch(() => console.error('Worker request failed.'));
      jobs.add(job);
      job.finally(() => jobs.delete(job));
    }
    return { id: data.id, tasks: tasks.map(t => t.id) };
  }
  return {
    async privateAnswer(input, { signal, objective = 'Answer the final question in the private discussion. Be concise.' } = {}) {
      const { question, agent } = privateTurn.parse(input);
      // This temporary document has no connection to the shared room, peer or IndexedDB.
      const isolated = seedRoom(createRoom());
      const id = randomUUID();
      const tasks = isolated.publishProposal({ id, kind: 'question', focusId: 'object-brief', text: question,
        agents: [agent], objective });
      const object = isolated.snapshot().objects.find(o => o.id === 'proposal-' + id);
      const job = dispatch(isolated,tasks,object,undefined,undefined,signal ? AbortSignal.any([controller.signal,signal]) : controller.signal);
      jobs.add(job);
      try {
        await job;
        const response = isolated.snapshot();
        const summary = response.artifacts[0]?.summary;
        if (response.invocations[0]?.status !== 'completed' || typeof summary !== 'string' || !summary.trim())
          throw new Error('Missing private result');
        return { summary };
      } finally {
        jobs.delete(job);
        isolated.doc.destroy();
      }
    },
    approve(input) { return publish(approval.parse(input)); },
    ask(input) {
      const data = ask.parse(input);
      const notes = room.doc.getMap('notebookNotes');
      const source = notes.get(data.noteId);
      if (!source) throw new Error('Note not synced');
      const query = data.mode === 'research';
      if (query) {
        if (data.agents.length !== 1 || data.agents[0] !== 'agent-beta' || data.image ||
            data.noteIds.length || !data.text.trim() || data.text.length > 500) throw new Error('Public query only');
      } else {
        const selected = data.noteIds.map(id => notes.get(id));
        if (data.noteIds[0] !== data.noteId || selected.some(n => !n) || contextText(selected) !== data.text)
          throw new Error('Notes changed');
        if (data.image && (!source.pin || source.image !== data.image)) throw new Error('Image changed');
      }
      return publish({ ...data, kind: data.mode, focusId: 'object-board', objective: objectives[data.mode] },
        data.image, query ? data.text : undefined);
    },
    async close() {
      controller.abort();
      await Promise.allSettled(jobs);
      await flushAnalytics();
    },
  };
}
