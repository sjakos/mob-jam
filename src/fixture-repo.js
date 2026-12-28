import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';

const execFileAsync = promisify(execFile);
const REPORT_LIMIT = 32_000;
const WORK = Object.freeze({
  'agent-alpha': { file: 'work/brief.json', title: 'Design brief', summary: 'Reviewed the initial product requirement.' },
  'agent-beta': { file: 'work/board.json', title: 'Shared board', summary: 'Prepared the collaborative design board.' },
});
const bounded = value => String(value ?? '').slice(0, REPORT_LIMIT);

async function git(cwd, args) {
  return execFileAsync('git', args, { cwd, maxBuffer: 512 * 1024, encoding: 'utf8' });
}

async function writeJson(path, value) {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

/** Create an isolated synthetic git repository with two small assigned work items. */
export async function createFixtureRepo() {
  const path = await mkdtemp(join(tmpdir(), 'mob-fixture-repo-'));
  try {
    await git(path, ['init', '--quiet']);
    await git(path, ['config', 'user.name', 'Fixture Repository']);
    await git(path, ['config', 'user.email', 'fixture@example.invalid']);
    await writeJson(join(path, 'work/brief.json'), { id: 'object-brief', title: 'Design brief', status: 'open', summary: 'Initial requirement.' });
    await writeJson(join(path, 'work/board.json'), { id: 'object-board', title: 'Shared board', status: 'open', summary: 'Initial board.' });
    await writeFile(join(path, 'package.json'), `${JSON.stringify({ name: 'mob-fixture-job', private: true, type: 'module', scripts: { test: 'node --test' } }, null, 2)}\n`, 'utf8');
    await writeFile(join(path, 'fixture.test.js'), `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { readFile } from 'node:fs/promises';\n\nfor (const file of ['work/brief.json', 'work/board.json']) {\n  test(file + ' keeps the fixture contract', async () => {\n    const item = JSON.parse(await readFile(new URL(file, import.meta.url), 'utf8'));\n    assert.equal(typeof item.title, 'string');\n    assert.ok(['open', 'ready'].includes(item.status));\n    assert.equal(typeof item.summary, 'string');\n  });\n}\n`, 'utf8');
    await git(path, ['add', '.']);
    await git(path, ['commit', '--quiet', '-m', 'Create synthetic fixture baseline']);
    return {
      path,
      async cleanup() { await rm(path, { recursive: true, force: true }); },
    };
  } catch (error) {
    await rm(path, { recursive: true, force: true });
    throw error;
  }
}

/** Run one deterministic assigned edit in a temporary detached worktree. */
export async function runFixtureJob(repoPath, agentId, invocationId) {
  const assignment = WORK[agentId];
  if (!assignment) throw new Error(`Unsupported fixture agent: ${agentId}`);
  if (typeof invocationId !== 'string' || invocationId.trim() === '') throw new TypeError('invocationId must be a non-empty string');
  const token = `${agentId}-${invocationId}`.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  const worktreePath = join(tmpdir(), `mob-fixture-worktree-${token}-${randomUUID()}`);
  let added = false;
  let testReport = { command: 'node --test', exitCode: null, stdout: '', stderr: '' };
  let diff = '';
  let jobError;
  let testFailed = false;
  try {
    await git(repoPath, ['worktree', 'add', '--quiet', '--detach', worktreePath, 'HEAD']);
    added = true;
    const filePath = join(worktreePath, assignment.file);
    await writeJson(filePath, {
      id: agentId === 'agent-alpha' ? 'object-brief' : 'object-board',
      title: assignment.title,
      status: 'ready',
      summary: `${assignment.summary} [${invocationId}]`,
    });
    try {
      const result = await execFileAsync(process.execPath, ['--test'], { cwd: worktreePath, maxBuffer: 512 * 1024, encoding: 'utf8' });
      testReport = { command: 'node --test', exitCode: 0, stdout: bounded(result.stdout), stderr: bounded(result.stderr) };
    } catch (error) {
      testReport = { command: 'node --test', exitCode: error.code ?? 1, stdout: bounded(error.stdout), stderr: bounded(error.stderr || error.message) };
      testFailed = true;
    }
    const result = await git(worktreePath, ['diff', '--no-ext-diff', '--', assignment.file]);
    diff = bounded(result.stdout);
  } catch (error) {
    jobError = error;
  } finally {
    if (added) {
      try { await git(repoPath, ['worktree', 'remove', '--force', worktreePath]); }
      catch (error) { jobError ??= error; }
      try { await git(repoPath, ['worktree', 'prune', '--expire', 'now']); }
      catch (error) { jobError ??= error; }
    }
    await rm(worktreePath, { recursive: true, force: true });
  }
  const report = { agentId, invocationId, diff, testReport, success: !testFailed };
  if (jobError) {
    const error = new Error(`Fixture job failed for ${agentId}: ${jobError.message}`, { cause: jobError });
    error.report = report;
    throw error;
  }
  return report;
}
