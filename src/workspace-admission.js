import { randomUUID } from 'node:crypto'
import { AccessToken, RoomServiceClient, TrackSource } from 'livekit-server-sdk'

const text = (value, max = 256) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error('Invalid value')
  return value
}
const actorKey = actor => {
  if (!actor || !['member', 'guest'].includes(actor.kind)) throw new Error('Invalid actor')
  return JSON.stringify([actor.kind, text(actor.subject)])
}

// Leases and signaling contain media transport metadata only. The caller supplies
// a live authorization check backed by its authenticated session and policy.
export class WorkspaceAdmission {
  constructor(store, { livekit = null, now = store.now, leaseMs = 20000, tokenSeconds = 30,
    roomService = null, sweepMs = 2000 } = {}) {
    if (!Number.isSafeInteger(leaseMs) || leaseMs < 1000 || leaseMs > 60000 ||
      !Number.isSafeInteger(tokenSeconds) || tokenSeconds < 5 || tokenSeconds > 60) throw new Error('Invalid lifetime')
    this.store = store
    this.db = store.db
    this.now = now
    this.leaseMs = leaseMs
    this.tokenSeconds = tokenSeconds
    this.livekit = livekit
    this.roomService = roomService || (livekit && new RoomServiceClient(livekit.url.replace(/^ws/, 'http'), livekit.apiKey, livekit.apiSecret))
    this.leases = new Map()
    this.closed = false
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workspace_media_rooms (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        name TEXT NOT NULL, transport TEXT NOT NULL CHECK(transport IN ('direct','livekit'))
      );
      CREATE TABLE IF NOT EXISTS workspace_media_tokens (
        identity TEXT PRIMARY KEY, room TEXT NOT NULL, expires_at INTEGER NOT NULL,
        revoking INTEGER NOT NULL DEFAULT 0
      );
      UPDATE workspace_media_tokens SET revoking = 1;
    `)
    this.timer = setInterval(() => { this.sweep().catch(() => {}) }, sweepMs)
    this.timer.unref()
  }

  create(actorId, workspaceId, { name, transport }) {
    text(name, 100)
    if (!['direct', 'livekit'].includes(transport) || (transport === 'livekit' && !this.livekit)) throw new Error('Transport unavailable')
    if (!this.store.authorize(actorId, workspaceId, 'write')) throw new Error('Workspace write required')
    const id = randomUUID()
    this.db.prepare('INSERT INTO workspace_media_rooms VALUES (?, ?, ?, ?)').run(id, workspaceId, name, transport)
    return { id, workspaceId, name, transport }
  }

  roomExists(workspaceId, roomId) {
    return !!this.db.prepare('SELECT 1 FROM workspace_media_rooms WHERE workspace_id = ? AND id = ?').get(workspaceId, roomId)
  }

  list(workspaceId) {
    return this.db.prepare('SELECT id, name, transport FROM workspace_media_rooms WHERE workspace_id = ? ORDER BY name, id')
      .all(workspaceId)
  }

  room(workspaceId, roomId) {
    const row = this.db.prepare('SELECT * FROM workspace_media_rooms WHERE workspace_id = ? AND id = ?').get(workspaceId, roomId)
    if (!row) throw new Error('Room not found')
    return row
  }

  valid(lease) {
    try { return !this.closed && lease.expiresAt > this.now() && lease.valid() === true } catch { return false }
  }

  async join(workspaceId, roomId, { kind, subject, label, valid }) {
    if (this.closed) throw new Error('Admission closed')
    const key = actorKey({ kind, subject })
    text(label, 100)
    if (typeof valid !== 'function' || valid() !== true) throw new Error('Admission denied')
    const room = this.room(workspaceId, roomId)
    // Expired leases do not occupy capacity. Mark tokens for revocation now.
    for (const lease of this.leases.values()) if (!this.valid(lease)) this.drop(lease)
    const peers = [...this.leases.values()].filter(l => l.workspaceId === workspaceId && l.roomId === roomId)
    if (peers.length >= (room.transport === 'direct' ? 2 : 12)) throw new Error('Room full')
    const lease = { leaseId: randomUUID(), peerId: randomUUID(), workspaceId, roomId, key, label,
      valid, expiresAt: this.now() + this.leaseMs, queue: [], transport: room.transport }
    this.leases.set(lease.leaseId, lease)
    try {
      const credentials = room.transport === 'livekit' ? await this.token(lease) : {}
      this.store.recordOperation(workspaceId, kind === 'guest' ? 'room.join.guest' : 'room.join.member', subject, roomId)
      return { leaseId: lease.leaseId, peerId: lease.peerId, expiresAt: lease.expiresAt,
        peers: peers.filter(p => this.valid(p)).map(p => ({ peerId: p.peerId, label: p.label })), ...credentials }
    } catch (error) {
      this.drop(lease)
      await this.kickPending()
      throw error
    }
  }

  async token(lease) {
    const roomName = `workspace-${lease.workspaceId}-${lease.roomId}`
    const token = new AccessToken(this.livekit.apiKey,this.livekit.apiSecret, {
      identity:lease.peerId,name:lease.label,ttl:this.tokenSeconds,
    })
    token.addGrant({room:roomName,roomJoin:true,canSubscribe:true,canPublish:true,
      canPublishSources:[TrackSource.MICROPHONE,TrackSource.SCREEN_SHARE],
      canPublishData:false,canUpdateOwnMetadata:false,roomAdmin:false})
    const livekitToken = await token.toJwt()
    if (!this.valid(lease) || this.leases.get(lease.leaseId) !== lease) throw new Error('Admission denied')
    this.db.prepare(`INSERT INTO workspace_media_tokens VALUES (?, ?, ?, 0)
      ON CONFLICT(identity) DO UPDATE SET expires_at = excluded.expires_at`)
      .run(lease.peerId,roomName,this.now() + this.tokenSeconds * 1000 + 15000)
    return {livekitToken,livekitUrl:this.livekit.url}
  }

  async refresh(workspaceId, roomId, leaseId, actor) {
    const lease = this.lease(workspaceId,roomId,leaseId,actor)
    if (lease.transport !== 'livekit') throw new Error('LiveKit transport required')
    return this.token(lease)
  }

  lease(workspaceId, roomId, leaseId, actor) {
    const lease = this.leases.get(leaseId)
    if (!lease || lease.workspaceId !== workspaceId || lease.roomId !== roomId || lease.key !== actorKey(actor))
      throw new Error('Invalid lease')
    if (!this.valid(lease)) { this.drop(lease); throw new Error('Invalid lease') }
    return lease
  }

  heartbeat(workspaceId, roomId, leaseId, actor) {
    const lease = this.lease(workspaceId, roomId, leaseId, actor)
    lease.expiresAt = this.now() + this.leaseMs
    const peers = [...this.leases.values()]
      .filter(other => other !== lease && other.workspaceId === workspaceId && other.roomId === roomId && this.valid(other))
      .map(other => ({peerId:other.peerId,label:other.label}))
    return { expiresAt: lease.expiresAt, peers }
  }

  // A null message polls the queue. Sender identity is always server supplied.
  signal(workspaceId, roomId, leaseId, actor, message = null) {
    const lease = this.lease(workspaceId, roomId, leaseId, actor)
    if (lease.transport !== 'direct') throw new Error('Direct transport required')
    if (message !== null) {
      if (!message || !['offer', 'answer', 'ice'].includes(message.type)) throw new Error('Invalid signal')
      const target = [...this.leases.values()].find(l => l.peerId === message.to && l.workspaceId === workspaceId && l.roomId === roomId)
      if (!target || target === lease || !this.valid(target)) throw new Error('Invalid signal target')
      let data
      if (message.type === 'offer' || message.type === 'answer') {
        data = text(message.data, 65536)
        // Data channels and other non-media sections are outside this service.
        if (data.split(/\r?\n/).some(line => {
          const media = line.trim().match(/^m\s*=\s*(\S+)/i)
          return (media && !['audio', 'video'].includes(media[1].toLowerCase())) || /^a\s*=\s*sctp/i.test(line.trim())
        })) throw new Error('Media-only SDP required')
      } else {
        if (!message.data || typeof message.data !== 'object' || Array.isArray(message.data)) throw new Error('Invalid ICE')
        const encoded = JSON.stringify(message.data)
        if (encoded.length > 4096) throw new Error('Invalid ICE')
        data = JSON.parse(encoded)
      }
      if (target.queue.length >= 64) throw new Error('Signal queue full')
      target.queue.push({ from: lease.peerId, type: message.type, data })
    }
    return { messages: lease.queue.splice(0).filter(message =>
      [...this.leases.values()].some(peer => peer.peerId === message.from && this.valid(peer))) }
  }

  drop(lease) {
    this.leases.delete(lease.leaseId)
    if (lease.transport === 'livekit')
      this.db.prepare('UPDATE workspace_media_tokens SET revoking = 1 WHERE identity = ?').run(lease.peerId)
  }

  async leave(workspaceId, roomId, leaseId, actor) {
    const lease = this.lease(workspaceId, roomId, leaseId, actor)
    this.drop(lease)
    await this.kickPending()
    return { ok: true }
  }

  async kickPending() {
    if (!this.roomService) return
    if (this.kicking) return this.kicking
    this.kicking = this.reconcileMedia()
    try { await this.kicking } finally { this.kicking = null }
  }

  async reconcileMedia() {
    await this.removePending()
    if (typeof this.roomService.listRooms !== 'function') return
    // LiveKit itself can refresh a token. Reconcile active managed rooms
    // against current leases even after a connector-issued token has expired.
    const known = new Set(this.db.prepare("SELECT id, workspace_id FROM workspace_media_rooms WHERE transport = 'livekit'")
      .all().map(r => `workspace-${r.workspace_id}-${r.id}`))
    if (!known.size) return
    const active = await this.roomService.listRooms()
    for (const room of active) {
      if (!known.has(room.name)) continue
      const participants = await this.roomService.listParticipants(room.name)
      for (const participant of participants) {
        const lease = [...this.leases.values()].find(l => l.peerId === participant.identity &&
          `workspace-${l.workspaceId}-${l.roomId}` === room.name)
        if (!lease || !this.valid(lease)) {
          try { await this.roomService.removeParticipant(room.name,participant.identity) }
          catch { /* The next sweep will check again. */ }
        }
      }
    }
  }

  async removePending() {
    for (const row of this.db.prepare('SELECT * FROM workspace_media_tokens WHERE revoking = 1').all()) {
      let removed = false
      try { await this.roomService.removeParticipant(row.room, row.identity); removed = true }
      catch (error) { removed = error?.code === 'not_found' || error?.status === 404 }
      if (removed && row.expires_at <= this.now())
        this.db.prepare('DELETE FROM workspace_media_tokens WHERE identity = ?').run(row.identity)
    }
  }

  async sweep() {
    for (const lease of this.leases.values()) if (!this.valid(lease)) this.drop(lease)
    await this.kickPending()
  }

  async close() {
    this.closed = true
    clearInterval(this.timer)
    await this.sweep().catch(() => {})
  }
}
