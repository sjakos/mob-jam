import { DatabaseSync } from 'node:sqlite'
import { randomBytes, randomUUID, createHash } from 'node:crypto'

const roles = new Set(['owner', 'editor', 'viewer'])
const grants = {
  owner: new Set(['read', 'write', 'manage']),
  editor: new Set(['read', 'write']),
  viewer: new Set(['read']),
}
const token = () => randomBytes(32).toString('base64url')
const hash = value => createHash('sha256').update(value).digest('hex')
const waitlistEmail = value => {
  if (typeof value !== 'string') return null
  const email = value.trim().toLowerCase()
  return email.length <= 254 && /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email) ? email : null
}
const required = value => {
  if (typeof value !== 'string' || !value.length || value.length > 4096) throw new Error('Invalid value')
  return value
}
const checkRole = role => {
  if (!roles.has(role)) throw new Error('Invalid role')
  return role
}

// This service is server-only. Identity inputs and control proofs must come
// exclusively from the validated OIDC boundary.
export class WorkspaceStore {
  constructor(path, { now = Date.now } = {}) {
    this.now = now
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;')
    this.transaction(() => {
      const version = this.db.prepare('PRAGMA user_version').get().user_version
      if (version > 1) throw new Error('Unsupported workspace database version')
      if (version === 0) this.db.exec(`
        CREATE TABLE principals (id TEXT PRIMARY KEY, name TEXT, email TEXT);
        CREATE TABLE identities (
          issuer TEXT NOT NULL, subject TEXT NOT NULL,
          principal_id TEXT NOT NULL REFERENCES principals(id),
          PRIMARY KEY (issuer, subject)
        );
        CREATE TABLE workspaces (
          id TEXT PRIMARY KEY, name TEXT NOT NULL,
          bootstrap_principal TEXT REFERENCES principals(id),
          bootstrap_key TEXT,
          UNIQUE (bootstrap_principal, bootstrap_key)
        );
        CREATE TABLE memberships (
          id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
          principal_id TEXT NOT NULL REFERENCES principals(id),
          role TEXT NOT NULL CHECK(role IN ('owner','editor','viewer')),
          state TEXT NOT NULL CHECK(state IN ('active','removed')),
          UNIQUE(workspace_id, principal_id)
        );
        CREATE TABLE invitations (
          token_hash TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
          role TEXT NOT NULL CHECK(role IN ('owner','editor','viewer')),
          issuer_id TEXT NOT NULL REFERENCES principals(id),
          target_id TEXT REFERENCES principals(id), expires_at INTEGER NOT NULL,
          used INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE control_proofs (
          token_hash TEXT PRIMARY KEY, issuer TEXT NOT NULL, subject TEXT NOT NULL,
          expires_at INTEGER NOT NULL
        );
        PRAGMA user_version = 1;
      `)
      this.db.exec(`CREATE TABLE IF NOT EXISTS workspace_operations_audit (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        action TEXT NOT NULL, at INTEGER NOT NULL, actor_id TEXT, target_id TEXT
      );
      CREATE INDEX IF NOT EXISTS workspace_operations_audit_scope ON workspace_operations_audit(workspace_id, at);
      CREATE TABLE IF NOT EXISTS workspace_sso_disabled (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        principal_id TEXT NOT NULL REFERENCES principals(id),
        PRIMARY KEY(workspace_id, principal_id)
      );
      CREATE TABLE IF NOT EXISTS workspace_waitlist (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL CHECK(status IN ('pending','approved','revoked')),
        requested_at INTEGER NOT NULL,
        reviewed_at INTEGER,
        issuer TEXT,
        subject TEXT
      );`)
    })
  }

  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  close() { this.db.close() }

  configureIdentityMode({socialPilot, issuer, clientId}) {
    this.transaction(() => {
      this.db.exec(`CREATE TABLE IF NOT EXISTS workspace_identity_mode (
        id INTEGER PRIMARY KEY CHECK(id = 1), mode TEXT NOT NULL CHECK(mode IN ('oidc','social-pilot')),
        issuer TEXT, client_id TEXT
      )`)
      const configured = this.db.prepare('SELECT mode, issuer, client_id FROM workspace_identity_mode WHERE id = 1').get()
      if (configured?.mode === 'social-pilot') {
        if (!socialPilot || configured.issuer !== issuer || configured.client_id !== clientId)
          throw new Error('Workspace database is bound to its social pilot issuer and client')
        return
      }
      if (socialPilot) {
        if (configured || this.db.prepare('SELECT 1 FROM principals LIMIT 1').get())
          throw new Error('Social pilot requires a fresh Workspace database')
        this.db.prepare("INSERT INTO workspace_identity_mode VALUES (1, 'social-pilot', ?, ?)").run(issuer, clientId)
      } else if (!configured) {
        this.db.exec("INSERT INTO workspace_identity_mode VALUES (1, 'oidc', NULL, NULL)")
      }
    })
  }

