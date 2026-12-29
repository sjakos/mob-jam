import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import { delimiter, isAbsolute, join, resolve } from 'node:path';

const exec = promisify(execFile);
const PREFIX = /^[a-z][a-z0-9]*$/;
const ISSUE_ID = /^[a-z][a-z0-9]*-[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const hash = value => createHash('sha256').update(value).digest('hex');

export function promotionIdentity(prefix, {taskId, title, description, acceptance, dependencyIds}) {
  const issueId = prefix + '-mob' + hash(taskId).slice(0, 20);
  const digest = hash(JSON.stringify([taskId, title, description, acceptance, [...dependencyIds].sort()]));
  return { issueId, metadata: { mob: { version:1, taskId, digest } } };
}

async function findExecutable(path) {
  for (const dir of path.split(delimiter).filter(isAbsolute)) {
    const candidate = join(dir, 'bd');
    try {
      await access(candidate, constants.X_OK);
      return await realpath(candidate);
    } catch { /* continue searching absolute PATH entries */ }
  }
  throw new Error('Beads CLI unavailable');
}

/** Connect only to an operator-configured, embedded local Beads project.
 * The CLI gets a fresh environment and no shell. Remote sync is never invoked.
 */
export function createBeadsConnector(project) {
  if (!project || typeof project.root !== 'string' || !isAbsolute(project.root)
      || typeof project.prefix !== 'string' || !PREFIX.test(project.prefix)
      || typeof project.name !== 'string' || !project.name.trim()
      || !['public', 'private', 'unknown'].includes(project.visibility ?? 'unknown'))
    throw new TypeError('Invalid local Beads project');
  const destination = Object.freeze({ root: resolve(project.root), prefix: project.prefix,
    name: project.name.trim(), visibility: project.visibility ?? 'unknown' });
  const path = (process.env.PATH || '/usr/local/bin:/usr/bin:/bin').split(delimiter)
    .filter(isAbsolute).join(delimiter);
  // Do not inherit BEADS_*, BD_*, Dolt, database, Git or credential routing.
  const env = { PATH: path, HOME: join(destination.root, '.beads', 'embeddeddolt'), GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath',
    GIT_CONFIG_VALUE_0: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_DEFAULT_HASH: 'sha256',
    LANG: 'C.UTF-8' };
  let executable;
  async function run(args, readonly = true) {
    executable ??= await findExecutable(path);
    return exec(executable, ['--db', '.beads/embeddeddolt', '--sandbox',
      ...(readonly ? ['--readonly'] : []), ...args],
    { cwd: destination.root, env, encoding: 'utf8', timeout: 30_000, maxBuffer: 2_000_000 });
  }

  async function check() {
    try {
      const root = await realpath(destination.root);
      const beads = join(root, '.beads');
      const db = join(beads, 'embeddeddolt');
      if (await realpath(beads) !== beads || await realpath(db) !== db)
        throw new Error('Unexpected database path');
      const { stdout } = await run(['info', '--json']);
      const info = JSON.parse(stdout);
      if (info.mode !== 'direct' || info.database_path !== db
          || info.config?.issue_prefix !== destination.prefix)
        throw new Error('Unexpected database');
      return { available: true, project: destination.name, visibility: destination.visibility };
    } catch { throw new Error('Configured local Beads project unavailable or invalid'); }
  }

  function validId(id) {
    return typeof id === 'string' && id.length <= 100 && ISSUE_ID.test(id)
      && id.startsWith(destination.prefix + '-');
  }

  async function readIssue(id) {
    if (!validId(id)) throw new Error('Invalid Beads issue ID');
    let stdout;
    try { ({ stdout } = await run(['show', id, '--json'])); }
    catch (error) {
      // Only the CLI's explicit not-found response counts as absence.
      let result;
      try { result = JSON.parse(error.stdout); } catch { /* propagate safely */ }
      if (result?.error === 'no issues found matching the provided IDs') return null;
      throw new Error('Unable to read local Beads issue');
    }
    let result;
    try { result = JSON.parse(stdout); } catch { throw new Error('Invalid Beads response'); }
    if (result?.error === 'no issues found matching the provided IDs') return null;
    if (!Array.isArray(result) || result.length !== 1 || result[0]?.id !== id)
      throw new Error('Unexpected Beads issue response');
    return result[0];
  }

  async function lookupDependency(id) {
    if (!validId(id)) return null;
    await check();
    const issue = await readIssue(id);
    return issue ? { id: issue.id } : null;
  }

  function plan(p) {
    if (!p || p.root !== destination.root || p.prefix !== destination.prefix
        || p.project !== destination.name || p.visibility !== destination.visibility
        || typeof p.taskId !== 'string' || !p.taskId || p.taskId.length > 200
        || !['title', 'description', 'acceptance'].every(k => typeof p[k] === 'string' && p[k].length > 0)
        || !Array.isArray(p.dependencyIds) || p.dependencyIds.length > 20
        || p.dependencyIds.some(id => !validId(id)) || new Set(p.dependencyIds).size !== p.dependencyIds.length)
      throw new Error('Invalid approved Beads payload');
    const identity = promotionIdentity(destination.prefix, p);
    if (p.dependencyIds.includes(identity.issueId)) throw new Error('Self dependency');
    return identity;
  }

  function matches(issue, p, digest) {
    const deps = (issue.dependencies || []).filter(d => d.dependency_type === 'blocks').map(d => d.id).sort();
    return issue.metadata?.mob?.version === 1 && issue.metadata.mob.taskId === p.taskId
      && issue.metadata.mob.digest === digest && issue.title === p.title
      && issue.description === p.description && issue.acceptance_criteria === p.acceptance
      && JSON.stringify(deps) === JSON.stringify([...p.dependencyIds].sort())
      && (issue.dependency_count ?? deps.length) === deps.length;
  }

  async function perform(p, verifyCurrent) {
    const { issueId, metadata } = plan(p);
    const { digest } = metadata.mob;
    await check();
    const existing = await readIssue(issueId);
    if (existing) {
      if (!matches(existing, p, digest)) throw new Error('Beads promotion conflict');
      await verifyCurrent(p);
      return { issueId, existing: true };
    }
    for (const id of p.dependencyIds) if (!await readIssue(id)) throw new Error('Unknown Beads dependency');
    await verifyCurrent(p);
    const args = ['create', '--id=' + issueId, '--title=' + p.title,
      '--description=' + p.description, '--acceptance=' + p.acceptance,
      '--metadata=' + JSON.stringify(metadata), '--json'];
    if (p.dependencyIds.length) args.push('--deps=' + p.dependencyIds.join(','));
    let failed = false;
    try { await run(args, false); } catch { failed = true; }
    // A timeout or duplicate-ID race can occur after the commit. Reconcile
    // against the deterministic ID and full approved content before reporting.
    const result = await readIssue(issueId);
    if (!result) throw new Error(failed ? 'Beads creation unconfirmed; retry with a fresh preview' : 'Beads creation unconfirmed');
    if (!matches(result, p, digest)) throw new Error('Beads promotion conflict');
    return { issueId, existing: failed };
  }

  let queue = Promise.resolve();
  function promote(consumedPreview, verifyCurrent = () => {}) {
    const result = queue.then(() => perform(consumedPreview, verifyCurrent));
    queue = result.catch(() => {});
    return result;
  }
  return { check, lookupDependency, promote };
}
