import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoom } from '../src/room.js';
import { createBeadsPreview } from '../src/beads-preview.js';

function fixture(options = {}) {
  const room = createRoom();
  room.doc.getMap('notebookNotes').set('note-1', {
    id: 'note-1', label: 'Action', text: 'Private caption /home/alice/file', image: 'private audio',
  });
  const task = room.work.start('note-1');
  let time = 1000;
  const service = createBeadsPreview({
    project: { root: '/trusted/project', prefix: 'demo', name: 'Demo' },
    room, now: () => time, ttlMs: 100, ...options,
  });
  const input = { taskId: task.id, revision: task.revision, title: 'Implement feature',
    description: 'Reviewed description', acceptance: 'Feature works' };
  return { room, task, service, input, advance: () => { time += 101; } };
}

test('preview exports only reviewed fields and destination without its path', async () => {
  const { service, input } = fixture();
  const preview = await service.preview(input);
  assert.equal(preview.visibility, 'unknown');
  assert.equal(preview.project, 'Demo');
  assert.deepEqual(preview.dependencyIds, []);
  assert.doesNotMatch(JSON.stringify(preview), /private|alice|trusted/i);
  preview.title = 'tampered';
  const approved = await service.consume(preview.previewId);
  assert.equal(approved.title, input.title);
  assert.equal(approved.root, '/trusted/project');
  await assert.rejects(service.consume(preview.previewId), /already used/);
});

test('rejects extra fields, untrusted destinations, paths and credentials', async () => {
  const { service, input } = fixture();
  for (const patch of [{ root: '/elsewhere' }, { note: 'private' }, { title: '/home/alice/file' },
    { description: 'token=abcdef' }, { acceptance: 'bad\u0000value' }, { title: '' }])
    await assert.rejects(service.preview({ ...input, ...patch }));
});

test('cancellation, expiry and changed task or note invalidate previews', async () => {
  const { service, input, room, advance } = fixture();
  const cancelled = await service.preview(input);
  assert.equal(service.cancel(cancelled.previewId), true);
  await assert.rejects(service.consume(cancelled.previewId));
  const expired = await service.preview(input);
  advance();
  await assert.rejects(service.consume(expired.previewId));
  const changed = await service.preview(input);
  room.doc.getMap('notebookNotes').set('note-1', { id: 'note-1', label: 'Action', text: 'changed' });
  await assert.rejects(service.consume(changed.previewId), /changed/);
  const revised = await service.preview(input);
  room.work.update(input.taskId, input.revision, { status: 'dismissed', reason: 'Obsolete' });
  await assert.rejects(service.consume(revised.previewId), /changed/);
});

test('dependencies must be explicitly selected and exist in the configured project', async () => {
  let exists = true;
  const { service, input } = fixture({ lookupDependency: async id => exists && id === 'demo-123' ? { id } : null });
  await assert.rejects(service.preview({ ...input, dependencyIds: ['other-123'] }));
  await assert.rejects(service.preview({ ...input, dependencyIds: ['demo-999'] }));
  await assert.rejects(service.preview({ ...input, dependencyIds: ['demo-123', 'demo-123'] }));
  const preview = await service.preview({ ...input, dependencyIds: ['demo-123'] });
  exists = false;
  await assert.rejects(service.consume(preview.previewId), /Unknown dependency/);
  const unavailable = fixture();
  await assert.rejects(unavailable.service.preview({ ...unavailable.input, dependencyIds: ['demo-123'] }));
});

test('requires an existing Action and an explicitly configured project', async () => {
  assert.throws(() => createBeadsPreview({}));
  const { service, input, room } = fixture();
  await assert.rejects(service.preview({ ...input, taskId: 'unknown' }));
  room.doc.getMap('notebookNotes').delete('note-1');
  await assert.rejects(service.preview(input));
});
