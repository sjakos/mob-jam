import { createHash, randomUUID } from 'node:crypto';
import { isAbsolute, resolve } from 'node:path';

const INPUT_FIELDS = new Set(['taskId', 'revision', 'title', 'description', 'acceptance', 'dependencyIds']);
const ID = /^[a-z][a-z0-9]*-[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const PREFIX = /^[a-z][a-z0-9]*$/;
const TEXT_LIMITS = { title: 160, description: 8000, acceptance: 8000 };

// Reject obvious credentials, filesystem paths and control characters. The
// operator must still review the exact text before approving publication.
function reviewedText(value, field) {
  if (typeof value !== 'string') throw new TypeError('Invalid ' + field);
  const text = value.trim();
  if (!text || text.length > TEXT_LIMITS[field]
      || (field === 'title' && /[\r\n]/.test(text))
      || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(text)
      || /(?:\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,}|AKIA[A-Z0-9]{16})\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:password|api[_-]?key|token|secret)\s*[:=]\s*\S+)/i.test(text)
      || /(?:\bfile:\/\/|\\\\[^\s\\]+\\)/i.test(text)
      || /(?:^|[\s("'=])(?:\/(?:[^\s/]+\/)*[^\s/]+|[A-Za-z]:[\\/]|~\/|\.\.?\/)/m.test(text))
    throw new TypeError('Remove credentials, paths or invalid characters from ' + field);
  return text;
}

function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** A local, expiring review gate. The configured project is supplied by the
 * operator at startup. No process is run and no tracker writes occur here.
 * lookupDependency is an optional trusted, read-only project-scoped lookup.
 */
export function createBeadsPreview({ project, room, lookupDependency, now = Date.now, ttlMs = 300_000 } = {}) {
  if (!project || typeof project.root !== 'string' || !isAbsolute(project.root)
      || typeof project.prefix !== 'string' || !PREFIX.test(project.prefix)
      || typeof project.name !== 'string' || !project.name.trim()
      || !['public', 'private', 'unknown'].includes(project.visibility ?? 'unknown')
      || !room?.work?.list || !room?.doc || !Number.isSafeInteger(ttlMs) || ttlMs <= 0)
    throw new TypeError('A configured local project and room are required');
  const destination = Object.freeze({ root: resolve(project.root), prefix: project.prefix,
    name: project.name.trim(), visibility: project.visibility ?? 'unknown' });
  const pending = new Map();
  const consumed = new WeakMap();

  function taskStamp(taskId, revision) {
    const task = room.work.list().find(item => item.id === taskId);
    const note = task && room.doc.getMap('notebookNotes').get(task.noteId);
    if (!task || task.revision !== revision || task.conflicts.length || !note || note.label !== 'Action'
        || task.status === 'dismissed')
      throw new Error('Task missing, changed or conflicted. Wait for gateway sync and reopen the task.');
    return digest([task, note]);
  }

  async function validateDependencies(ids) {
    for (const id of ids) {
      if (typeof id !== 'string' || !ID.test(id) || !id.startsWith(destination.prefix + '-')
          || typeof lookupDependency !== 'function')
        throw new Error('Invalid or unavailable dependency');
      const found = await lookupDependency(id, destination);
      if (!found || found.id !== id) throw new Error('Unknown dependency');
    }
  }

  function prune() {
    for (const [id, entry] of pending) if (entry.expiresAt <= now()) pending.delete(id);
  }

  async function preview(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)
        || Object.keys(input).some(key => !INPUT_FIELDS.has(key))
        || typeof input.taskId !== 'string' || typeof input.revision !== 'string')
      throw new TypeError('Invalid preview request');
    const { taskId, revision } = input;
    const stamp = taskStamp(taskId, revision);
    const title = reviewedText(input.title, 'title');
    const description = reviewedText(input.description, 'description');
    const acceptance = reviewedText(input.acceptance, 'acceptance');
    const ids = input.dependencyIds ?? [];
    if (!Array.isArray(ids) || ids.length > 20 || new Set(ids).size !== ids.length)
      throw new TypeError('Invalid dependencies');
    const dependencyIds = [...ids];
    await validateDependencies(dependencyIds);
    if (taskStamp(taskId, revision) !== stamp) throw new Error('Task changed during review');
    prune();
    if (pending.size >= 256) throw new Error('Too many pending previews');
    const previewId = randomUUID(), expiresAt = now() + ttlMs;
    const fields = { taskId, revision, title, description, acceptance, dependencyIds };
    pending.set(previewId, { fields, stamp, expiresAt });
    return structuredClone({ previewId, expiresAt, ...fields, project: destination.name,
      visibility: destination.visibility });
  }

  async function consume(previewId) {
    prune();
    const entry = pending.get(previewId);
    if (!entry) throw new Error('Preview expired or already used');
    pending.delete(previewId);
    const { fields, stamp } = entry;
    if (taskStamp(fields.taskId, fields.revision) !== stamp) throw new Error('Task changed during review');
    await validateDependencies(fields.dependencyIds);
    if (taskStamp(fields.taskId, fields.revision) !== stamp || entry.expiresAt <= now())
      throw new Error('Preview expired or task changed');
    const reviewed = structuredClone({ ...fields, project: destination.name, visibility: destination.visibility,
      root: destination.root, prefix: destination.prefix });
    consumed.set(reviewed, {stamp, expiresAt:entry.expiresAt});
    return reviewed;
  }

  function assertCurrent(reviewed) {
    const entry = consumed.get(reviewed);
    if (!entry || entry.expiresAt <= now() || taskStamp(reviewed.taskId, reviewed.revision) !== entry.stamp)
      throw new Error('Preview expired or task changed');
  }

  return { preview, consume, assertCurrent, cancel: previewId => pending.delete(previewId) };
}
