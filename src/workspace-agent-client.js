import { randomUUID } from 'node:crypto'

function endpoint(value, testLoopback) {
  const url = new URL(value)
  const local = ['127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
      !(url.protocol === 'https:' || (testLoopback === true && local && url.protocol === 'http:'))) {
    throw new Error('Invalid workspace origin')
  }
  return url.origin
}

export function createWorkspaceAgentClient({ workspaceUrl, run, testLoopback = false,
  fetchImpl = fetch, pollMs = 1000 } = {}) {
  const origin = endpoint(workspaceUrl, testLoopback)
  if (typeof run !== 'function' || !Number.isSafeInteger(pollMs) || pollMs < 10) throw new Error('Invalid client configuration')
  const reviews = new Map()
  const active = new Map()
  let closed = false

  async function post(operation, body, signal) {
    const response = await fetchImpl(origin + '/api/agent-claims/' + operation, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body), redirect: 'error', credentials: 'omit',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
    })
    if (!response.ok || response.redirected) throw new Error('Workspace approval unavailable')
    return response.json()
  }
  async function release(permit) {
    try { await post('release', { permit }) } catch { /* Expiry also invalidates the permit. */ }
  }
  async function claim(code) {
    if (closed || typeof code !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(code)) throw new Error('Invalid approval code')
    if (reviews.size >= 32) throw new Error('Too many pending reviews')
    const { action, scope, permit } = await post('claim', { code })
    if (!action || !scope || typeof permit !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(permit)) {
      if (typeof permit === 'string') await release(permit)
      throw new Error('Invalid workspace approval')
    }
    if (closed) { await release(permit); throw new Error('Client closed') }
    const reviewId = randomUUID()
    reviews.set(reviewId, { action, scope, permit })
    return structuredClone({ reviewId, action, scope })
  }

  async function approve(reviewId, worker) {
    if (!['hermes', 'codex'].includes(worker)) throw new Error('Invalid local worker')
    const entry = reviews.get(reviewId)
    if (closed || !entry) throw new Error('Invalid or expired local review')
    reviews.delete(reviewId)
    const controller = new AbortController()
    active.set(reviewId, controller)
    let timer
    let checking = false
    try {
      const consumed = await post('consume', { permit: entry.permit, worker }, controller.signal)
      if (JSON.stringify(consumed.action) !== JSON.stringify(entry.action) ||
          JSON.stringify(consumed.scope) !== JSON.stringify(entry.scope) || consumed.worker !== worker) {
        throw new Error('Workspace approval changed')
      }
      controller.signal.throwIfAborted()
      const check = async () => {
        if (checking || controller.signal.aborted) return
        checking = true
        try {
          const result = await post('check', { permit: entry.permit }, controller.signal)
          if (result !== true && result?.active !== true) throw new Error('Approval revoked')
        } catch { controller.abort(new Error('Workspace approval revoked or unavailable')) }
        finally { checking = false }
      }
      timer = setInterval(check, pollMs)
      const aborted = new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true }))
      return await Promise.race([Promise.resolve().then(() => {
        controller.signal.throwIfAborted()
        return run({ action: structuredClone(entry.action), worker, signal: controller.signal })
      }), aborted])
    } finally {
      clearInterval(timer)
      controller.abort()
      active.delete(reviewId)
      await release(entry.permit)
    }
  }
  async function cancel(reviewId) {
    const entry = reviews.get(reviewId)
    if (entry) {
      reviews.delete(reviewId)
      await release(entry.permit)
    }
    active.get(reviewId)?.abort(new Error('Cancelled locally'))
    return { ok: true }
  }
  async function close() {
    closed = true
    for (const controller of active.values()) controller.abort(new Error('Host closed'))
    const pending = [...reviews.values()]
    reviews.clear()
    await Promise.all(pending.map(entry => release(entry.permit)))
  }
  return { claim, approve, cancel, close }
}
