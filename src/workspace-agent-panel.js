import { gatewayHeaders } from './gateway-headers.js'

async function bridgeRequest(operation, body) {
  const token = document.querySelector('#bridge-token')?.value
  const status = document.querySelector('#bridge-status')?.textContent
  const target = new URL(document.querySelector('#bridge-url')?.value || location.origin)
  if (!token || status !== 'Bridge connected' || target.protocol !== 'http:' ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) || target.username || target.password) {
    throw new Error('Local bridge unavailable')
  }
  const response = await fetch(new URL('/api/workspace-agent/' + operation, target), {
    method: 'POST', headers: gatewayHeaders(token), body: JSON.stringify(body),
    redirect: 'error', credentials: 'omit', keepalive: operation === 'cancel',
  })
  if (!response.ok) throw new Error('Local bridge unavailable')
  return response.json()
}

// Approval data stays in this panel.
export function mountWorkspaceAgent(container, { request } = {}) {
  request ??= bridgeRequest
  container.classList.add('workspace-agent-panel')
  container.innerHTML = `
    <section class="stack">
      <h3>Workspace agent</h3>
      <form data-claim class="stack">
        <label>Approval transfer code <input name="code" autocomplete="off" spellcheck="false" required maxlength="43"></label>
        <button type="submit">Review action</button>
      </form>
      <section data-review hidden class="stack">
        <h4>Review the exact action and scope</h4>
        <pre data-action></pre><pre data-scope></pre>
        <label>Local worker <select data-worker disabled><option value="">Choose a worker</option>
          <option value="hermes">Hermes</option><option value="codex">Codex</option></select></label>
        <div class="row"><button data-approve disabled>Approve and run</button><button data-cancel>Cancel</button></div>
      </section>
      <p data-status role="status"></p><pre data-result hidden></pre>
    </section>`
  const find = selector => container.querySelector(selector)
  const form = find('[data-claim]'), code = form.elements.code
  const review = find('[data-review]'), worker = find('[data-worker]')
  const approve = find('[data-approve]'), cancel = find('[data-cancel]')
  const status = find('[data-status]'), result = find('[data-result]')
  let reviewId, generation = 0, running = false
  const reset = () => {
    reviewId = undefined
    review.hidden = true
    worker.value = ''
    worker.disabled = true
    approve.disabled = true
    find('[data-action]').textContent = ''
    find('[data-scope]').textContent = ''
  }
  worker.onchange = () => { approve.disabled = running || !worker.value || !reviewId }
  form.onsubmit = async event => {
    event.preventDefault()
    if (reviewId || running) return
    const current = ++generation
    const transfer = code.value.trim()
    code.value = ''
    form.querySelector('button').disabled = true
    result.hidden = true
    result.textContent = ''
    try {
      const reply = await request('claim', { code: transfer })
      if (generation !== current) { await request('cancel', { reviewId: reply.reviewId }); return }
      reviewId = reply.reviewId
      find('[data-action]').textContent = JSON.stringify(reply.action, null, 2)
      find('[data-scope]').textContent = JSON.stringify(reply.scope, null, 2)
      worker.disabled = false
      review.hidden = false
      status.textContent = 'Select a local worker to approve this action.'
    } catch { status.textContent = 'Could not review this approval.' }
    finally { form.querySelector('button').disabled = false }
  }
  approve.onclick = async () => {
    if (!reviewId || !worker.value || running) return
    const id = reviewId, chosen = worker.value, current = generation
    running = true
    approve.disabled = true
    worker.disabled = true
    status.textContent = 'Running locally…'
    try {
      const output = await request('approve', { reviewId: id, worker: chosen })
      if (generation !== current) return
      result.textContent = typeof output === 'string' ? output : JSON.stringify(output, null, 2)
      result.hidden = false
      status.textContent = 'Finished. Result is private to this panel.'
    } catch {
      if (generation === current) status.textContent = 'Run stopped or approval unavailable.'
    } finally {
      running = false
      worker.disabled = false
      if (generation === current) reset()
    }
  }
  const cancelReview = async () => {
    const id = reviewId
    generation++
    reset()
    status.textContent = 'Cancelled locally.'
    if (id) {
      try { await request('cancel', { reviewId: id }) }
      catch { status.textContent = 'Cancellation could not be confirmed.' }
    }
  }
  cancel.onclick = cancelReview
  function deactivate() {
    code.value = ''
    result.textContent = ''
    result.hidden = true
    void cancelReview()
  }
  const events = ['pagehide','mob:bridge-stopping']
  for (const event of events) window.addEventListener(event,deactivate)
  return () => {
    for (const event of events) window.removeEventListener(event,deactivate)
    deactivate()
    container.replaceChildren()
  }
}
