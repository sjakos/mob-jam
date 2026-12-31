import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WorkspaceStore } from '../src/workspace-store.js'
import { WorkspaceSso } from '../src/workspace-sso.js'

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'workspace-sso-'))
  const path = join(dir, 'db.sqlite')
  const store = new WorkspaceStore(path)
  const sso = new WorkspaceSso(store)
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })
  const issuer = 'https://broker.example'
  const account = subject => store.authenticate({ issuer, subject })
  const owner = account('owner').id
  const workspace = store.createWorkspace(owner, 'One').id
  const evidence = (subject, extra = {}) => ({
    issuer, subject, tenant: 'tenant-a', email: subject + '@example.org', emailVerified: true, ...extra,
  })
  const policy = { issuer, tenant: 'tenant-a', domains: ['example.org'], jit: true, allowGuests: true }
  return { store, sso, owner, workspace, account, evidence, policy, path }
}

test('owner-only staging, enforcement, tenant checks and rollback persist', t => {
  const { store, sso, owner, workspace, account, evidence, policy, path } = setup(t)
  const other = account('other').id
  const second = store.createWorkspace(other, 'Two').id
  assert.equal(sso.guestAllowed(workspace), false)
  assert.throws(() => sso.stagePolicy(other, workspace, policy), /Owner/)
  assert.throws(() => sso.stagePolicy(owner, workspace, { ...policy, issuer: 'http://broker.example' }))
  assert.throws(() => sso.stagePolicy(owner, workspace, { ...policy, domains: ['*.example.org'] }))
  sso.stagePolicy(owner, workspace, policy)
  assert.equal(sso.guestAllowed(workspace), false)
  assert.equal(sso.authorizeMember(workspace, owner, evidence('owner', { tenant: 'tenant-b' })), true)
  sso.enforce(owner, workspace)
  assert.equal(sso.guestAllowed(workspace), true)
  assert.equal(sso.guestAllowed(second), false)
  assert.equal(sso.authorizeMember(workspace, owner, evidence('owner', { tenant: 'tenant-b' })), false)
  assert.equal(sso.authorizeMember(workspace, owner, evidence('other')), false)
  assert.equal(sso.authorizeMember(workspace, owner, evidence('owner', { issuer: 'https://evil.example' })), false)
  const reopened = new WorkspaceStore(path)
  try { assert.deepEqual(new WorkspaceSso(reopened).getPolicy(owner, workspace).active, policy) }
  finally { reopened.close() }
  assert.throws(() => sso.rollback(other, workspace), /Owner/)
  sso.rollback(owner, workspace)
  assert.equal(sso.guestAllowed(workspace), false)
  assert.equal(sso.authorizeMember(workspace, owner, evidence('owner', { tenant: 'tenant-b' })), true)
  assert.deepEqual(sso.audit(owner, workspace).map(x => x.action), ['stage', 'enforce', 'rollback'])
})

test('opt-in verified domain JIT grants viewer only and disabled or removed users cannot rejoin', t => {
  const { store, sso, owner, workspace, account, evidence, policy } = setup(t)
  const user = account('user').id
  assert.equal(sso.authorizeMember(workspace, user, evidence('user')), false)
  sso.stagePolicy(owner, workspace, { ...policy, jit: false, allowGuests: false })
  sso.enforce(owner, workspace)
  assert.equal(sso.authorizeMember(workspace, user, evidence('user')), false)
  sso.stagePolicy(owner, workspace, policy)
  sso.enforce(owner, workspace)
  for (const extra of [
    { emailVerified: false }, { email: 'user@evil.example.org' },
    { tenant: 'tenant-b' }, { issuer: 'https://evil.example' },
  ]) assert.equal(sso.authorizeMember(workspace, user, evidence('user', extra)), false)
  assert.equal(sso.authorizeMember(workspace, user, evidence('user')), true)
  assert.equal(store.authorize(user, workspace, 'read'), true)
  assert.equal(store.authorize(user, workspace, 'write'), false)
  assert.throws(() => sso.setPrincipalDisabled(user, workspace, owner, true), /Owner/)
  assert.throws(() => sso.setPrincipalDisabled(owner, workspace, owner, true), /ownership/)
  sso.setPrincipalDisabled(owner, workspace, user, true)
  assert.equal(sso.authorizeMember(workspace, user, evidence('user')), false)
  sso.setPrincipalDisabled(owner, workspace, user, false)
  assert.equal(sso.authorizeMember(workspace, user, evidence('user')), true)
  store.removeMember(owner, workspace, user)
  assert.equal(sso.authorizeMember(workspace, user, evidence('user')), false)
  assert.deepEqual(sso.audit(owner, workspace).map(x => x.action),
    ['stage', 'enforce', 'stage', 'enforce', 'jit-viewer', 'disable', 'enable'])
})

test('HTTP issuer is restricted to explicitly enabled literal loopback tests', t => {
  const { store, sso, owner, workspace, policy } = setup(t)
  const local = { ...policy, issuer: 'http://127.0.0.1:4567' }
  assert.throws(() => sso.stagePolicy(owner, workspace, local), /Invalid/)
  const testSso = new WorkspaceSso(store, { testLoopback: true })
  assert.deepEqual(testSso.stagePolicy(owner, workspace, local), local)
  for (const issuer of ['http://localhost:4567', 'http://127.0.0.2:4567', 'http://broker.example']) {
    assert.throws(() => testSso.stagePolicy(owner, workspace, { ...policy, issuer }), /Invalid/)
  }
})

test('a disabled member cannot take ownership through transfer, promotion or invitation', t => {
  const { store, sso, owner, workspace, account } = setup(t)
  const user = account('user').id
  store.acceptInvitation(user,store.invite(owner,workspace,'editor').token)
  sso.setPrincipalDisabled(owner,workspace,user,true)
  assert.throws(() => store.transferOwnership(owner,workspace,user), /Enable/)
  assert.throws(() => store.setRole(owner,workspace,user,'owner'), /Enable/)
  store.removeMember(owner,workspace,user)
  const invite = store.invite(owner,workspace,'owner',{targetId:user})
  assert.throws(() => store.acceptInvitation(user,invite.token), /Enable/)
  assert.throws(() => store.setRole(owner,workspace,owner,'editor'), /Last owner/)
  assert.equal(store.authorize(owner,workspace,'manage'),true)
})