  recordOperation(workspaceId, action, actorId, targetId = null) {
    this.db.prepare('INSERT INTO workspace_operations_audit VALUES (?, ?, ?, ?, ?)')
      .run(workspaceId, action, this.now(), actorId, targetId)
  }

  recentOperations(actorId, workspaceId) {
    this.requireOwner(actorId, workspaceId)
    return this.db.prepare(`SELECT action, at, actor_id, target_id FROM workspace_operations_audit
      WHERE workspace_id = ? ORDER BY at DESC, rowid DESC LIMIT 100`).all(workspaceId)
  }

  requestWorkspaceAccess(value) {
    const email = waitlistEmail(value)
    if (!email) return false
    return this.transaction(() => {
      if (this.db.prepare('SELECT 1 FROM workspace_waitlist WHERE email = ?').get(email)) return true
      if (this.db.prepare("SELECT COUNT(*) AS total FROM workspace_waitlist WHERE status = 'pending'").get().total >= 2000)
        return false
      this.db.prepare("INSERT INTO workspace_waitlist (id,email,status,requested_at) VALUES (?,?,'pending',?)")
        .run(randomUUID(),email,this.now())
      return true
    })
  }

  listWaitlist() {
    return this.db.prepare('SELECT id,email,status,requested_at,reviewed_at FROM workspace_waitlist ORDER BY requested_at DESC').all()
  }

  reviewWorkspaceAccess(id, status) {
    if (!['approved','revoked'].includes(status)) throw new Error('Invalid waitlist decision')
    const result = this.db.prepare('UPDATE workspace_waitlist SET status = ?, reviewed_at = ? WHERE id = ?')
      .run(status,this.now(),required(id))
    return result.changes === 1
  }

  hasWorkspaceApproval({issuer,subject,email}) {
    return !!this.db.prepare(`SELECT 1 FROM workspace_waitlist
      WHERE email = ? AND status = 'approved' AND issuer = ? AND subject = ?`)
      .get(waitlistEmail(email),issuer,subject)
  }

  authenticate({ issuer, subject, name = null, email = null, requireApproval = false }) {
    required(issuer); required(subject)
    if (name !== null) required(name)
    if (email !== null) required(email)
    return this.transaction(() => {
      if (requireApproval) {
        const approval = this.db.prepare("SELECT issuer,subject FROM workspace_waitlist WHERE email = ? AND status = 'approved'")
          .get(waitlistEmail(email))
        if (!approval || (approval.issuer !== null && (approval.issuer !== issuer || approval.subject !== subject))) return null
        if (approval.issuer === null)
          this.db.prepare('UPDATE workspace_waitlist SET issuer = ?, subject = ? WHERE email = ?')
            .run(issuer,subject,waitlistEmail(email))
      }
      let identity = this.db.prepare('SELECT principal_id FROM identities WHERE issuer = ? AND subject = ?').get(issuer, subject)
      if (!identity) {
        const id = randomUUID()
        this.db.prepare('INSERT INTO principals VALUES (?, ?, ?)').run(id, name, email)
        this.db.prepare('INSERT INTO identities VALUES (?, ?, ?)').run(issuer, subject, id)
        identity = { principal_id: id }
      } else {
        this.db.prepare('UPDATE principals SET name = ?, email = ? WHERE id = ?').run(name, email, identity.principal_id)
      }
      return this.getPrincipal(identity.principal_id)
    })
  }

  getPrincipal(id) {
    const row = this.db.prepare('SELECT id, name, email FROM principals WHERE id = ?').get(id)
    return row ? { ...row } : null
  }

  memberships(id) {
    return this.db.prepare(`SELECT m.id AS membershipId, m.workspace_id AS workspaceId,
      m.principal_id AS principalId, m.role, m.state, w.name
      FROM memberships m JOIN workspaces w ON w.id = m.workspace_id
      WHERE m.principal_id = ? AND m.state = 'active' ORDER BY w.name, w.id`).all(id).map(row => ({ ...row }))
  }

  listMembers(actorId, workspaceId) {
    this.requireOwner(actorId, workspaceId)
    return this.db.prepare(`SELECT m.principal_id AS principalId, p.name, m.role, m.state
      FROM memberships m JOIN principals p ON p.id = m.principal_id
      WHERE m.workspace_id = ? AND m.state = 'active' ORDER BY p.name, p.id`).all(workspaceId)
  }

  authorize(principalId, workspaceId, action) {
    const row = this.db.prepare(`SELECT role FROM memberships m
      WHERE m.principal_id = ? AND m.workspace_id = ? AND m.state = 'active'
      AND NOT EXISTS (SELECT 1 FROM workspace_sso_disabled d
        WHERE d.workspace_id = m.workspace_id AND d.principal_id = m.principal_id)`).get(principalId, workspaceId)
    return !!row && !!grants[row.role]?.has(action)
  }

