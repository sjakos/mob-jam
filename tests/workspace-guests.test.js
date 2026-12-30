import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WorkspaceStore } from '../src/workspace-store.js'
import { WorkspaceGuests } from '../src/workspace-guests.js'

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'workspace-guests-'))
  const path = join(dir, 'store.sqlite')
  let time = 1000, allowed = true
  const options = { now: () => time }
  const policy = { guestAllowed: () => allowed, roomExists: (w, r) => w === workspace && ['room', 'other'].includes(r) }
  const store = new WorkspaceStore(path, options)
  const login = subject => store.authenticate({ issuer: 'issuer', subject, name: 'Same' }).id
  const owner = login('owner'), principal = login('guest'), stranger = login('stranger')
  const workspace = store.createWorkspace(owner, 'Team').id
  const guests = new WorkspaceGuests(store, policy)
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })
  return { store, guests, owner, principal, stranger, workspace, path, options, policy,
    advance: n => { time += n }, allow: value => { allowed = value } }
}

test('one-use invitations, scope, alias collisions, replay and durable rejoin', t => {
  const { guests, owner, principal, workspace, store, path, options, policy } = setup(t)
  const invite = () => guests.invite(owner, workspace, 'room', { alias: 'Same', permissions: ['participate', 'edit'] })
  assert.throws(() => guests.invite(principal, workspace, 'room', { alias: 'Same' }))
  assert.throws(() => guests.invite(owner, workspace, 'missing', { alias: 'Same' }))
  const invitation = invite()
  const a = guests.redeem(invitation.token), b = guests.redeem(invite().token)
  assert.notEqual(a.sessionId, b.sessionId)
  assert.notEqual(a.proof, b.proof)
  assert.throws(() => guests.redeem(invitation.token))
  assert.deepEqual(store.memberships(principal), [])
  assert.equal(guests.authorize(a.proof, workspace, 'room', 'edit'), true)
  assert.equal(guests.authorize(a.proof, workspace, 'other', 'participate'), false)
  assert.equal(guests.authorize(a.proof, workspace, 'room', 'history'), false)
  assert.equal(store.authorize(principal, workspace, 'read'), false)
  const reopened = new WorkspaceStore(path, options)
  try {
    const resumed = new WorkspaceGuests(reopened, policy).resume(a.proof, workspace, 'room')
    assert.equal(resumed.sessionId, a.sessionId)
  } finally { reopened.close() }
})

test('expiration, revocation and policy changes apply to existing sessions', t => {
  const { guests, owner, principal, workspace, advance, allow } = setup(t)
  const expired = guests.invite(owner, workspace, 'room', { alias: 'A', ttlMs: 5 })
  advance(5)
  assert.throws(() => guests.redeem(expired.token))
  const cancelled = guests.invite(owner, workspace, 'room', { alias: 'A' })
  guests.revokeInvitation(owner, workspace, cancelled.token)
  assert.throws(() => guests.redeem(cancelled.token))
  const a = guests.redeem(guests.invite(owner, workspace, 'room', { alias: 'A', sessionMs: 10 }).token)
  const b = guests.redeem(guests.invite(owner, workspace, 'room', { alias: 'B' }).token)
  assert.throws(() => guests.revoke(principal, workspace, a.sessionId))
  guests.revoke(owner, workspace, b.sessionId)
  assert.throws(() => guests.resume(b.proof, workspace, 'room'))
  allow(false)
  assert.throws(() => guests.resume(a.proof, workspace, 'room'))
  allow(true)
  advance(10)
  assert.throws(() => guests.resume(a.proof, workspace, 'room'))
})

test('conversion requires owner approval and matching authenticated principal, transfers selection metadata only', t => {
  const { guests, store, owner, principal, stranger, workspace } = setup(t)
  const session = guests.redeem(guests.invite(owner, workspace, 'room', { alias: 'Same' }).token)
  assert.deepEqual(store.memberships(principal), [])
  assert.throws(() => guests.approveConversion(principal, workspace, session.sessionId, principal, 'editor'))
  assert.throws(() => guests.approveConversion(owner, workspace, session.sessionId, principal, 'owner'))
  const approval = guests.approveConversion(owner, workspace, session.sessionId, principal, 'editor', ['note-1', 'note-2'])
  assert.throws(() => guests.convert(stranger, approval.token))
  const result = guests.convert(principal, approval.token)
  assert.equal(result.membership.role, 'editor')
  assert.equal(result.sourceSessionId, session.sessionId)
  assert.deepEqual(result.approvedSelection, ['note-1', 'note-2'])
  assert.equal(store.authorize(principal, workspace, 'write'), true)
  assert.throws(() => guests.convert(principal, approval.token))
  assert.throws(() => guests.resume(session.proof, workspace, 'room'))
})

test('revoked guest cannot convert', t => {
  const { guests, owner, principal, workspace } = setup(t)
  const session = guests.redeem(guests.invite(owner, workspace, 'room', { alias: 'A' }).token)
  const approval = guests.approveConversion(owner, workspace, session.sessionId, principal, 'viewer')
  guests.revoke(owner, workspace, session.sessionId)
  assert.throws(() => guests.convert(principal, approval.token))
})
