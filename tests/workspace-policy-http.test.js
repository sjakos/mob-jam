import test from 'node:test'
import assert from 'node:assert/strict'
import { startWorkspace } from '../src/workspace-host.js'
import { startWorkspaceIdp } from './fixtures/workspace-idp.js'

const cookie = (res, name) => res.headers.getSetCookie().find(value =>
  value.startsWith(name + '=') && !value.startsWith(name + '=;'))?.split(';')[0]

test('workspace policy isolates tenants, requires verified JIT and supports audited rollback', async t => {
  const idp = await startWorkspaceIdp()
  t.after(() => idp.close())
  const host = await startWorkspace({ ...idp, database: ':memory:', port: 0, testLoopback: true })
  t.after(() => host.close())
  const request = (path, options = {}) => fetch(host.url + path, { ...options, redirect: 'manual' })
  const post = (path, value, session) => request(path, {
    method: 'POST',
    headers: { origin: host.url, 'content-type': 'application/json', ...(session ? { cookie: session } : {}) },
    body: JSON.stringify(value),
  })
  async function login(identity) {
    idp.setIdentity(identity)
    const begin = await post('/auth/login', {})
    assert.equal(begin.status, 303)
    const flow = cookie(begin, 'mob-test-login')
    const authorization = await fetch(begin.headers.get('location'), { redirect: 'manual' })
    assert.equal(authorization.status, 302)
    const callback = new URL(authorization.headers.get('location'))
    const result = await request(callback.pathname + callback.search, { headers: { cookie: flow } })
    assert.equal(result.status, 303, await result.text())
    const session = cookie(result, 'mob-test-session')
    assert.ok(session)
    return session
  }
  async function createWorkspace(session, name) {
    const response = await post('/api/workspaces', { name }, session)
    const body = await response.json()
    assert.ok(response.ok, JSON.stringify(body))
    assert.ok(body.id)
    return body.id
  }
  const ownerA = await login({ subject: 'owner-a', tenant: 'tenant-a', email: 'owner@example.test' })
  const ownerB = await login({ subject: 'owner-b', tenant: 'tenant-b', email: 'owner@example.test' })
  const a = await createWorkspace(ownerA, 'Tenant A')
  const b = await createWorkspace(ownerB, 'Tenant B')
  const action = (id, op, body, session) => post('/api/workspaces/' + id + '/sso/' + op, body, session)
  const membership = (id, session) => post('/api/workspaces/' + id + '/membership', {}, session)
  const policy = tenant => ({ issuer: idp.issuer, tenant, domains: ['example.test'], jit: true, allowGuests: false })
  for (const [id, tenant, owner] of [[a, 'tenant-a', ownerA], [b, 'tenant-b', ownerB]]) {
    const staged = await action(id, 'stage', policy(tenant), owner)
    assert.ok(staged.ok, await staged.text())
    const enforced = await action(id, 'enforce', {}, owner)
    assert.ok(enforced.ok, await enforced.text())
  }
  assert.equal((await action(a, 'rollback', {}, ownerB)).ok, false)
  const wrongTenant = await login({ subject: 'wrong', tenant: 'tenant-b', email: 'wrong@example.test' })
  assert.equal((await membership(a, wrongTenant)).ok, false)
  const unverified = await login({ subject: 'unverified', tenant: 'tenant-a', email: 'unverified@example.test', emailVerified: false })
  assert.equal((await membership(a, unverified)).ok, false)
  const viewer = await login({ subject: 'viewer', tenant: 'tenant-a', email: 'viewer@example.test', emailVerified: true })
  const joined = await membership(a, viewer)
  assert.ok(joined.ok, await joined.clone().text())
  assert.equal((await joined.json()).role, 'viewer')
  assert.equal((await membership(b, viewer)).ok, false)
  const session = await (await request('/api/session', { headers: { cookie: viewer } })).json()
  assert.deepEqual(session.memberships.map(item => item.workspaceId), [a])
  const stagedChange = await action(a, 'stage', policy('tenant-c'), ownerA)
  assert.ok(stagedChange.ok, await stagedChange.text())
  assert.equal((await action(a, 'enforce', {}, ownerA)).ok, false)
  const ownerFresh = await login({subject:'owner-a', tenant:'tenant-c', email:'owner@example.test'})
  assert.ok((await action(a, 'enforce', {}, ownerFresh)).ok)
  assert.equal((await membership(a, ownerA)).ok, false)
  const rolledBack = await action(a, 'rollback', {}, ownerFresh)
  assert.ok(rolledBack.ok, await rolledBack.text())
  const audit = await action(a, 'audit', {}, ownerA)
  assert.ok(audit.ok, await audit.clone().text())
  assert.match(JSON.stringify(await audit.json()), /rollback/)
  assert.equal((await membership(a, wrongTenant)).ok, false)
})
