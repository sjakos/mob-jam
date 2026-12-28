import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { startHost } from '../src/host.js';
import { startMcpServer } from '../src/mcp-server.js';
import { withWorkers } from './live.js';

const run = promisify(execFile);
const roles = { hermes: 'agent-alpha', codex: 'agent-beta' };

export async function startRehearsal(role) {
  if (!Object.hasOwn(roles, role)) throw new Error('Use npm run rehearse -- hermes or codex');
  const agent = roles[role];
  const host = await startHost();
  const tokens = { [agent]: randomUUID() };
  const revision = Promise.withResolvers();
  const exit = Promise.withResolvers();
  let started = false, closing = false, child;
  // Hold the running acknowledgement until the humans publish the revision.
  const gateway = await startMcpServer({
    ...host.room,
    async report(id, update) {
      const result = host.room.report(id, update);
      if (update.status === 'running') {
        console.log(role, 'running. Change the brief to R2 once both are running.');
        const timer = setTimeout(() => revision.reject(new Error('Revision timeout')), 45000);
        try { await revision.promise; } finally { clearTimeout(timer); }
      }
      return result;
    },
  }, { tokens });
  const instruction = `Use only mob MCP tools. Call list_assignments. For the single assignment call report_assignment with its id as invocationId and status running. Wait for that call to return. Then call agent_context to read the revised description. Follow the assigned objective. Call create_view with definition {id:"review-${role}",kind:"work-list",title:"${role} review",objectIds:["object-brief"]}. Call report_assignment with the same invocationId, status completed and artifact {kind:"review",summary:"your concrete recommendation and test in under 70 words, mentioning R2"}. Stop. No shell or files.`;
  async function work(task) {
    await withWorkers(gateway.url, tokens, null, async ([worker]) => {
      if (closing) throw new Error('Session closed');
      const job = run(worker.command, worker.args, { ...worker.options, timeout: 120000, killSignal: 'SIGKILL' });
      child = job.child;
      child.stdin.end();
      await job;
    }, { role, instruction });
    const { invocations, views, artifacts } = host.room.snapshot();
    return invocations.some(i => i.id === task.id && i.status === 'completed')
      && views.some(v => v.createdBy === agent && v.kind === 'work-list' && v.objectIds?.includes('object-brief'))
      && artifacts.some(a => a.agentId === agent && a.invocationId === task.id && a.summary?.trim());
  }
  const unsubscribe = host.room.subscribe(({ invocations, objects }) => {
    const brief = objects.find(o => o.id === 'object-brief');
    if (brief.description?.startsWith('R2 ')) revision.resolve();
    const task = invocations.find(i => i.agentId === agent && i.status === 'assigned');
    if (started || !task || !brief.description?.startsWith('R1 ') ||
        !Object.values(roles).every(id => invocations.some(i => i.agentId === id &&
          i.objectIds.length === 1 && i.objectIds[0] === brief.id))) return;
    started = true;
    console.log('Starting', role);
    work(task).then(exit.resolve, () => exit.resolve(false));
  });
  exit.promise.then(ok => console.log(role, ok ? 'exited with review and view' : 'failed or missing review/view'));
  return {
    url: host.url, bridgeToken: host.bridgeToken, done: exit.promise,
    async close() {
      closing = true;
      unsubscribe();
      revision.resolve();
      if (started) { child?.kill('SIGKILL'); await exit.promise; }
      await gateway.close();
      await host.close();
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const session = await startRehearsal(process.argv[2]);
  console.log('Local browser', session.url, '\nPrivate bridge token', session.bridgeToken);
  const stop = async () => { await session.close(); process.exit(0); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
