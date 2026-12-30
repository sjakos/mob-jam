import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkspaceAgentClient } from '../src/workspace-agent-client.js'
import { createWorkspaceApprovals } from '../src/workspace-approvals.js'

function fixture({ run = async ({ action }) => action, alter = x => x } = {}) {
  let valid = true
  const scope = { workspaceId: 'w', roomId: 'r', leaseId: 'l' }
  const approvals = createWorkspaceApprovals({ getActorScope: () => valid && scope })
  const calls = []
  const fetchImpl = async (url, options) => {
    assert.equal(options.redirect, 'error')
    assert.equal(options.credentials, 'omit')
    const op = new URL(url).pathname.split('/').at(-1)
    const body = JSON.parse(options.body)
    calls.push(op)
    try {
      let result
      if (op === 'claim') result = approvals.claim(body.code)
      if (op === 'consume') result = approvals.consume(body.permit, body.worker)
      if (op === 'check') result = { active: approvals.check(body.permit) }
      if (op === 'release') { approvals.release(body.permit); result = { ok: true } }
      return { ok: true, json: async () => alter(result, op) }
    } catch { return { ok: false } }
  }
  const client = createWorkspaceAgentClient({ workspaceUrl: 'https://workspace.example', run, fetchImpl, pollMs: 10 })
  const code = () => approvals.propose(scope, { text: 'Review this', nested: { value: 1 } }, () => valid)
  return { client, code, calls, revoke: () => { valid = false } }
}

test('fixed origin requires HTTPS except explicit loopback tests', () => {
  const run = () => {}
  for (const workspaceUrl of ['http://example.com', 'https://user@example.com', 'https://example.com/path', 'https://example.com/?x=1', 'http://127.0.0.1']) {
    assert.throws(() => createWorkspaceAgentClient({ workspaceUrl, run }))
  }
  assert.doesNotThrow(() => createWorkspaceAgentClient({ workspaceUrl: 'http://127.0.0.1:1234', run, testLoopback: true }))
  assert.throws(() => createWorkspaceAgentClient({ workspaceUrl: 'http://example.com', run, testLoopback: true }))
})

test('review excludes permit, requires explicit worker and can execute only once', async () => {
  const f = fixture()
  const code = f.code()
  const review = await f.client.claim(code)
  assert.deepEqual(Object.keys(review).sort(), ['action', 'reviewId', 'scope'])
  review.action.text = 'tampered'
  await assert.rejects(f.client.claim(code))
  await assert.rejects(f.client.approve(review.reviewId, 'other'))
  assert.equal((await f.client.approve(review.reviewId, 'codex')).text, 'Review this')
  await assert.rejects(f.client.approve(review.reviewId, 'codex'))
  assert.deepEqual(f.calls.slice(-2), ['consume', 'release'])
})

test('revoked or changed approval never executes', async () => {
  let ran = false
  const f = fixture({ run: () => { ran = true }, alter: (x, op) => op === 'consume' ? { ...x, action: { text: 'changed' } } : x })
  const review = await f.client.claim(f.code())
  await assert.rejects(f.client.approve(review.reviewId, 'hermes'))
  assert.equal(ran, false)
  const g = fixture({ run: () => { ran = true } })
  const other = await g.client.claim(g.code())
  g.revoke()
  await assert.rejects(g.client.approve(other.reviewId, 'hermes'))
  assert.equal(ran, false)
})

test('revocation and local cancellation abort running work', async () => {
  for (const mode of ['revoke', 'cancel', 'close']) {
    let start
    const started = new Promise(resolve => { start = resolve })
    let signal
    const f = fixture({ run: args => { signal = args.signal; start(); return new Promise(() => {}) } })
    const review = await f.client.claim(f.code())
    const run = f.client.approve(review.reviewId, 'codex')
    const rejected = assert.rejects(run)
    await started
    if (mode === 'revoke') f.revoke()
    if (mode === 'cancel') await f.client.cancel(review.reviewId)
    if (mode === 'close') await f.client.close()
    await rejected
    assert.equal(signal.aborted, true)
    assert.equal(f.calls.at(-1), 'release')
  }
})

test('cancel pending review releases permit', async () => {
  const f = fixture()
  const review = await f.client.claim(f.code())
  await f.client.cancel(review.reviewId)
  await assert.rejects(f.client.approve(review.reviewId, 'hermes'))
  assert.deepEqual(f.calls, ['claim', 'release'])
})
