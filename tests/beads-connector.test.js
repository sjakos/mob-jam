import test from 'node:test';
import assert from 'node:assert/strict';
import { access, chmod, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createBeadsConnector } from '../src/beads-connector.js';

const exec = promisify(execFile);

async function wrappedConnector(root, project, mode) {
  let binary;
  for (const dir of (process.env.PATH || '').split(delimiter).filter(isAbsolute)) {
    try { await access(join(dir, 'bd'), constants.X_OK); binary = join(dir, 'bd'); break; } catch {}
  }
  assert.ok(binary);
  const dir = await mkdtemp(join(root, 'wrapper-'));
  const wrapper = join(dir, 'bd');
  await writeFile(wrapper, `#!${process.execPath}\nimport { spawnSync } from 'node:child_process';\nconst args = process.argv.slice(2);\nif (args.includes('create') && ${JSON.stringify(mode)} === 'before') process.exit(1);\nconst result = spawnSync(${JSON.stringify(binary)}, args, { stdio: 'inherit' });\nprocess.exit(args.includes('create') ? 1 : (result.status ?? 1));\n`);
  await chmod(wrapper, 0o755);
  const previous = process.env.PATH;
  try { process.env.PATH = dir + delimiter + previous; return createBeadsConnector(project); }
  finally { process.env.PATH = previous; }
}

test('requires an explicit local destination', () => {
  assert.throws(() => createBeadsConnector({ root: '.', prefix: 'demo', name: 'Demo' }));
  assert.throws(() => createBeadsConnector({ root: '/tmp/demo', prefix: '--other', name: 'Demo' }));
});

test('local embedded promotion is repeatable and rejects conflicting content', async t => {
  const root = await mkdtemp(join(tmpdir(), 'mob-beads-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const env = { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_DEFAULT_HASH: 'sha256' };
  try { await exec('bd', ['init', '--prefix', 'demo', '--skip-agents', '--skip-hooks', '--sandbox', '--quiet'], { cwd: root, env }); }
  catch (error) {
    if (error.code === 'ENOENT') { t.skip('bd CLI unavailable'); return; }
    throw error;
  }
  const project = { root, prefix: 'demo', name: 'Demo', visibility: 'unknown' };
  const connector = createBeadsConnector(project);
  assert.equal((await connector.check()).available, true);
  const payload = { root, prefix: 'demo', project: 'Demo', visibility: 'unknown', taskId: 'work-one',
    revision: 'r1', title: 'One', description: 'Description', acceptance: 'Criteria', dependencyIds: [] };
  const first = await connector.promote(payload);
  assert.equal(first.existing, false);
  assert.deepEqual(await connector.lookupDependency(first.issueId), { id: first.issueId });
  assert.equal(await connector.lookupDependency('other-123'), null);
  const restarted = createBeadsConnector(project);
  assert.deepEqual(await restarted.promote(payload), { issueId: first.issueId, existing: true });
  await assert.rejects(restarted.promote({ ...payload, title: 'Changed' }), /conflict/);
  const second = { ...payload, taskId: 'work-two', dependencyIds: [first.issueId] };
  const concurrent = await Promise.all([connector.promote(second), restarted.promote(second)]);
  assert.equal(concurrent[0].issueId, concurrent[1].issueId);
  assert.equal((await restarted.promote(second)).existing, true);
  await assert.rejects(connector.promote({ ...payload, taskId: 'work-three', dependencyIds: ['demo-missing'] }), /Unknown/);
  const stale = { ...payload, taskId: 'work-stale' };
  await assert.rejects(connector.promote(stale, () => { throw new Error('Task changed'); }), /Task changed/);
  assert.equal((await connector.promote(stale)).existing, false);
  const before = await wrappedConnector(root, project, 'before');
  const early = { ...payload, taskId: 'work-early' };
  await assert.rejects(before.promote(early), /unconfirmed/);
  assert.equal((await connector.promote(early)).existing, false);
  const after = await wrappedConnector(root, project, 'after');
  const ambiguous = { ...payload, taskId: 'work-ambiguous' };
  const recovered = await after.promote(ambiguous);
  assert.equal(recovered.existing, true);
  assert.deepEqual(await connector.promote(ambiguous), recovered);
});

test('rejects a database redirected through a symlink', async t => {
  const root = await mkdtemp(join(tmpdir(), 'mob-beads-link-'));
  const other = await mkdtemp(join(tmpdir(), 'mob-beads-other-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); await rm(other, { recursive: true, force: true }); });
  await symlink(other, join(root, '.beads'));
  const connector = createBeadsConnector({ root, prefix: 'demo', name: 'Demo' });
  await assert.rejects(connector.check(), /unavailable or invalid/);
});
