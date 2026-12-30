import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WorkspaceStore } from '../src/workspace-store.js'

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'workspace-store-'))
  let time = 1000
  const path = join(dir, 'store.sqlite')
  const store = new WorkspaceStore(path, { now: () => time })
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })
  const login = (subject, extra = {}) => store.authenticate({ issuer: 'https://id.example', subject, name: 'Same', email: 'same@example.org', ...extra })
  return { store, login, path, advance: ms => { time += ms } }
}

test('exact identity pairs, changing labels and email, persistence and idempotent bootstrap', t => {
  const { store, login, path } = setup(t)
  const a = login('A')
  assert.equal(login('A', { email: 'new@example.org', name: 'New' }).id, a.id)
  assert.equal(store.getPrincipal(a.id).email, 'new@example.org')
  assert.notEqual(login('a').id, a.id)
  assert.notEqual(login('A', { issuer: 'https://id.example/' }).id, a.id)
  const workspace = store.bootstrapWorkspace(a.id, 'initial', 'Team')
  assert.deepEqual(store.bootstrapWorkspace(a.id, 'initial', 'Changed'), workspace)
  const reopened = new WorkspaceStore(path)
  try {
    assert.equal(reopened.authenticate({ issuer: 'https://id.example', subject: 'A' }).id, a.id)
    assert.equal(reopened.memberships(a.id)[0].workspaceId, workspace.id)
  } finally { reopened.close() }
})

test('tenant isolation, least privilege, invitation expiry and removal', t => {
  const { store, login, advance } = setup(t)
  const a = login('a').id, b = login('b').id, c = login('c').id
  const one = store.createWorkspace(a, 'One').id
  const two = store.createWorkspace(c, 'Two').id
  const invitation = store.invite(a, one, 'viewer', { targetId: b, ttlMs: 100 })
  assert.throws(() => store.acceptInvitation(c, invitation.token))
  store.acceptInvitation(b, invitation.token)
  assert.throws(() => store.acceptInvitation(b, invitation.token))
  assert.equal(store.authorize(b, one, 'read'), true)
  assert.equal(store.authorize(b, one, 'write'), false)
  assert.equal(store.authorize(b, one, 'manage'), false)
  assert.equal(store.authorize(b, two, 'read'), false)
  assert.equal(store.authorize(a, two, 'read'), false)
  assert.throws(() => store.invite(b, one, 'owner'))
  assert.throws(() => store.setRole(c, one, b, 'owner'))
  store.setRole(a, one, b, 'editor')
  assert.equal(store.authorize(b, one, 'write'), true)
  const stale = store.invite(a, one, 'editor')
  store.removeMember(a, one, b)
  assert.equal(store.authorize(b, one, 'read'), false)
  assert.deepEqual(store.memberships(b), [])
  assert.throws(() => store.acceptInvitation(b, stale.token))
  const expired = store.invite(a, one, 'editor', { ttlMs: 1 })
  advance(1)
  assert.throws(() => store.acceptInvitation(b, expired.token))
})

test('last owner cannot leave or demote and transfer is atomic', t => {
  const { store, login } = setup(t)
  const a = login('a').id, b = login('b').id
  const w = store.createWorkspace(a, 'Team').id
  assert.throws(() => store.removeMember(a, w, a), /Last owner/)
  assert.throws(() => store.setRole(a, w, a, 'viewer'), /Last owner/)
  assert.throws(() => store.transferOwnership(a, w, b))
  assert.equal(store.authorize(a, w, 'manage'), true)
  store.acceptInvitation(b, store.invite(a, w, 'viewer').token)
  store.transferOwnership(a, w, b)
  assert.equal(store.authorize(a, w, 'manage'), false)
  assert.equal(store.authorize(b, w, 'manage'), true)
  store.removeMember(b, w, a)
  assert.equal(store.authorize(a, w, 'read'), false)
})

test('linking requires two fresh independent proofs and never restores removed access', t => {
  const { store, login, advance } = setup(t)
  const a = login('a').id
  const proof = subject => store.issueControlProof({ issuer: 'https://id.example', subject })
  const first = proof('a'), second = proof('new')
  assert.throws(() => store.linkIdentity(first, first))
  assert.throws(() => store.linkIdentity(first, 'forged'))
  assert.equal(store.linkIdentity(first, second).id, a)
  assert.equal(login('new').id, a)
  assert.throws(() => store.linkIdentity(first, second))
  const expired = proof('expired')
  advance(300001)
  assert.throws(() => store.linkIdentity(proof('a'), expired))
  const b = login('b').id
  const owner = login('owner').id
  const w = store.createWorkspace(owner, 'Team').id
  store.acceptInvitation(b, store.invite(owner, w, 'editor').token)
  store.removeMember(owner, w, b)
  assert.throws(() => store.linkIdentity(proof('a'), proof('b')), /existing access/)
  assert.equal(store.authorize(b, w, 'read'), false)
  assert.equal(store.authorize(a, w, 'read'), false)
})

test('previously provisioned unused account can be explicitly linked', t => {
  const { store, login } = setup(t)
  const a = login('a').id, b = login('b').id
  const proof = subject => store.issueControlProof({ issuer: 'https://id.example', subject })
  store.linkIdentity(proof('a'), proof('b'))
  assert.equal(login('b').id, a)
  assert.equal(store.getPrincipal(b), null)
})
