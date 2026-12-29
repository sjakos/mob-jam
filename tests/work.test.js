import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { createWork } from '../src/work.js';

function note(doc, id, label = 'Action') {
  doc.getMap('notebookNotes').set(id, { id, label, text: id, createdAt: 123 });
}
function sync(a, b) {
  const aa = Y.encodeStateAsUpdate(a, Y.encodeStateVector(b));
  const bb = Y.encodeStateAsUpdate(b, Y.encodeStateVector(a));
  Y.applyUpdate(a, bb);
  Y.applyUpdate(b, aa);
}
function update(work, item, patch) { return work.update(item.id, item.revision, patch); }

test('legacy actions convert explicitly and idempotently; reload preserves links', () => {
  const doc = new Y.Doc();
  note(doc, 'action'); note(doc, 'finding', 'Decision'); note(doc, 'ordinary', 'Note');
  const work = createWork(doc);
  assert.deepEqual(work.list(), []);
  assert.throws(() => work.start('ordinary', 'p1'), /Action/);
  assert.throws(() => work.start('private-draft', 'p1'), /Action/);
  let action = work.start('action', 'p1');
  assert.match(action.id, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(work.start('action', 'p1').id, action.id);
  action = update(work, action, { findingIds: ['finding'], ownerId: 'p2', ownerLabel: 'Guest' });
  const reload = new Y.Doc();
  Y.applyUpdate(reload, Y.encodeStateAsUpdate(doc));
  assert.deepEqual(createWork(reload).list(), work.list());
  assert.equal(reload.getMap('notebookNotes').get('action').text, 'action');
});

test('lifecycle checks dependencies, acceptance and revisions', () => {
  const doc = new Y.Doc();
  for (const id of ['a','b','c']) note(doc, id);
  const work = createWork(doc);
  let a = work.start('a', 'p1'), b = work.start('b', 'p2'), c = work.start('c');
  assert.throws(() => update(work, a, { status: 'accepted' }), /owner and approver/);
  a = update(work, a, { status: 'accepted', ownerId: 'p1', approverId: 'p1' });
  b = update(work, b, { dependsOn: [a.id] });
  c = update(work, c, { dependsOn: [b.id] });
  assert.throws(() => update(work, a, { dependsOn: [c.id] }), /cycle/);
  assert.throws(() => update(work, b, { dependsOn: ['missing'] }), /dependency/);
  assert.throws(() => update(work, b, { findingIds: ['missing'] }), /finding/);
  assert.throws(() => update(work, a, { status: 'resolved' }), /transition/);
  b = update(work, b, { status: 'accepted', ownerId: 'p2', approverId: 'p2' });
  assert.throws(() => update(work, b, { status: 'active' }), /Unresolved dependency/);
  a = update(work, a, { status: 'active' });
  a = update(work, a, { status: 'review' });
  a = update(work, a, { status: 'resolved', approverId: 'reviewer' });
  b = update(work, b, { status: 'active' });
  assert.throws(() => work.update(b.id, 'old', { status: 'review' }), /Stale/);
  assert.throws(() => update(work, b, { ownerId: 'new' }), /Reassignment/);
  b = update(work, b, { ownerId: 'new', status: 'proposed' });
  assert.equal(b.approverId, undefined);
  assert.throws(() => update(work, b, { status: 'dismissed' }), /Reason/);
});

test('offline concurrent acceptance and ownership remain visible until explicit reconciliation', () => {
  const a = new Y.Doc(), b = new Y.Doc();
  note(a, 'a'); sync(a, b);
  const wa = createWork(a), wb = createWork(b);
  const root = wa.start('a', 'requester');
  wb.start('a', 'requester');
  sync(a, b);
  assert.deepEqual(wa.list()[0].conflicts, []);
  const other = wb.list()[0];
  update(wa, wa.list()[0], { status: 'accepted', ownerId: 'p1', approverId: 'p1' });
  update(wb, other, { status: 'accepted', ownerId: 'p2', approverId: 'p2' });
  sync(a, b);
  let merged = wa.list()[0];
  assert.deepEqual(merged, wb.list()[0]);
  assert.ok(merged.conflicts.includes('Concurrent changes'));
  assert.equal(merged.heads.length, 2);
  assert.throws(() => update(wa, merged, { status: 'active' }), /Resolve conflicts/);
  merged = wa.resolve(root.id, merged.revision, { status: 'proposed', ownerId: 'p3' });
  sync(a, b);
  assert.deepEqual(merged.conflicts, []);
  assert.deepEqual(wb.list()[0], merged);
  assert.equal(a.getMap('workRevisions').size, 4);
});

test('remote missing links and cycles surface and can be repaired', () => {
  const doc = new Y.Doc(); note(doc, 'a'); note(doc, 'b');
  const work = createWork(doc);
  let a = work.start('a'), b = work.start('b');
  a = update(work, a, { dependsOn: [b.id] });
  // A remote revision can introduce a cycle and a missing finding.
  const { heads, conflicts, ...raw } = b;
  doc.getMap('workRevisions').set('remote', { ...raw, revision: 'remote', parents: [b.revision],
    dependsOn: [a.id], findingIds: ['missing'] });
  b = work.list().find(x => x.id === b.id);
  assert.ok(b.conflicts.some(x => x.includes('cycle')));
  assert.ok(b.conflicts.some(x => x.includes('Missing finding')));
  b = work.resolve(b.id, b.revision, { dependsOn: [], findingIds: [] });
  assert.deepEqual(b.conflicts, []);
  assert.deepEqual(work.list().find(x => x.id === a.id).conflicts, []);
  doc.getMap('notebookNotes').delete('b');
  assert.ok(work.list().find(x => x.id === b.id).conflicts.some(x => x.includes('Missing action')));
});

test('independent rooms remain isolated and out-of-order links recover', () => {
  const a = new Y.Doc(), b = new Y.Doc();
  note(a, 'a'); note(a, 'finding', 'Note');
  const wa = createWork(a), wb = createWork(b);
  let item = wa.start('a');
  item = update(wa, item, { findingIds: ['finding'] });
  assert.deepEqual(wb.list(), []);
  const rev = a.getMap('workRevisions').get(item.revision);
  b.getMap('workRevisions').set(item.revision, rev);
  assert.ok(wb.list()[0].conflicts.some(x => x.includes('revision history')));
  sync(a, b);
  assert.deepEqual(wb.list()[0].conflicts, []);
});

test('conflicting terminal and reassignment branches can be reset with explicit reconciliation', () => {
  const a = new Y.Doc(), b = new Y.Doc();
  note(a, 'a');
  const wa = createWork(a), wb = createWork(b);
  let item = wa.start('a');
  item = update(wa, item, { status: 'accepted', ownerId: 'p1', approverId: 'p1' });
  item = update(wa, item, { status: 'active' });
  item = update(wa, item, { status: 'review' });
  sync(a, b);
  update(wa, item, { status: 'resolved', approverId: 'reviewer' });
  update(wb, wb.list()[0], { ownerId: 'p2', status: 'proposed' });
  sync(a, b);
  const conflict = wa.list()[0];
  assert.equal(conflict.alternatives.length, 2);
  const repaired = wa.resolve(item.id, conflict.revision, {
    status: 'proposed', ownerId: null, ownerLabel: null, approverId: null,
    dependsOn: [], findingIds: [],
  });
  assert.equal(repaired.status, 'proposed');
  assert.equal(repaired.ownerId, undefined);
  assert.deepEqual(repaired.conflicts, []);
});

test('missing revision history can be explicitly reconciled', () => {
  const doc = new Y.Doc(); note(doc, 'a');
  const work = createWork(doc);
  const item = work.start('a');
  const { heads, conflicts, ...raw } = item;
  doc.getMap('workRevisions').set('orphan', { ...raw, revision: 'orphan', parents: ['missing'] });
  let conflicted = work.list()[0];
  assert.ok(conflicted.conflicts.includes('Missing or cyclic revision history'));
  const fixed = work.resolve(item.id, conflicted.revision, {});
  assert.deepEqual(fixed.conflicts, []);
  assert.deepEqual(update(work, fixed, { ownerId: 'p1' }).conflicts, []);
});
