import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WorkspaceStore } from '../src/workspace-store.js'
import { WorkspaceDocuments } from '../src/workspace-documents.js'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'workspace-documents-'))
  const path = join(dir, 'store.sqlite')
  const store = new WorkspaceStore(path)
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })
  const owner = store.authenticate({ issuer: 'test', subject: 'owner', name: 'Owner' })
  const other = store.authenticate({ issuer: 'test', subject: 'other', name: 'Other' })
  const ws = store.createWorkspace(owner.id, 'First').id
  const second = store.createWorkspace(other.id, 'Second').id
  const invite = store.invite(owner.id, ws, 'editor')
  store.acceptInvitation(other.id, invite.token)
  const member = p => ({ kind: 'member', subject: p.id, label: p.name, valid: () => true, canWrite: () => true })
  const guest = { kind: 'guest', subject: 'guest-session', label: 'Visitor', workspaceId: ws,
    roomId: 'room-a', valid: () => true, canWrite: () => true }
  return { store, path, ws, second, owner, other, actor: member(owner), editor: member(other), guest,
    docs: new WorkspaceDocuments(store) }
}

test('documents are durable and isolated by workspace and room', t => {
  const { docs, store, path, ws, second, actor, editor, guest } = fixture(t)
  const op = { id: 'n1', revision: 0, type: 'note.create', text: 'Hello', label: 'Action' }
  const first = docs.apply(ws, 'room-a', guest, op)
  assert.deepEqual(first.notes[0].author, { kind: 'guest', subject: guest.subject, label: 'Visitor' })
  assert.equal(docs.read(ws, 'room-b', actor).notes.length, 0)
  assert.equal(docs.read(second, 'room-a', editor).notes.length, 0)
  assert.throws(() => docs.read(second, 'room-a', actor), /denied/)
  assert.throws(() => docs.read(ws, 'room-b', guest), /denied/)
  assert.throws(() => docs.apply(second, 'room-a', guest, op), /denied/)
  const reopened = new WorkspaceStore(path)
  try {
    assert.deepEqual(new WorkspaceDocuments(reopened).read(ws, 'room-a', actor), first)
  } finally { reopened.close() }
})

test('assignment cannot forge acceptance or authorship', t => {
  const { docs, ws, actor, editor, guest } = fixture(t)
  let rev = 0
  let seq = 0
  const apply = (who, type, payload) => {
    const result = docs.apply(ws, 'room-a', who, { id: 'op' + ++seq, revision: rev, type, ...payload })
    rev = result.revision
    return result
  }
  assert.throws(() => apply(actor, 'note.create', { text: 'fake', author: guest }), /fields/)
  const note = apply(actor, 'note.create', { text: 'Action' }).notes[0]
  const task = apply(actor, 'task.create', { title: 'Review', noteId: note.id }).tasks[0]
  apply(actor, 'task.assign', { taskId: task.id, assignee: { kind: guest.kind, subject: guest.subject } })
  assert.throws(() => apply(editor, 'task.accept', { taskId: task.id }), /Assignee/)
  assert.throws(() => apply(actor, 'task.accept', { taskId: task.id, acceptedBy: guest }), /fields/)
  const accepted = apply(guest, 'task.accept', { taskId: task.id }).tasks[0]
  assert.equal(accepted.acceptedBy.subject, guest.subject)
  assert.equal(accepted.revision,rev)
  assert.throws(() => apply(actor, 'task.transition', { taskId: task.id, status: 'active' }), /assignee/)
  apply(guest, 'task.transition', { taskId: task.id, status: 'active' })
  apply(guest, 'task.transition', { taskId: task.id, status: 'review' })
  assert.equal(apply(guest, 'task.transition', { taskId: task.id, status: 'resolved' }).tasks[0].status, 'resolved')
})

test('decisions can reply to evidence within their room and inherit its topic', t => {
  const {docs,ws,actor} = fixture(t)
  const evidence = docs.apply(ws,'room-a',actor,{
    id:'evidence',revision:0,type:'note.create',text:'Review this recording',kind:'evidence',
    label:'Checkout',reference:'https://example.test/reviews/checkout',
  }).notes[0]
  const decision = {id:'decision',revision:0,type:'note.create',text:'Keep the cart',kind:'decision',parentId:evidence.id}
  assert.throws(() => docs.apply(ws,'room-b',actor,decision),/Unknown parent/)
  assert.throws(() => docs.apply(ws,'room-a',actor,{...decision,revision:1,reference:'javascript:alert(1)'}),/HTTPS URL/)
  const saved = docs.apply(ws,'room-a',actor,{...decision,revision:1}).notes[1]
  assert.equal(saved.parentId,evidence.id)
  assert.equal(saved.kind,'decision')
  assert.equal(saved.label,'Checkout')
  assert.equal(docs.read(ws,'room-a',actor).notes[0].reference,'https://example.test/reviews/checkout')
})

test('retries are idempotent and stale offline writes fail without mutation', t => {
  const { docs, ws, actor, editor } = fixture(t)
  const op = { id: 'one', revision: 0, type: 'note.create', text: 'First' }
  const first = docs.apply(ws, 'room-a', actor, op)
  assert.deepEqual(docs.apply(ws, 'room-a', actor, op), first)
  assert.throws(() => docs.apply(ws, 'room-a', editor, op), /already used/)
  assert.throws(() => docs.apply(ws, 'room-a', actor, { ...op, text: 'Changed' }), /already used/)
  assert.throws(() => docs.apply(ws, 'room-a', editor, { ...op, id: 'two' }), /Stale revision/)
  assert.deepEqual(docs.read(ws, 'room-a', actor), first)
})

test('live authorization and membership are checked even for retries', t => {
  const { docs, store, ws, owner, other, actor, editor, guest } = fixture(t)
  const op = { id: 'one', revision: 0, type: 'note.create', text: 'First' }
  docs.apply(ws, 'room-a', editor, op)
  store.removeMember(owner.id, ws, other.id)
  assert.throws(() => docs.read(ws, 'room-a', editor), /denied/)
  assert.throws(() => docs.apply(ws, 'room-a', editor, op), /denied/)
  assert.throws(() => docs.read(ws, 'room-a', { ...guest, valid: () => false }), /denied/)
  assert.throws(() => docs.apply(ws, 'room-a', { ...guest, canWrite: () => false }, op), /denied/)
  assert.equal(docs.read(ws, 'room-a', actor).revision, 1)
})
