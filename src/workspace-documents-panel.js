// Protected room documents. Drafts and transfer codes live only in this page.
(() => {
  const panel = document.querySelector('#managed-documents')
  if (!panel) return
  panel.innerHTML = `
    <h2>Shared notes and tasks</h2>
    <p data-status role="status"></p>
    <section aria-label="Shared notes">
    <form data-note>
      <label>Note <textarea name="text" maxlength="4096" required></textarea></label>
      <label>Topic <input name="label" maxlength="128" placeholder="Optional"></label>
      <label>Kind <select name="kind" aria-label="Kind"><option value="note">Note</option><option value="question">Question</option><option value="decision">Decision</option><option value="evidence">Evidence</option></select></label>
      <details class="notebook-note-links"><summary>Link context</summary>
        <label>Reply to <select name="parentId" aria-label="Reply to"></select></label>
        <label>Reference link <input name="reference" type="url" maxlength="2048" placeholder="https://"></label>
      </details>
      <button class="room-primary">Create note</button>
    </form>
    <label class="notebook-filter">Filter notes by topic <select data-topic aria-label="Filter notes by topic"></select></label>
    <ul data-notes></ul>
    </section>
    <section aria-label="Tasks">
    <h3>Tasks</h3>
    <form data-create>
      <label>Task title <input name="title" maxlength="512" required></label>
      <label>Source note <select name="note"><option value="">None</option></select></label>
      <button>Create task</button>
    </form>
    <ul data-tasks></ul>
    <form data-task hidden>
      <label>Task <select name="task" required></select></label>
      <label>Assignee <select name="person"><option value="">Choose a person</option></select></label>
      <button type="button" data-assign>Assign</button>
      <button type="button" data-accept>Accept as me</button>
      <label>State <select name="state"></select></label>
      <label>Reason <input name="reason" maxlength="4096"></label>
      <button type="button" data-transition>Change state</button>
      <button type="button" data-hosted>Review hosted agent connection</button>
      <button type="button" data-review>Review Local proposal</button>
    </form>
    <section data-proposal hidden>
      <h3>Review exact action for Local</h3>
      <pre data-action></pre>
      <button type="button" data-reveal>Reveal transfer code</button>
      <p data-code hidden></p>
      <button type="button" data-dismiss>Close review</button>
    </section>
    <section data-hosted-review hidden>
      <h3>Review hosted agent connection</h3>
      <p data-hosted-action></p>
      <pre data-hosted-detail></pre>
      <label>Worker <select data-worker><option value="hermes">Hermes</option><option value="codex">Codex</option></select></label>
      <button type="button" data-issue>Grant tool access</button>
      <div data-connection hidden>
        <p>Use this private connection with your chosen agent.</p>
        <p>Endpoint <span data-endpoint></span></p>
        <p>Bearer token <code data-token></code></p>
        <p data-expiry></p>
        <button type="button" data-copy>Copy connection</button>
        <button type="button" data-revoke>Revoke access</button>
      </div>
      <button type="button" data-hosted-close>Close connection review</button>
    </section></section>`
  const find = selector => panel.querySelector(selector)
  const note = find('[data-note]'), create = find('[data-create]'), taskForm = find('[data-task]')
  const status = find('[data-status]'), taskSelect = taskForm.elements.task
  const topic = find('[data-topic]')
  const person = taskForm.elements.person, state = taskForm.elements.state
  const next = {
    proposed: ['dismissed'], accepted: ['active', 'blocked', 'parked', 'dismissed'],
    active: ['blocked', 'review', 'parked', 'dismissed'], blocked: ['accepted', 'active', 'parked', 'dismissed'],
    review: ['active', 'resolved', 'dismissed'], parked: ['proposed', 'dismissed'], resolved: [], dismissed: []
  }
  let room = null, doc = null, busy = false, polling = false, timer = null, generation = 0
  let pending = null, proposal = null, rendered = '', offlineDraft = null
  let hosted = null, grant = null, grantTimer = null
  const who = value => value ? JSON.stringify([value.kind, value.subject]) : ''
  const selectedTask = () => doc?.tasks.find(t => t.id === taskSelect.value)
  const mine = value => !!value && who(value) === who(doc?.actor)
  const say = text => { status.textContent = text }
  const element = (tag, text) => {
    const node = document.createElement(tag)
    node.textContent = text
    return node
  }
  function options(select, entries, placeholder) {
    const old = select.value
    const signature = JSON.stringify([entries, placeholder])
    if (select.dataset.options === signature) return
    select.dataset.options = signature
    select.replaceChildren()
    if (placeholder !== undefined) select.append(new Option(placeholder, ''))
    for (const [value, label] of entries) select.append(new Option(label, value))
    if ([...select.options].some(o => o.value === old)) select.value = old
  }
  function closeReview() {
    proposal = null
    find('[data-proposal]').hidden = true
    find('[data-action]').textContent = ''
    find('[data-code]').textContent = ''
    find('[data-code]').hidden = true
  }
  function clearHosted() {
    if (room && grant) void hostedPost(room, 'revoke', { grantId: grant.id }).catch(() => {})
    hosted = grant = null
    clearTimeout(grantTimer)
    grantTimer = null
    find('[data-hosted-review]').hidden = true
    find('[data-connection]').hidden = true
    for (const selector of ['[data-hosted-action]', '[data-hosted-detail]', '[data-endpoint]', '[data-token]', '[data-expiry]'])
      find(selector).textContent = ''
    find('[data-worker]').disabled = false
    find('[data-issue]').hidden = false
  }
  const eligible = task => !!task && mine(task.acceptedBy) && mine(task.assignee) && ['accepted', 'active'].includes(task.status)
  function controls() {
    const writable = !!doc?.canWrite && !busy
    for (const button of panel.querySelectorAll('form button')) button.disabled = !writable
    const task = selectedTask()
    find('[data-assign]').disabled = !writable || !task || !person.value || ['resolved', 'dismissed'].includes(task.status)
    find('[data-accept]').disabled = !writable || !task || task.status !== 'proposed' || !mine(task.assignee)
    find('[data-transition]').disabled = !writable || !task || !state.value
    find('[data-review]').disabled = !writable || !task || !mine(task.acceptedBy) || task.status === 'proposed'
    find('[data-hosted]').disabled = !writable || !!grant || !eligible(task) || doc?.actor?.kind !== 'member'
    find('[data-issue]').disabled = busy || !hosted
  }
  function taskControls() {
    const task = selectedTask()
    options(state, (next[task?.status] || []).map(s => [s, s]), 'Choose state')
    controls()
  }
  function renderNotes() {
    const notes = (doc?.notes ?? []).filter(note => !topic.value || note.label === topic.value)
    const noteById = new Map((doc?.notes ?? []).map(note => [note.id,note]))
    const kinds = {question:'Question',decision:'Decision',evidence:'Evidence'}
    find('[data-notes]').replaceChildren(...(notes.length ? notes.map(note => {
      const row = element('li','')
      row.id = 'note-' + note.id
      const meta = [kinds[note.kind],note.label,note.author?.label].filter(Boolean).join(' · ')
      if (meta) row.append(element('small',meta))
      const parent = noteById.get(note.parentId)
      if (parent) {
        const reply = element('a','Reply to ' + parent.text.slice(0,64))
        reply.href = '#note-' + parent.id
        reply.onclick = () => {
          if (topic.value && parent.label !== topic.value) {
            topic.value = ''
            renderNotes()
          }
        }
        row.append(reply)
      }
      row.append(element('p',note.text))
      if (typeof note.reference === 'string' && note.reference.startsWith('https://')) {
        const link = element('a','Open reference')
        link.href = note.reference
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        row.append(link)
      }
      return row
    }) : [element('li','No notes yet.')]))
  }
  function render() {
    if (!doc) return
    const signature = JSON.stringify(doc)
    if (signature !== rendered) {
      rendered = signature
      const topics = [...new Set(doc.notes.map(note => note.label).filter(Boolean))].sort()
      options(topic,topics.map(label => [label,label]),'All topics')
      renderNotes()
      find('[data-tasks]').replaceChildren(...doc.tasks.map(t => {
        const label = doc.people.find(p => who(p) === who(t.assignee))?.label || t.assignee?.subject || 'Unassigned'
        const row = element('li', t.title + ' · ' + t.status + ' · ' + label)
        for (const connection of doc.mcpAgents ?? []) {
          if (connection.taskId === t.id) {
            const worker = connection.worker === 'codex' ? 'Codex' : 'Hermes'
            row.append(element('small',worker + ' · ' + connection.state))
          }
        }
        if (t.agentResult) {
          const result = t.agentResult
          row.append(element('p', 'Agent result' + (result.worker ? ' · ' + result.worker : '') +
            ' · revision ' + result.revision + ': ' + result.result))
        }
        return row
      }))
      options(create.elements.note, doc.notes.map(n => [n.id, n.text.slice(0, 70)]), 'None')
      options(note.elements.parentId, doc.notes.map(n => [n.id,n.text.slice(0,70)]),'None')
      options(taskSelect, doc.tasks.map(t => [t.id, t.title]))
      taskForm.hidden = !doc.tasks.length
      options(person, doc.people.map(p => [who(p), p.label]), 'Choose a person')
      taskControls()
    }
    controls()
  }
  topic.addEventListener('change',renderNotes)
  async function post(session, endpoint, body) {
    const response = await fetch(session.base + '/document/' + endpoint, {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      signal: session.abort.signal, body: JSON.stringify({ leaseId: session.leaseId, ...body })
    })
    if (!response.ok) {
      const error = new Error('Request failed')
      error.status = response.status
      throw error
    }
    return response.json()
  }
  function install(value) {
    if (!value || !Number.isSafeInteger(value.revision) || !Array.isArray(value.notes) || !Array.isArray(value.tasks)) return
    if (doc && value.revision < doc.revision) return
    if (proposal && (proposal.revision !== value.revision || !value.canWrite)) closeReview()
    doc = { ...doc, ...value, people: value.people || doc?.people || [] }
    if (hosted && (!doc.canWrite || doc.actor?.kind !== 'member' ||
      !doc.tasks.some(task => task.id === hosted.taskId && task.revision === hosted.taskRevision && eligible(task)))) clearHosted()
    render()
  }
  async function refresh(session) {
    if (room !== session || polling || busy) return
    polling = true
    try {
      const value = await post(session, 'read', {})
      if (room !== session || busy) return
      const initial = !doc
      install(value)
      if (initial) {
        const saved = offlineDraft
        offlineDraft = null
        if (saved && saved.base === session.base && saved.actor === who(doc?.actor) && doc?.canWrite) {
          note.elements.text.value = saved.note
          note.elements.label.value = saved.label
          note.elements.kind.value = saved.kind
          note.elements.parentId.value = saved.parentId
          note.elements.reference.value = saved.reference
          if (saved.parentId || saved.reference) find('.notebook-note-links').open = true
          create.elements.title.value = saved.title
          create.elements.note.value = saved.source
          pending = saved.pending
          say('Draft restored. Review the latest room before saving.')
        } else say(doc?.canWrite ? 'Shared documents connected.' : 'Shared documents are read only.')
      }
    } catch (error) {
      if (room === session && [401, 403].includes(error.status)) {
        offlineDraft = null
        reset()
      }
      else if (room === session) say('Could not refresh shared documents.')
    } finally { if (room === session) polling = false }
  }
  async function apply(type, payload, clear) {
    if (!room || !doc?.canWrite || busy) return
    const session = room
    const signature = JSON.stringify([type, payload])
    // Retry an uncertain request with its original ID and revision.
    const operation = pending?.signature === signature ? pending.operation : {
      id: crypto.randomUUID(), revision: doc.revision, type, ...payload
    }
    pending = { signature, operation }
    busy = true
    controls()
    try {
      const value = await post(session, 'apply', { operation })
      if (room !== session) return
      pending = null
      closeReview()
      install(value)
      clear?.()
      say('Saved.')
    } catch (error) {
      if (room !== session) return
      if ([401,403].includes(error.status)) {
        offlineDraft = null
        reset()
        return
      }
      if (error.status && error.status < 500) pending = null
      say(error.status === 409 ? 'The room changed. Your draft is kept. Review and try again.' :
        'Save could not be confirmed. Your draft is kept.')
    } finally {
      if (room === session) {
        busy = false
        controls()
        void refresh(session)
      }
    }
  }
  note.onsubmit = event => {
    event.preventDefault()
    const values = () => Object.fromEntries([...new FormData(note)].map(([key,value]) => [key,value.trim()]).filter(([,value]) => value))
    const payload = values()
    if (payload.text) void apply('note.create',payload, () => {
      if (JSON.stringify(values()) === JSON.stringify(payload)) note.reset()
    })
  }
  create.onsubmit = event => {
    event.preventDefault()
    const title = create.elements.title.value.trim(), noteId = create.elements.note.value
    if (title) void apply('task.create', { title, ...(noteId ? { noteId } : {}) }, () => {
      if (create.elements.title.value.trim() === title && create.elements.note.value === noteId) create.reset()
    })
  }
  taskForm.onsubmit = event => event.preventDefault()
  taskSelect.onchange = () => { closeReview(); if (!grant) clearHosted(); taskControls() }
  person.onchange = state.onchange = controls
  find('[data-assign]').onclick = () => {
    const task = selectedTask()
    if (!task || !person.value) return
    const [kind, subject] = JSON.parse(person.value)
    void apply('task.assign', { taskId: task.id, assignee: { kind, subject } })
  }
  find('[data-accept]').onclick = () => {
    const task = selectedTask()
    if (task) void apply('task.accept', { taskId: task.id })
  }
  find('[data-transition]').onclick = () => {
    const task = selectedTask(), reason = taskForm.elements.reason.value.trim()
    if (!task || !state.value) return
    if (['blocked', 'dismissed'].includes(state.value) && !reason) {
      say('A reason is required.'); return
    }
    void apply('task.transition', { taskId: task.id, status: state.value, ...(reason ? { reason } : {}) }, () => {
      if (taskForm.elements.reason.value.trim() === reason) taskForm.elements.reason.value = ''
    })
  }
  find('[data-review]').onclick = async () => {
    const task = selectedTask(), session = room, revision = doc?.revision, request = ++generation
    if (!task || !session || busy) return
    closeReview()
    busy = true
    controls()
    try {
      const result = await post(session, 'proposal', { revision, taskId: task.id })
      if (room !== session || request !== generation || doc?.revision !== revision || selectedTask()?.id !== task.id) return
      proposal = { code: result.code, revision }
      find('[data-action]').textContent = JSON.stringify(result.action, null, 2)
      find('[data-proposal]').hidden = false
      say('Review the exact action before revealing the transfer code.')
    } catch {
      if (room === session) say('Proposal unavailable.')
    } finally {
      if (room === session) { busy = false; controls() }
    }
  }
  find('[data-reveal]').onclick = () => {
    if (!proposal) return
    const code = find('[data-code]')
    code.textContent = 'Enter this code in Local to review and approve: ' + proposal.code
    code.hidden = false
  }
  find('[data-dismiss]').onclick = closeReview
  async function hostedPost(session, endpoint, body) {
    const response = await fetch(session.base + '/mcp/' + endpoint, {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      signal: session.abort.signal, body: JSON.stringify({ leaseId: session.leaseId, ...body })
    })
    if (!response.ok) throw new Error('Connection request failed')
    return response.json()
  }
  find('[data-hosted]').onclick = () => {
    const task = selectedTask(), session = room
    if (!session || !eligible(task) || doc.actor?.kind !== 'member' || busy || grant) return
    const source = doc.notes.find(note => note.id === task.noteId)
    if (task.noteId && !source) return
    closeReview()
    clearHosted()
    hosted = { taskId: task.id, taskRevision: task.revision }
    const action = { id: task.id, title: task.title, status: task.status, revision: task.revision,
      ...(source ? { noteId: source.id, context: source.text, ...(source.reference ? {reference:source.reference} : {}) } : {}) }
    find('[data-hosted-action]').textContent = 'The worker can read this task and its linked note with agent_context and submit one result with submit_result.'
    find('[data-hosted-detail]').textContent = JSON.stringify(action, null, 2)
    find('[data-hosted-review]').hidden = false
    say('Review the task and linked note before granting access.')
    controls()
  }
  find('[data-issue]').onclick = async () => {
    const session = room, review = hosted, worker = find('[data-worker]').value
    if (!session || !review || busy || !eligible(selectedTask()) || selectedTask()?.id !== review.taskId ||
      selectedTask()?.revision !== review.taskRevision) return
    busy = true
    controls()
    try {
      const result = await hostedPost(session, 'issue', { taskId: review.taskId, revision: review.taskRevision, worker })
      if (room !== session || hosted !== review || selectedTask()?.id !== review.taskId || selectedTask()?.revision !== review.taskRevision) {
        if (result.grantId) void hostedPost(session, 'revoke', { grantId: result.grantId }).catch(() => {})
        return
      }
      const expiry = typeof result.expiresAt === 'number' ? result.expiresAt : Date.parse(result.expiresAt)
      if (!result.grantId || typeof result.token !== 'string' || !Number.isFinite(expiry) || expiry <= Date.now()) {
        if (result.grantId) void hostedPost(session, 'revoke', { grantId: result.grantId }).catch(() => {})
        throw new Error('Invalid grant')
      }
      grant = { id: result.grantId, token: result.token, endpoint: location.origin + session.base + '/mcp' }
      find('[data-endpoint]').textContent = grant.endpoint
      find('[data-token]').textContent = grant.token
      find('[data-expiry]').textContent = 'Expires ' + new Date(expiry).toLocaleTimeString()
      find('[data-connection]').hidden = false
      find('[data-issue]').hidden = true
      find('[data-worker]').disabled = true
      grantTimer = setTimeout(() => { clearHosted(); say('Connection expired.') }, expiry - Date.now())
      say('Private connection granted.')
    } catch {
      if (room === session) say('Could not grant hosted access.')
    } finally {
      if (room === session) { busy = false; controls() }
    }
  }
  find('[data-copy]').onclick = async () => {
    if (!grant) return
    try {
      await navigator.clipboard.writeText('Endpoint: ' + grant.endpoint + '\nBearer token: ' + grant.token)
      say('Connection copied.')
    } catch { say('Copy unavailable. Select the endpoint and token to copy them.') }
  }
  async function revokeHosted() {
    const session = room, id = grant?.id
    if (!session || !id) return
    try {
      await hostedPost(session, 'revoke', { grantId: id })
      if (room === session && grant?.id === id) { grant = null; clearHosted(); controls(); say('Access revoked.') }
    } catch {
      if (room === session) say('Could not revoke access. Try again.')
    }
  }
  find('[data-revoke]').onclick = revokeHosted
  find('[data-hosted-close]').onclick = () => { if (grant) void revokeHosted(); else clearHosted() }
  function reset() {
    room?.abort.abort()
    room = null
    clearInterval(timer)
    timer = null
    busy = polling = false
    generation++
    doc = pending = null
    rendered = ''
    closeReview()
    clearHosted()
    note.reset()
    create.reset()
    taskForm.reset()
    for (const select of [note.elements.parentId,topic,create.elements.note,taskSelect,person,state]) {
      delete select.dataset.options
      select.replaceChildren()
    }
    find('[data-notes]').replaceChildren()
    find('[data-tasks]').replaceChildren()
    say('')
    panel.hidden = true
  }
  window.addEventListener('mob:workspace-room', event => {
    if (event.detail?.offline) {
      offlineDraft = room && doc?.canWrite ? {
        base:room.base, actor:who(doc.actor), note:note.elements.text.value,
        label:note.elements.label.value, title:create.elements.title.value,
        kind:note.elements.kind.value, parentId:note.elements.parentId.value, reference:note.elements.reference.value,
        source:create.elements.note.value, pending,
      } : null
    } else if (!event.detail || event.detail.base !== offlineDraft?.base) offlineDraft = null
    reset()
    if (!event.detail?.base || !event.detail?.leaseId) return
    room = { base: event.detail.base, leaseId: event.detail.leaseId, abort: new AbortController() }
    panel.hidden = false
    const session = room
    void refresh(session)
    timer = setInterval(() => void refresh(session), 5000)
  })
  window.addEventListener('pagehide', () => { offlineDraft = null; reset() })
})()
