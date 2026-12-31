// Server-only policy. Evidence must come from the validated OIDC session.
import { randomUUID } from 'node:crypto'

function policyValue(input, testLoopback) {
  if (!input || typeof input !== 'object') throw new Error('Invalid SSO policy')
  const { issuer, tenant, domains = [], jit = false, allowGuests = false } = input
  let url
  try { url = new URL(issuer) } catch { throw new Error('Invalid issuer') }
  const localTestIssuer = testLoopback === true && url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname)
  if (typeof issuer !== 'string' || (url.protocol !== 'https:' && !localTestIssuer) || url.username || url.password || url.search || url.hash
    || typeof tenant !== 'string' || !tenant.trim() || tenant.length > 256
    || typeof jit !== 'boolean' || typeof allowGuests !== 'boolean' || !Array.isArray(domains) || domains.length > 100) {
    throw new Error('Invalid SSO policy')
  }
  const normalized = domains.map(domain => {
    if (typeof domain !== 'string') throw new Error('Invalid domain')
    const value = domain.toLowerCase()
    if (value.length > 253 || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value)) throw new Error('Invalid domain')
    return value
  })
  if (jit && !normalized.length) throw new Error('JIT requires verified domains')
  return { issuer, tenant, domains: [...new Set(normalized)].sort(), jit, allowGuests }
}

export class WorkspaceSso {
  constructor(store, { testLoopback = false } = {}) {
    this.store = store
    this.testLoopback = testLoopback
    this.db = store.db
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workspace_sso (
        workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id),
        active TEXT, staged TEXT, previous TEXT, has_previous INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS workspace_sso_audit (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        actor_id TEXT REFERENCES principals(id), action TEXT NOT NULL, at INTEGER NOT NULL, detail TEXT NOT NULL
      );
    `)
  }

  row(id) {
    return this.db.prepare('SELECT * FROM workspace_sso WHERE workspace_id = ?').get(id)
  }

  record(workspaceId, actorId, action, detail = {}) {
    this.db.prepare('INSERT INTO workspace_sso_audit VALUES (?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), workspaceId, actorId, action, this.store.now(), JSON.stringify(detail))
  }

  getPolicy(actorId, workspaceId) {
    this.store.requireOwner(actorId, workspaceId)
    const row = this.row(workspaceId)
    return {
      active: row?.active ? JSON.parse(row.active) : null,
      staged: row?.staged ? JSON.parse(row.staged) : null,
      canRollback: !!row?.has_previous,
    }
  }

  stagePolicy(actorId, workspaceId, input) {
    const policy = policyValue(input, this.testLoopback)
    return this.store.transaction(() => {
      this.store.requireOwner(actorId, workspaceId)
      this.db.prepare(`INSERT INTO workspace_sso (workspace_id, staged) VALUES (?, ?)
        ON CONFLICT(workspace_id) DO UPDATE SET staged = excluded.staged`).run(workspaceId, JSON.stringify(policy))
      this.record(workspaceId, actorId, 'stage', policy)
      return policy
    })
  }

  enforce(actorId, workspaceId) {
    return this.store.transaction(() => {
      this.store.requireOwner(actorId, workspaceId)
      const row = this.row(workspaceId)
      if (!row?.staged) throw new Error('Staged policy required')
      this.db.prepare(`UPDATE workspace_sso SET previous = active, has_previous = 1, active = staged, staged = NULL
        WHERE workspace_id = ?`).run(workspaceId)
      this.record(workspaceId, actorId, 'enforce', JSON.parse(row.staged))
    })
  }

  rollback(actorId, workspaceId) {
    return this.store.transaction(() => {
      this.store.requireOwner(actorId, workspaceId)
      const row = this.row(workspaceId)
      if (!row?.has_previous) throw new Error('Previous policy required')
      this.db.prepare(`UPDATE workspace_sso SET active = previous, previous = NULL, has_previous = 0, staged = NULL
        WHERE workspace_id = ?`).run(workspaceId)
      this.record(workspaceId, actorId, 'rollback', row.previous ? JSON.parse(row.previous) : null)
    })
  }

  setPrincipalDisabled(actorId, workspaceId, principalId, disabled) {
    if (typeof disabled !== 'boolean') throw new Error('Invalid disabled state')
    return this.store.transaction(() => {
      this.store.requireOwner(actorId, workspaceId)
      const member = this.store.member(workspaceId, principalId)
      if (disabled && member.role === 'owner') throw new Error('Transfer ownership before disabling an owner')
      if (disabled) this.db.prepare('INSERT OR IGNORE INTO workspace_sso_disabled VALUES (?, ?)').run(workspaceId, principalId)
      else this.db.prepare('DELETE FROM workspace_sso_disabled WHERE workspace_id = ? AND principal_id = ?').run(workspaceId, principalId)
      this.record(workspaceId, actorId, disabled ? 'disable' : 'enable', { principalId })
    })
  }

  guestAllowed(workspaceId) {
    const active = this.row(workspaceId)?.active
    return !!active && JSON.parse(active).allowGuests === true
  }

  authorizeMember(workspaceId, principalId, evidence) {
    const check = () => {
      if (this.db.prepare('SELECT 1 FROM workspace_sso_disabled WHERE workspace_id = ? AND principal_id = ?').get(workspaceId, principalId)) return false
      const identity = evidence && this.db.prepare('SELECT 1 FROM identities WHERE issuer = ? AND subject = ? AND principal_id = ?')
        .get(typeof evidence.issuer === 'string' ? evidence.issuer : '', typeof evidence.subject === 'string' ? evidence.subject : '', principalId)
      if (!identity) return false
      const active = this.row(workspaceId)?.active
      const policy = active ? JSON.parse(active) : null
      if (policy && (evidence.issuer !== policy.issuer || evidence.tenant !== policy.tenant)) return false
      const member = this.db.prepare('SELECT state FROM memberships WHERE workspace_id = ? AND principal_id = ?').get(workspaceId, principalId)
      if (member) return member.state === 'active'
      if (!policy?.jit || evidence.emailVerified !== true || typeof evidence.email !== 'string') return false
      const match = /^[^\s@]+@([^\s@]+)$/.exec(evidence.email)
      if (!match || !policy.domains.includes(match[1].toLowerCase())) return false
      this.db.prepare("INSERT INTO memberships VALUES (?, ?, ?, 'viewer', 'active')").run(randomUUID(), workspaceId, principalId)
      this.record(workspaceId, principalId, 'jit-viewer')
      return true
    }
    return this.db.isTransaction ? check() : this.store.transaction(check)
  }

  audit(actorId, workspaceId) {
    this.store.requireOwner(actorId, workspaceId)
    return this.db.prepare('SELECT * FROM workspace_sso_audit WHERE workspace_id = ? ORDER BY rowid').all(workspaceId)
      .map(row => ({ ...row, detail: JSON.parse(row.detail) }))
  }

  disabledMembers(actorId, workspaceId) {
    this.store.requireOwner(actorId, workspaceId)
    const rows = this.db.prepare('SELECT principal_id FROM workspace_sso_disabled WHERE workspace_id = ?').all(workspaceId)
    return new Set(rows.map(row => row.principal_id))
  }
}
