import * as oidc from 'openid-client'
import { randomBytes, createHash } from 'node:crypto'

const random = () => randomBytes(32).toString('base64url')
const digest = value => createHash('sha256').update(value).digest('hex')
const loopback = url => ['127.0.0.1', '[::1]'].includes(url.hostname)

function cookieValue(req, name) {
  const entries = (req.headers.cookie || '').split(';').map(part => part.trim())
    .filter(part => part.startsWith(name + '='))
  if (entries.length !== 1) return undefined
  const value = entries[0].slice(name.length + 1)
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined
}

export async function createWorkspaceAuth({
  publicUrl, issuer, clientId, clientSecret, clientAuthMethod = 'client_secret_basic',
  store, testLoopback = false, tenantClaim = 'tid',
  now = Date.now, sessionTtlMs = 8 * 60 * 60 * 1000, socialPilot = false, requireApproval = false,
}) {
  const base = new URL(publicUrl)
  const provider = new URL(issuer)
  if (base.username || base.password || base.search || base.hash || base.pathname !== '/'
    || provider.username || provider.password || provider.search || provider.hash
    || !clientId || !store || typeof tenantClaim !== 'string' || !tenantClaim.length || tenantClaim.length > 4096
    || !['client_secret_basic', 'client_secret_post'].includes(clientAuthMethod)
    || (clientAuthMethod === 'client_secret_post' && !clientSecret)
    || !Number.isSafeInteger(sessionTtlMs) || sessionTtlMs <= 0) {
    throw new Error('Invalid Workspace authentication configuration')
  }
  const insecure = base.protocol === 'http:' || provider.protocol === 'http:'
  if (base.protocol !== 'https:' && base.protocol !== 'http:'
    || provider.protocol !== 'https:' && provider.protocol !== 'http:'
    || insecure && !(testLoopback && loopback(base) && loopback(provider))) {
    throw new Error('Workspace authentication requires HTTPS')
  }
  const secure = base.protocol === 'https:'
  const sessionCookie = secure ? '__Host-mob-session' : 'mob-test-session'
  const flowCookie = secure ? '__Host-mob-login' : 'mob-test-login'
  const redirectUri = new URL('/auth/callback', base).href
  const execute = [oidc.enableNonRepudiationChecks]
  if (insecure) execute.push(oidc.allowInsecureRequests)
  const authenticateClient = clientAuthMethod === 'client_secret_post' ? oidc.ClientSecretPost : oidc.ClientSecretBasic
  let config
  try {
    config = await oidc.discovery(provider, clientId, undefined,
      clientSecret ? authenticateClient(clientSecret) : oidc.None(), { execute })
    const metadata = config.serverMetadata()
    if (metadata.issuer !== issuer) throw new Error('Issuer mismatch')
    for (const key of ['authorization_endpoint', 'token_endpoint', 'jwks_uri']) {
      const endpoint = new URL(metadata[key])
      if (endpoint.username || endpoint.password || (endpoint.protocol !== 'https:'
        && !(testLoopback && loopback(provider) && loopback(base) && loopback(endpoint) && endpoint.protocol === 'http:'))) {
        throw new Error('Invalid endpoint')
      }
    }
  } catch {
    throw new Error('Workspace identity provider unavailable')
  }

  const flows = new Map()
  const sessions = new Map()
  const flowTtl = 5 * 60 * 1000
  function prune() {
    const time = now()
    for (const [key, value] of flows) if (value.expiresAt <= time) flows.delete(key)
    for (const [key, value] of sessions) if (value.expiresAt <= time) sessions.delete(key)
  }
  function setCookie(res, name, value, maxAge) {
    const cookie = `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`
    const previous = res.getHeader('Set-Cookie') || []
    res.setHeader('Set-Cookie', [...(Array.isArray(previous) ? previous : [previous]), cookie])
  }
  function clearSession(req, res) {
    const value = cookieValue(req, sessionCookie)
    if (value) sessions.delete(digest(value))
    setCookie(res, sessionCookie, '', 0)
  }
  function revoke(principalId) {
    for (const [key, value] of sessions) if (value.principalId === principalId) sessions.delete(key)
  }
  function sessionFor(req) {
    prune()
    const value = cookieValue(req, sessionCookie)
    if (!value) return undefined
    const key = digest(value)
    const session = sessions.get(key)
    if (session && requireApproval && !store.hasWorkspaceApproval(session.evidence)) {
      sessions.delete(key)
      return undefined
    }
    return session
  }
  function principal(req) { return sessionFor(req)?.principalId }
  function evidence(req) {
    const value = sessionFor(req)?.evidence
    return value ? { ...value } : undefined
  }
  function finish(res, status, text) {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(text)
  }
  function redirect(res, location) {
    res.writeHead(303, { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
    res.end()
  }
  async function handle(req, res, url) {
    const path = url.pathname
    if (!['/auth/login', '/auth/callback', '/auth/logout'].includes(path)) return false
    if (path === '/auth/callback') res.setHeader('Referrer-Policy', 'no-referrer')
    prune()
    if ((path === '/auth/callback' && req.method !== 'GET')
      || (path !== '/auth/callback' && req.method !== 'POST')) {
      finish(res, 405, 'Method not allowed')
      return true
    }
    // Require a browser same-origin POST for state-changing endpoints.
    if (path !== '/auth/callback' && req.headers.origin !== base.origin) {
      finish(res, 403, 'Forbidden')
      return true
    }
    let claimedFlow
    let claimedKey
    try {
      if (path === '/auth/login') {
        const old = cookieValue(req, flowCookie)
        if (old) flows.delete(digest(old))
        if (flows.size >= 10000) throw new Error('Too many login attempts')
        const binding = random()
        const verifier = oidc.randomPKCECodeVerifier()
        const state = oidc.randomState()
        const nonce = oidc.randomNonce()
        const challenge = await oidc.calculatePKCECodeChallenge(verifier)
        const destination = oidc.buildAuthorizationUrl(config, {
          redirect_uri: redirectUri, scope: 'openid profile email',
          response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state, nonce,
        })
        flows.set(digest(binding), { verifier, state, nonce, expiresAt: now() + flowTtl })
        setCookie(res, flowCookie, binding, Math.floor(flowTtl / 1000))
        redirect(res, destination.href)
      } else if (path === '/auth/logout') {
        clearSession(req, res)
        const binding = cookieValue(req, flowCookie)
        if (binding) flows.delete(digest(binding))
        setCookie(res, flowCookie, '', 0)
        redirect(res, base.href)
      } else {
        const binding = cookieValue(req, flowCookie)
        const key = binding && digest(binding)
        const flow = key && flows.get(key)
        if (!flow || flow.expiresAt <= now() || flow.pending) throw new Error('Invalid login')
        flow.pending = true
        claimedFlow = flow
        claimedKey = key
        // Never derive the redirect URI from an untrusted Host header.
        const callback = new URL(redirectUri)
        callback.search = url.search
        const tokens = await oidc.authorizationCodeGrant(config, callback, {
          expectedState: flow.state, expectedNonce: flow.nonce, pkceCodeVerifier: flow.verifier,
          idTokenExpected: true,
        })
        // Logout or a new login can invalidate this flow while the provider
        // exchange is in flight. Never create a session for an invalidated flow.
        if (flows.get(key) !== flow || flow.expiresAt <= now()) throw new Error('Invalid login')
        const claims = tokens.claims()
        if (!claims || claims.iss !== issuer || typeof claims.iss !== 'string' || claims.iss.length > 4096
          || typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 4096
          || !(Array.isArray(claims.aud) ? claims.aud.includes(clientId) : claims.aud === clientId)
          || (Array.isArray(claims.aud) && claims.aud.length > 1 && claims.azp !== clientId)) {
          throw new Error('Invalid identity')
        }
        const label = value => typeof value === 'string' && value.length && value.length <= 4096 ? value : null
        const identityEvidence = {
          issuer: claims.iss, subject: claims.sub, tenant: socialPilot ? null : label(claims[tenantClaim]),
          email: label(claims.email), emailVerified: typeof claims.email_verified === 'boolean' ? claims.email_verified : null,
        }
        const account = (!requireApproval || identityEvidence.emailVerified === true) && store.authenticate({
          issuer: claims.iss, subject: claims.sub, name: label(claims.name), email: label(claims.email), requireApproval,
        })
        flows.delete(key)
        setCookie(res, flowCookie, '', 0)
        clearSession(req, res)
        if (!account) {
          redirect(res, new URL('/?waitlist=approval-required',base).href)
          return true
        }
        const session = random()
        sessions.set(digest(session), { principalId: account.id, evidence: identityEvidence, expiresAt: now() + sessionTtlMs })
        setCookie(res, sessionCookie, session, Math.floor(sessionTtlMs / 1000))
        redirect(res, base.href)
      }
    } catch {
      if (claimedFlow && flows.get(claimedKey) === claimedFlow) {
        flows.delete(claimedKey)
        setCookie(res, flowCookie, '', 0)
      }
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'no-referrer' })
      res.end('<!doctype html><html lang="en"><meta charset="utf-8"><title>Workspace sign-in failed</title><main><h1>Workspace sign-in failed</h1><p>The identity provider could not complete sign-in. Try again or contact your workspace owner.</p><a href="/">Return to Workspace</a></main></html>')
    }
    return true
  }
  return { handle, principal, evidence, revoke, authorizationOrigin: new URL(config.serverMetadata().authorization_endpoint).origin }
}
