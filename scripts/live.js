import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { createFixtureRepo } from '../src/fixture-repo.js';

const run = promisify(execFile);
const prompt = 'Use only mob MCP tools. Call list_assignments. For your single assignment call report_assignment with its id as invocationId and status running. Read agent_context and suggest one concrete improvement for the assigned object. Call report_assignment with that invocationId, status completed and artifact {kind:"review",summary:your suggestion}. Then stop. Do not run shell commands or read files.';

export async function withWorkers(url, tokens, adapter, execute, { role, instruction = prompt, enabledTools } = {}) {
  const repo = await createFixtureRepo();
  let profile;
  try {
    const env = { PATH: process.env.PATH, HOME: homedir(), LANG: 'C.UTF-8' };
    if (!adapter && role !== 'codex') {
      profile = await mkdtemp(join(homedir(), '.hermes/profiles/mob-'));
      const config = async key => (await run('hermes', ['config', 'get', key], {env})).stdout.trim();
      const model = { provider: await config('model.provider'), default: await config('model.default') };
      await writeFile(join(profile, 'config.yaml'), JSON.stringify({ model, mcp_servers: {
        mob: { url, trust: 'full', headers: { Authorization: 'Bearer ${MOB_TOKEN}' } },
      }}), {mode: 0o600});
    }
    const tools = enabledTools ?? ['list_assignments', 'agent_context', 'report_assignment', ...(role ? ['create_view'] : [])];
    const jobs = [
      ['hermes', ['chat', '-Q', '--oneshot', '--max-turns', '8', '-t', 'mob', '-q', instruction],
        { HERMES_HOME: profile, MOB_TOKEN: tokens['agent-alpha'] }],
      ['codex', ['exec', '--ignore-user-config', '--ephemeral', '--sandbox', 'read-only', '-m', 'gpt-6-luna',
        '-c', 'mcp_servers.mob.enabled_tools=' + JSON.stringify(tools),
        '-c', 'mcp_servers.mob.default_tools_approval_mode="approve"',
        '-c', 'mcp_servers.mob.url="' + url + '"', '-c', 'mcp_servers.mob.bearer_token_env_var="MOB_TOKEN"', instruction],
        { MOB_TOKEN: tokens['agent-beta'] }],
    ].filter(([name]) => !role || name === role);
    if (adapter) jobs[0] = ['hermes', adapter.args, adapter.env];
    for (const [name] of jobs) {
      await run('git', ['worktree', 'add', '--detach', name, 'HEAD'], {cwd: repo.path});
    }
    const workers = jobs.map(([name, args, extra]) => ({
      name, args, agentId: name === 'hermes' ? 'agent-alpha' : 'agent-beta',
      command: adapter && name === 'hermes' ? adapter.command : name,
      options: { env: { ...env, ...extra }, cwd: join(repo.path, name) },
    }));
    return await execute(workers);
  } finally {
    if (profile) await rm(profile, {recursive:true, force:true});
    await repo.cleanup();
  }
}

export async function live(room, url, tokens, adapter) {
  return withWorkers(url, tokens, adapter, async workers => {
    const results = await Promise.allSettled(workers.map(({ command, args, options }) => {
      const job = run(command, args, { ...options, timeout: 75000, killSignal: 'SIGKILL' });
      job.child.stdin.end();
      return job;
    }));
    const { invocations, artifacts } = room.snapshot();
    for (const [i, result] of results.entries()) {
      const output = result.status === 'fulfilled' ? result.value : result.reason;
      const diagnostic = (output.stderr + '\n' + output.stdout).match(/unauthorized|rate limit|no access token|interactive approval is unavailable|no credentials|authentication failed|connection refused|invalid api key|timed out|insufficient credits|unknown toolset|unexpected argument|not logged in|forbidden|not supported|401|403|429|503/ig);
      const worker = workers[i];
      const task = invocations.find(item => item.agentId === worker.agentId);
      console.log(worker.name, task.status, output.signal || diagnostic?.[0] || result.status);
    }
    assert.ok(results.every(r => r.status === 'fulfilled'));
    for (const task of invocations) {
      assert.equal(task.status, 'completed');
      const kind = adapter && task.agentId === 'agent-alpha' ? 'hermes-mcp-smoke' : 'review';
      assert.ok(artifacts.some(a => a.agentId === task.agentId && a.invocationId === task.id
        && a.kind === kind && typeof a.summary === 'string' && a.summary.trim()));
    }
  });
}