  requireOwner(principalId, workspaceId) {
    if (!this.authorize(principalId, workspaceId, 'manage')) throw new Error('Owner required')
  }

  createWorkspace(principalId, name) {
    required(name)
    return this.transaction(() => this.insertWorkspace(principalId, name))
  }

  bootstrapWorkspace(principalId, key, name) {
    required(key); required(name)
    return this.transaction(() => {
      const existing = this.db.prepare('SELECT id, name FROM workspaces WHERE bootstrap_principal = ? AND bootstrap_key = ?').get(principalId, key)
      return existing ? { ...existing } : this.insertWorkspace(principalId, name, key)
    })
  }

  insertWorkspace(principalId, name, key = null) {
    if (!this.getPrincipal(principalId)) throw new Error('Principal required')
    const id = randomUUID()
    this.db.prepare('INSERT INTO workspaces VALUES (?, ?, ?, ?)').run(id, name, key === null ? null : principalId, key)
    this.db.prepare("INSERT INTO memberships VALUES (?, ?, ?, 'owner', 'active')").run(randomUUID(), id, principalId)
    this.recordOperation(id, 'workspace.create', principalId)
    return { id, name }
  }

  invite(actorId, workspaceId, role, { targetId = null, ttlMs = 86400000 } = {}) {
    checkRole(role)
    if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0 || ttlMs > 604800000) throw new Error('Invalid invitation lifetime')
    return this.transaction(() => {
      this.requireOwner(actorId, workspaceId)
      if (targetId !== null && !this.getPrincipal(targetId)) throw new Error('Principal required')
      const value = token()
      const expiresAt = this.now() + ttlMs
      this.db.prepare('INSERT INTO invitations (token_hash, workspace_id, role, issuer_id, target_id, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(hash(value), workspaceId, role, actorId, targetId, expiresAt)
      this.recordOperation(workspaceId, 'member.invite', actorId, targetId)
      return { token: value, expiresAt }
    })
  }

  acceptInvitation(principalId, value) {
    required(value)
    return this.transaction(() => {
      if (!this.getPrincipal(principalId)) throw new Error('Principal required')
      const invite = this.db.prepare('SELECT * FROM invitations WHERE token_hash = ?').get(hash(value))
      if (!invite || invite.used || invite.expires_at <= this.now() || (invite.target_id !== null && invite.target_id !== principalId)
        || !this.authorize(invite.issuer_id, invite.workspace_id, 'manage')) throw new Error('Invalid invitation')
      if (invite.role === 'owner') this.requireEligibleOwner(invite.workspace_id, principalId)
      const existing = this.db.prepare('SELECT id, state FROM memberships WHERE workspace_id = ? AND principal_id = ?').get(invite.workspace_id, principalId)
      if (existing?.state === 'active') throw new Error('Already a member')
      if (existing) this.db.prepare("UPDATE memberships SET role = ?, state = 'active' WHERE id = ?").run(invite.role, existing.id)
      else this.db.prepare("INSERT INTO memberships VALUES (?, ?, ?, ?, 'active')").run(randomUUID(), invite.workspace_id, principalId, invite.role)
      this.db.prepare('UPDATE invitations SET used = 1 WHERE token_hash = ?').run(hash(value))
      this.recordOperation(invite.workspace_id, 'member.accept', principalId)
      return this.memberships(principalId).find(m => m.workspaceId === invite.workspace_id)
    })
  }

  revokeInvitation(actorId, workspaceId, value) {
    required(value)
    this.transaction(() => {
      this.requireOwner(actorId, workspaceId)
      const result = this.db.prepare('UPDATE invitations SET used = 1 WHERE workspace_id = ? AND token_hash = ? AND used = 0')
        .run(workspaceId, hash(value))
      if (result.changes) this.recordOperation(workspaceId, 'member.revoke-invite', actorId)
    })
  }

  member(workspaceId, principalId) {
    const row = this.db.prepare("SELECT id, role FROM memberships WHERE workspace_id = ? AND principal_id = ? AND state = 'active'").get(workspaceId, principalId)
    if (!row) throw new Error('Active membership required')
    return row
  }

  ensureOtherOwner(workspaceId, principalId) {
    const count = this.db.prepare(`SELECT count(*) AS n FROM memberships m
      WHERE m.workspace_id = ? AND m.principal_id <> ? AND m.role = 'owner' AND m.state = 'active'
      AND NOT EXISTS (SELECT 1 FROM workspace_sso_disabled d
        WHERE d.workspace_id = m.workspace_id AND d.principal_id = m.principal_id)`).get(workspaceId, principalId).n
    if (!count) throw new Error('Last owner must transfer ownership first')
  }

