import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startWorkspace } from '../src/workspace-host.js'
import { WorkspaceStore } from '../src/workspace-store.js'
import { WorkspaceSso } from '../src/workspace-sso.js'
import { startWorkspaceIdp } from './fixtures/workspace-idp.js'

const cookie = (res, name) => res.headers.getSetCookie().find(value =>
  value.startsWith(name + '=') && !value.startsWith(name + '=;'))?.split(';')[0]

test('social pilot separates subjects and permits invitation-only workspace access', async t => {
  const idp = await startWorkspaceIdp({requireClientSecretPost:true})
  t.after(() => idp.close())
  const host = await startWorkspace({ ...idp, database: ':memory:', port: 0, testLoopback: true,
    identityMode: 'social-pilot', clientAuthMethod:'client_secret_post' })
  t.after(() => host.close())
  const request = (path, options = {}) => fetch(host.url + path, { ...options, redirect: 'manual' })
  const post = (path, body, session) => request(path, {
    method: 'POST', headers: { origin: host.url, 'content-type': 'application/json', ...(session ? { cookie: session } : {}) },
    body: JSON.stringify(body),
  })
  async function login(subject) {
    idp.setIdentity({ subject, email: 'shared@example.test', tenant: 'tenant-a' })
    const begin = await post('/auth/login', {})
    assert.equal(begin.status, 303)
    const authorization = await fetch(begin.headers.get('location'), { redirect: 'manual' })
    assert.equal(authorization.status, 302)
    const callback = new URL(authorization.headers.get('location'))
    const result = await request(callback.pathname + callback.search, { headers: { cookie: cookie(begin, 'mob-test-login') } })
    assert.equal(result.status, 303, await result.text())
    const session = cookie(result, 'mob-test-session')
    assert.ok(session)
    const profile = await (await request('/api/session', { headers: { cookie: session } })).json()
    return { session, ...profile }
  }

  const alice = await login('subject-one')
  const bob = await login('subject-two')
  const again = await login('subject-one')
  assert.notEqual(alice.account.id, bob.account.id)
  assert.equal(alice.account.id, again.account.id)
  assert.deepEqual(bob.memberships, [])
  assert.equal((await post('/api/workspaces', { name: 'Unapproved' }, bob.session)).status, 403)
  assert.equal((await post('/workspaces', { name: 'Unapproved' }, bob.session)).status, 403)

  const one = host.store.createWorkspace(alice.account.id, 'One').id
  const two = host.store.createWorkspace(alice.account.id, 'Two').id
  const membership = (id, session) => post('/api/workspaces/' + id + '/membership', {}, session)
  assert.equal((await membership(one, bob.session)).ok, false)
  const invite = host.store.invite(alice.account.id, one, 'viewer', { targetId: bob.account.id })
  assert.equal((await post('/invitations/accept', { token: invite.token }, again.session)).ok, false)
  assert.equal((await post('/invitations/accept', { token: invite.token }, bob.session)).status, 303)
  assert.equal((await membership(one, bob.session)).ok, true)
  assert.equal((await membership(two, bob.session)).ok, false)
  assert.equal((await post('/invitations/accept', { token: invite.token }, bob.session)).ok, false)
  const bearer = host.store.invite(alice.account.id, two, 'viewer')
  assert.equal((await post('/invitations/accept', { token: bearer.token }, bob.session)).status, 303)
  assert.equal((await membership(two, bob.session)).ok, true)

  const policy = { issuer: idp.issuer, tenant: 'tenant-a', domains: ['example.test'], jit: true }
  const action = op => post('/api/workspaces/' + one + '/sso/' + op, op === 'stage' ? policy : {}, again.session)
  for (const op of ['stage', 'enforce', 'rollback']) assert.equal((await action(op)).status, 403, op)
  const sso = new WorkspaceSso(host.store, { testLoopback: true })
  assert.deepEqual(sso.getPolicy(alice.account.id, one), { active: null, staged: null, canRollback: false })
})

test('social pilot refuses databases with staged or enforced SSO', async t => {
  const idp = await startWorkspaceIdp()
  t.after(() => idp.close())
  const dir = mkdtempSync(join(tmpdir(), 'social-pilot-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const state of ['staged', 'enforced']) {
    const database = join(dir, state + '.sqlite')
    const store = new WorkspaceStore(database)
    try {
      const owner = store.authenticate({ issuer: idp.issuer, subject: 'owner' }).id
      const workspace = store.createWorkspace(owner, 'One').id
      const sso = new WorkspaceSso(store, { testLoopback: true })
      sso.stagePolicy(owner, workspace, { issuer: idp.issuer, tenant: 'tenant-a', domains: ['example.test'], jit: true })
      if (state === 'enforced') sso.enforce(owner, workspace)
    } finally { store.close() }
    await assert.rejects(async () => {
      const host = await startWorkspace({ ...idp, database, port: 0, testLoopback: true, identityMode: 'social-pilot' })
      await host.close()
    }, undefined, state)
  }
})

test('social pilot pins its database to the original issuer and client', async t => {
  const idp = await startWorkspaceIdp()
  t.after(() => idp.close())
  const dir = mkdtempSync(join(tmpdir(), 'social-pilot-pin-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const database = join(dir, 'pilot.sqlite')
  const options = { ...idp, database, port: 0, testLoopback: true, identityMode: 'social-pilot' }
  const otherIdp = await startWorkspaceIdp()
  t.after(() => otherIdp.close())
  const initial = await startWorkspace(options)
  await initial.close()
  const restarted = await startWorkspace(options)
  await restarted.close()
  for (const changes of [
    { identityMode: undefined },
    { clientId: 'another-synthetic-client' },
    otherIdp,
  ]) {
    await assert.rejects(async () => {
      const host = await startWorkspace({ ...options, ...changes })
      await host.close()
    }, /Workspace database is bound/)
  }

  const existingDatabase = join(dir, 'generic.sqlite')
  const generic = await startWorkspace({ ...options, database: existingDatabase, identityMode: undefined })
  try {
    await assert.rejects(async () => {
      const host = await startWorkspace({ ...options, database: existingDatabase })
      await host.close()
    }, /Social pilot requires a fresh Workspace database/)
  } finally {
    await generic.close()
  }
})
