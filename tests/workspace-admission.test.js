import test from 'node:test'
import assert from 'node:assert/strict'
import { WorkspaceStore } from '../src/workspace-store.js'
import { WorkspaceAdmission } from '../src/workspace-admission.js'

function setup(t, extra = {}) {
  let time = 1000
  const store = new WorkspaceStore(':memory:', { now: () => time })
  const owner = store.authenticate({ issuer: 'issuer', subject: 'owner' }).id
  const other = store.authenticate({ issuer: 'issuer', subject: 'other' }).id
  const workspace = store.createWorkspace(owner, 'Team').id
  const admission = new WorkspaceAdmission(store, { sweepMs: 60000, ...extra })
  t.after(async () => { await admission.close(); store.close() })
  const actor = { kind: 'member', subject: owner }
  const guest = { kind: 'guest', subject: 'guest-session' }
  return { store, admission, owner, other, workspace, actor, guest, advance: n => { time += n } }
}

test('direct rooms enforce actor, room, capacity and bounded source-bound signaling', async t => {
  const { admission: a, owner, other, workspace: w, actor, guest } = setup(t)
  assert.throws(() => a.create(other, w, { name: 'Room', transport: 'direct' }))
  const { id: r } = a.create(owner, w, { name: 'Room', transport: 'direct' })
  assert.equal(a.roomExists(w, r), true)
  assert.equal(a.roomExists('other', r), false)
  const x = await a.join(w, r, { ...actor, label: 'Same', valid: () => true })
  const y = await a.join(w, r, { ...guest, label: 'Same', valid: () => true })
  assert.deepEqual(y.peers, [{ peerId: x.peerId, label: 'Same' }])
  await assert.rejects(a.join(w, r, { ...actor, label: 'Third', valid: () => true }), /full/)
  assert.throws(() => a.heartbeat(w, r, x.leaseId, guest))
  assert.throws(() => a.signal(w, r, x.leaseId, actor, { to: x.peerId, type: 'offer', data: 'sdp' }))
  assert.throws(() => a.signal(w, r, x.leaseId, actor, { to: y.peerId, type: 'offer', data: 'a'.repeat(65537) }))
  assert.throws(() => a.signal(w, r, x.leaseId, actor, { to: y.peerId, type: 'offer', data: 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n' }), /Media-only/)
  a.signal(w, r, x.leaseId, actor, { to: y.peerId, type: 'offer', data: 'sdp', from: 'forged' })
  assert.deepEqual(a.signal(w, r, y.leaseId, guest).messages, [{ from: x.peerId, type: 'offer', data: 'sdp' }])
  await a.leave(w, r, x.leaseId, actor)
  assert.throws(() => a.heartbeat(w, r, x.leaseId, actor))
})

test('live authorization, expiry and queue invalidation', async t => {
  const { admission: a, owner, workspace: w, actor, guest, advance } = setup(t)
  const { id: r } = a.create(owner, w, { name: 'Room', transport: 'direct' })
  let allowed = true
  const x = await a.join(w, r, { ...actor, label: 'A', valid: () => allowed })
  const y = await a.join(w, r, { ...guest, label: 'B', valid: () => true })
  a.signal(w, r, x.leaseId, actor, { to: y.peerId, type: 'ice', data: { candidate: 'candidate' } })
  allowed = false
  assert.deepEqual(a.signal(w, r, y.leaseId, guest).messages, [])
  assert.throws(() => a.heartbeat(w, r, x.leaseId, actor))
  advance(20000)
  assert.throws(() => a.heartbeat(w, r, y.leaseId, guest))
  await assert.rejects(a.join(w, r, { ...actor, label: 'A', valid: () => false }))
})

test('LiveKit grants restrict media and revocation repeatedly removes stale identities', async t => {
  const removals = []
  const { admission: a, owner, workspace: w, actor, advance } = setup(t, {
    livekit: { url: 'ws://localhost:7880', apiKey: 'testkey', apiSecret: 'test-secret-long-enough-for-signing' },
    roomService: { async removeParticipant(room, identity) { removals.push({ room, identity }) } }
  })
  const { id: r } = a.create(owner, w, { name: 'Room', transport: 'livekit' })
  let allowed = true
  const lease = await a.join(w, r, { ...actor, label: 'A', valid: () => allowed })
  const claims = JSON.parse(Buffer.from(lease.livekitToken.split('.')[1], 'base64url'))
  assert.equal(claims.sub, lease.peerId)
  assert.equal(claims.video.room, `workspace-${w}-${r}`)
  assert.equal(claims.video.canPublishData, false)
  assert.equal(claims.video.roomAdmin, false)
  assert.deepEqual(claims.video.canPublishSources, ['microphone', 'screen_share'])
  const renewed = await a.refresh(w,r,lease.leaseId,actor)
  assert.equal(JSON.parse(Buffer.from(renewed.livekitToken.split('.')[1],'base64url')).sub,lease.peerId)
  allowed = false
  await assert.rejects(a.refresh(w,r,lease.leaseId,actor))
  await a.sweep()
  await a.sweep()
  assert.equal(removals.length, 2)
  assert.equal(removals[0].identity, lease.peerId)
  advance(45000)
  await a.sweep()
  assert.equal(removals.length, 3)
  assert.equal(a.db.prepare('SELECT count(*) AS n FROM workspace_media_tokens').get().n, 0)
})