  requireEligibleOwner(workspaceId, principalId) {
    if (this.db.prepare('SELECT 1 FROM workspace_sso_disabled WHERE workspace_id = ? AND principal_id = ?')
      .get(workspaceId, principalId)) throw new Error('Enable the member before granting ownership')
  }

  setRole(actorId, workspaceId, principalId, role) {
    checkRole(role)
    return this.transaction(() => {
      this.requireOwner(actorId, workspaceId)
      const member = this.member(workspaceId, principalId)
      if (role === 'owner') this.requireEligibleOwner(workspaceId, principalId)
      if (member.role === 'owner' && role !== 'owner') this.ensureOtherOwner(workspaceId, principalId)
      this.db.prepare('UPDATE memberships SET role = ? WHERE id = ?').run(role, member.id)
      this.recordOperation(workspaceId, 'member.role', actorId, principalId)
      if (member.role === 'owner' && role !== 'owner') this.revokeIssuedInvitations(workspaceId, principalId)
    })
  }

  removeMember(actorId, workspaceId, principalId) {
    return this.transaction(() => {
      this.requireOwner(actorId, workspaceId)
      const member = this.member(workspaceId, principalId)
      if (member.role === 'owner') this.ensureOtherOwner(workspaceId, principalId)
      this.db.prepare("UPDATE memberships SET state = 'removed' WHERE id = ?").run(member.id)
      this.recordOperation(workspaceId, 'member.remove', actorId, principalId)
      // Existing bearer invitations could otherwise let a removed member return.
      this.db.prepare('UPDATE invitations SET used = 1 WHERE workspace_id = ?').run(workspaceId)
    })
  }

  transferOwnership(actorId, workspaceId, principalId) {
    if (actorId === principalId) throw new Error('Different member required')
    return this.transaction(() => {
      this.requireOwner(actorId, workspaceId)
      const target = this.member(workspaceId, principalId)
      this.requireEligibleOwner(workspaceId, principalId)
      const source = this.member(workspaceId, actorId)
      const update = this.db.prepare('UPDATE memberships SET role = ? WHERE id = ?')
      update.run('owner', target.id)
      update.run('editor', source.id)
      this.recordOperation(workspaceId, 'member.transfer', actorId, principalId)
      this.revokeIssuedInvitations(workspaceId, actorId)
    })
  }

  revokeIssuedInvitations(workspaceId, principalId) {
    this.db.prepare('UPDATE invitations SET used = 1 WHERE workspace_id = ? AND issuer_id = ?')
      .run(workspaceId, principalId)
  }

  // Called only after an independently validated fresh OIDC authentication.
  issueControlProof({ issuer, subject }) {
    required(issuer); required(subject)
    const value = token()
    this.db.prepare('INSERT INTO control_proofs VALUES (?, ?, ?, ?)').run(hash(value), issuer, subject, this.now() + 300000)
    return value
  }

  linkIdentity(primaryProof, secondaryProof) {
    required(primaryProof); required(secondaryProof)
    if (primaryProof === secondaryProof) throw new Error('Two proofs required')
    return this.transaction(() => {
      const lookup = this.db.prepare('SELECT * FROM control_proofs WHERE token_hash = ?')
      const a = lookup.get(hash(primaryProof))
      const b = lookup.get(hash(secondaryProof))
      if (!a || !b || a.expires_at <= this.now() || b.expires_at <= this.now() || (a.issuer === b.issuer && a.subject === b.subject)) throw new Error('Invalid control proofs')
      const find = this.db.prepare('SELECT principal_id FROM identities WHERE issuer = ? AND subject = ?')
      const primary = find.get(a.issuer, a.subject)
      if (!primary) throw new Error('Primary account required')
      const secondary = find.get(b.issuer, b.subject)
      if (secondary && secondary.principal_id !== primary.principal_id) {
        const id = secondary.principal_id
        const memberships = this.db.prepare('SELECT 1 FROM memberships WHERE principal_id = ? LIMIT 1').get(id)
        const count = this.db.prepare('SELECT count(*) AS n FROM identities WHERE principal_id = ?').get(id).n
        if (memberships || count !== 1) throw new Error('Secondary account has existing access or links')
        this.db.prepare('UPDATE identities SET principal_id = ? WHERE issuer = ? AND subject = ?').run(primary.principal_id, b.issuer, b.subject)
        this.db.prepare('DELETE FROM principals WHERE id = ?').run(id)
      } else if (!secondary) {
        this.db.prepare('INSERT INTO identities VALUES (?, ?, ?)').run(b.issuer, b.subject, primary.principal_id)
      }
      const del = this.db.prepare('DELETE FROM control_proofs WHERE token_hash = ?')
      del.run(hash(primaryProof)); del.run(hash(secondaryProof))
      return this.getPrincipal(primary.principal_id)
    })
  }
}
