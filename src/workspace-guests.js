import { createHash, randomBytes, randomUUID } from 'node:crypto'

const digest = value => createHash('sha256').update(value).digest('hex')
const secret = () => randomBytes(32).toString('base64url')
const identifier = value => {
  if (typeof value !== 'string' || !value.length || value.length > 256) throw new Error('Invalid identifier')
  return value
}
const lifetime = value => {
  if (!Number.isSafeInteger(value) || value <= 0 || value > 604800000) throw new Error('Invalid lifetime')
  return value
}
const permissions = new Set(['participate', 'edit'])
const selectionIds = values => {
  if (!Array.isArray(values) || values.length > 100) throw new Error('Invalid selection')
  return [...new Set(values.map(identifier))]
}

// Server-only. Principal IDs must originate from the authenticated boundary.
// roomExists and guestAllowed must consult authoritative workspace policy.
export class WorkspaceGuests {
  constructor(store, { guestAllowed, roomExists }) {
    if (typeof guestAllowed !== 'function' || typeof roomExists !== 'function') throw new Error('Guest policy and room verifier required')
    this.store = store
    this.db = store.db
    this.now = store.now
    this.guestAllowed = guestAllowed
    this.roomExists = roomExists
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS guest_invitations (
        token_hash TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        room_id TEXT NOT NULL, issuer_id TEXT NOT NULL REFERENCES principals(id),
        alias TEXT NOT NULL, permissions TEXT NOT NULL, expires_at INTEGER NOT NULL,
        session_ms INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS guest_sessions (
        id TEXT PRIMARY KEY, proof_hash TEXT NOT NULL UNIQUE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id), room_id TEXT NOT NULL,
        alias TEXT NOT NULL, permissions TEXT NOT NULL, expires_at INTEGER NOT NULL,
        revoked INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS guest_conversions (
        token_hash TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES guest_sessions(id),
        workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        principal_id TEXT NOT NULL REFERENCES principals(id),
        actor_id TEXT NOT NULL REFERENCES principals(id), role TEXT NOT NULL,
        selection TEXT NOT NULL, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0
      );
    `)
  }

  checkRoom(workspaceId, roomId) {
    identifier(workspaceId); identifier(roomId)
    if (!this.guestAllowed(workspaceId) || !this.roomExists(workspaceId, roomId)) throw new Error('Guest access denied')
  }

  invite(actorId, workspaceId, roomId, { alias, permissions: grants = ['participate'], ttlMs = 86400000, sessionMs = 3600000 } = {}) {
    identifier(alias); lifetime(ttlMs); lifetime(sessionMs)
    if (!Array.isArray(grants) || !grants.length || grants.some(p => !permissions.has(p))) throw new Error('Invalid permissions')
    return this.store.transaction(() => {
      this.store.requireOwner(actorId, workspaceId)
      this.checkRoom(workspaceId, roomId)
      const token = secret(), expiresAt = this.now() + ttlMs
      this.db.prepare('INSERT INTO guest_invitations (token_hash, workspace_id, room_id, issuer_id, alias, permissions, expires_at, session_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(digest(token), workspaceId, roomId, actorId, alias, JSON.stringify([...new Set(grants)]), expiresAt, sessionMs)
      this.store.recordOperation(workspaceId, 'guest.invite', actorId, roomId)
      return { token, expiresAt }
    })
  }

  redeem(token) {
    identifier(token)
    return this.store.transaction(() => {
      const row = this.db.prepare('SELECT * FROM guest_invitations WHERE token_hash = ?').get(digest(token))
      if (!row || row.used || row.expires_at <= this.now() || !this.store.authorize(row.issuer_id, row.workspace_id, 'manage')) throw new Error('Invalid guest invitation')
      this.checkRoom(row.workspace_id, row.room_id)
      const id = randomUUID(), proof = secret(), expiresAt = this.now() + row.session_ms
      this.db.prepare('INSERT INTO guest_sessions (id, proof_hash, workspace_id, room_id, alias, permissions, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, digest(proof), row.workspace_id, row.room_id, row.alias, row.permissions, expiresAt)
      this.db.prepare('UPDATE guest_invitations SET used = 1 WHERE token_hash = ?').run(digest(token))
      return { ...this.describe({ ...row, id, expires_at: expiresAt }), proof }
    })
  }

  describe(row) {
    return { sessionId: row.id, workspaceId: row.workspace_id, roomId: row.room_id, alias: row.alias,
      permissions: JSON.parse(row.permissions), expiresAt: row.expires_at }
  }

  resume(proof, workspaceId, roomId) {
    identifier(proof)
    const row = this.db.prepare('SELECT * FROM guest_sessions WHERE proof_hash = ?').get(digest(proof))
    if (!row || row.revoked || row.expires_at <= this.now() || row.workspace_id !== workspaceId || row.room_id !== roomId) throw new Error('Invalid guest session')
    this.checkRoom(workspaceId, roomId)
    return this.describe(row)
  }

  // Guests have no workspace-level read capability, including history.
  authorize(proof, workspaceId, roomId, action) {
    if (!permissions.has(action)) return false
    try { return this.resume(proof, workspaceId, roomId).permissions.includes(action) }
    catch { return false }
  }

  revoke(actorId, workspaceId, sessionId) {
    return this.store.transaction(() => {
      this.store.requireOwner(actorId, workspaceId)
      const result = this.db.prepare('UPDATE guest_sessions SET revoked = 1 WHERE workspace_id = ? AND id = ? AND revoked = 0').run(workspaceId, sessionId)
      if (result.changes) this.store.recordOperation(workspaceId, 'guest.revoke', actorId, sessionId)
    })
  }

  list(actorId, workspaceId) {
    this.store.requireOwner(actorId, workspaceId)
    return this.db.prepare(`SELECT id, room_id AS roomId, alias, expires_at AS expiresAt
      FROM guest_sessions WHERE workspace_id = ? AND revoked = 0 AND expires_at > ?
      ORDER BY expires_at, id`).all(workspaceId, this.now())
  }

  revokeInvitation(actorId, workspaceId, token) {
    return this.store.transaction(() => {
      this.store.requireOwner(actorId, workspaceId)
      const result = this.db.prepare('UPDATE guest_invitations SET used = 1 WHERE workspace_id = ? AND token_hash = ? AND used = 0').run(workspaceId, digest(identifier(token)))
      if (result.changes) this.store.recordOperation(workspaceId, 'guest.revoke-invite', actorId)
    })
  }

  // Approval identifies the intended verified account and exact selected items.
  // Selection IDs are metadata only. No document content is read or copied here.
  approveConversion(actorId, workspaceId, sessionId, principalId, role, selection = []) {
    if (!['viewer', 'editor'].includes(role)) throw new Error('Invalid conversion role')
    const items = selectionIds(selection)
    return this.store.transaction(() => {
      this.store.requireOwner(actorId, workspaceId)
      if (!this.store.getPrincipal(principalId)) throw new Error('Principal required')
      const session = this.db.prepare('SELECT * FROM guest_sessions WHERE id = ? AND workspace_id = ?').get(sessionId, workspaceId)
      if (!session || session.revoked || session.expires_at <= this.now()) throw new Error('Invalid guest session')
      this.checkRoom(workspaceId, session.room_id)
      const token = secret(), expiresAt = Math.min(session.expires_at, this.now() + 300000)
      this.db.prepare('INSERT INTO guest_conversions (token_hash, session_id, workspace_id, principal_id, actor_id, role, selection, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(digest(token), sessionId, workspaceId, principalId, actorId, role, JSON.stringify(items), expiresAt)
      return { token, expiresAt }
    })
  }

  convert(principalId, token) {
    identifier(token)
    return this.store.transaction(() => {
      const row = this.db.prepare('SELECT * FROM guest_conversions WHERE token_hash = ?').get(digest(token))
      if (!row || row.used || row.expires_at <= this.now() || row.principal_id !== principalId ||
        !this.store.authorize(row.actor_id, row.workspace_id, 'manage') || !this.store.getPrincipal(principalId)) throw new Error('Invalid conversion')
      const session = this.db.prepare('SELECT * FROM guest_sessions WHERE id = ?').get(row.session_id)
      if (!session || session.revoked || session.expires_at <= this.now()) throw new Error('Invalid guest session')
      this.checkRoom(row.workspace_id, session.room_id)
      const existing = this.db.prepare('SELECT * FROM memberships WHERE workspace_id = ? AND principal_id = ?').get(row.workspace_id, principalId)
      if (existing?.state === 'active') throw new Error('Already a member')
      if (existing) this.db.prepare("UPDATE memberships SET role = ?, state = 'active' WHERE id = ?").run(row.role, existing.id)
      else this.db.prepare("INSERT INTO memberships VALUES (?, ?, ?, ?, 'active')").run(randomUUID(), row.workspace_id, principalId, row.role)
      this.db.prepare('UPDATE guest_conversions SET used = 1 WHERE token_hash = ?').run(digest(token))
      this.db.prepare('UPDATE guest_sessions SET revoked = 1 WHERE id = ?').run(row.session_id)
      return { membership: this.store.memberships(principalId).find(m => m.workspaceId === row.workspace_id),
        sourceSessionId: row.session_id, approvedSelection: JSON.parse(row.selection) }
    })
  }
}
