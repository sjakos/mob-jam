import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkspaceApprovals } from '../src/workspace-approvals.js'

function setup(options = {}) {
  const scope = { workspaceId: 'w', roomId: 'r', leaseId: 'l', actorId: 'a' }
  let current = { ...scope }, revision = 1, time = 1000
  const approvals = createWorkspaceApprovals({ getActorScope: () => current, now: () => time, ttlMs: 1000, ...options })
  const action = { type: 'update', payload: { revision: 1 } }
  const propose = () => approvals.propose(scope, action, a => a.payload.revision === revision)
  return { approvals, scope, action, propose, setCurrent: v => { current = v },
    setRevision: v => { revision = v }, advance: n => { time += n } }
}

test('one-time code and permit retain immutable approved snapshots', () => {
  const { approvals: a, scope, action, propose } = setup()
  const code = propose()
  action.payload.revision = 9
  scope.roomId = 'changed'
  const claim = a.claim(code)
  assert.equal(claim.action.payload.revision, 1)
  assert.equal(claim.scope.roomId, 'r')
  assert.throws(() => { claim.action.payload.revision = 8 })
  assert.throws(() => a.claim(code))
  assert.throws(() => a.check(claim.permit))
  assert.throws(() => a.consume(claim.permit, 'remote'))
  assert.equal(a.consume(claim.permit, 'codex').worker, 'codex')
  assert.throws(() => a.consume(claim.permit, 'hermes'))
  assert.equal(a.check(claim.permit), true)
  a.release(claim.permit)
  assert.throws(() => a.check(claim.permit))
})

test('authorization and action are rechecked at every boundary', () => {
  const x = setup()
  const code = x.propose()
  x.setCurrent({ ...x.scope, leaseId: 'other' })
  assert.throws(() => x.approvals.claim(code))
  x.setCurrent(x.scope)
  assert.throws(() => x.approvals.claim(code))
  const { permit } = x.approvals.claim(x.propose())
  x.setRevision(2)
  assert.throws(() => x.approvals.consume(permit, 'hermes'))
  x.setRevision(1)
  assert.throws(() => x.approvals.consume(permit, 'hermes'))
  const next = x.approvals.claim(x.propose()).permit
  x.approvals.consume(next, 'hermes')
  x.setCurrent(null)
  assert.throws(() => x.approvals.check(next))
})

test('expiry and capacity bound unclaimed codes and permits', () => {
  const x = setup({ maxEntries: 1 })
  const code = x.propose()
  assert.throws(x.propose)
  const { permit } = x.approvals.claim(code)
  assert.throws(x.propose)
  x.advance(1000)
  assert.throws(() => x.approvals.consume(permit, 'codex'))
  assert.doesNotThrow(x.propose)
})
