import { createHash, randomBytes } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

const secret = () => randomBytes(32).toString('base64url')
const digest = value => createHash('sha256').update(value).digest('hex')
const fail = () => { throw new Error('Invalid or expired workspace approval') }

// Approval data is JSON only. Copy and freeze it before retaining or returning it.
function snapshot(value) {
  const encoded = JSON.stringify(value)
  if (!encoded || Buffer.byteLength(encoded) > 65536) throw new Error('Invalid approval data')
  const freeze = item => {
    if (item && typeof item === 'object') {
      for (const child of Object.values(item)) freeze(child)
      Object.freeze(item)
    }
    return item
  }
  return freeze(JSON.parse(encoded))
}

export function createWorkspaceApprovals({ getActorScope, ttlMs = 120000, maxEntries = 128, now = Date.now } = {}) {
  if (typeof getActorScope !== 'function' || !Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > 600000 ||
    !Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 4096) throw new Error('Invalid approval configuration')
  const codes = new Map()
  const permits = new Map()
  function prune() {
    for (const [key, entry] of codes) if (entry.expiresAt <= now()) codes.delete(key)
    for (const [key, entry] of permits) if (entry.expiresAt <= now()) permits.delete(key)
  }
  function valid(entry) {
    try {
      const current = getActorScope(entry.scope)
      return !!current && isDeepStrictEqual(current, entry.scope) && entry.validate(entry.action, entry.scope) === true
    } catch { return false }
  }
  function propose(actorScope, action, validateClosure) {
    prune()
    if (codes.size + permits.size >= maxEntries || typeof validateClosure !== 'function') throw new Error('Workspace approval unavailable')
    const scope = snapshot(actorScope)
    if (!scope || !['workspaceId', 'roomId'].every(key => typeof scope[key] === 'string' && scope[key]) ||
      !(typeof scope.leaseId === 'string' && scope.leaseId || typeof scope.lease === 'string' && scope.lease))
      throw new Error('Invalid approval scope')
    const entry = { scope, action: snapshot(action), validate: validateClosure, expiresAt: now() + ttlMs }
    if (!valid(entry)) fail()
    const code = secret()
    codes.set(digest(code), entry)
    return code
  }
  function claim(code) {
    prune()
    if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(code)) fail()
    const key = digest(code)
    const entry = codes.get(key)
    codes.delete(key)
    if (!entry || !valid(entry)) fail()
    const permit = secret()
    permits.set(digest(permit), { ...entry, consumed: false })
    return Object.freeze({ action: entry.action, scope: entry.scope, permit })
  }
  function lookup(permit) {
    prune()
    if (typeof permit !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(permit)) fail()
    const key = digest(permit)
    const entry = permits.get(key)
    if (!entry || !valid(entry)) {
      permits.delete(key)
      fail()
    }
    return entry
  }
  function consume(permit, worker) {
    if (!['hermes', 'codex'].includes(worker)) throw new Error('Invalid local worker')
    const entry = lookup(permit)
    if (entry.consumed) fail()
    entry.consumed = true
    entry.worker = worker
    return Object.freeze({ action: entry.action, scope: entry.scope, worker })
  }
  function check(permit) {
    const entry = lookup(permit)
    if (!entry.consumed) fail()
    return true
  }
  function release(permit) {
    if (typeof permit === 'string') permits.delete(digest(permit))
  }
  return { propose, claim, consume, check, release }
}
