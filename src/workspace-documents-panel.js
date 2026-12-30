// Protected room documents. Drafts and transfer codes live only in this page.
(() => {
  const panel = document.querySelector('#managed-documents')
  if (!panel) return
  panel.innerHTML = `
    <h2>Shared notes and tasks</h2>
    <p data-status role="status"></p>
    <form data-note>
      <label>Note <textarea name="text" maxlength="4096" required></textarea></label>
      <label>Label <input name="label" maxlength="128" placeholder="Optional"></label>
      <button>Create note</button>
    </form>
    <ul data-notes></ul>
    <form data-create>
      <label>Task title <input name="title" maxlength="512" required></label>
      <label>Source note <select name="note"><option value="">None</option></select></label>
      <button>Create task</button>
    </form>
    <ul data-tasks></ul>
    <form data-task>
      <label>Task <select name="task" required></select></label>
      <label>Assignee <select name="person"><option value="">Choose a person</option></select></label>
      <button type="button" data-assign>Assign</button>
      <button type="button" data-accept>Accept as me</button>
      <label>State <select name="state"></select></label>
      <label>Reason <input name="reason" maxlength="4096"></label>
      <button type="button" data-transition>Change state</button>
      <button type="button" data-review>Review Local proposal</button>
    </form>
    <section data-proposal hidden>
      <h3>Review exact action for Local</h3>
      <pre data-action></pre>
      <button type="button" data-reveal>Reveal transfer code</button>
      <p data-code hidden></p>
      <button type="button" data-dismiss>Close review</button>
    </section>`
  const find = selector => panel.querySelector(selector)
  const note = find('[data-note]'), create = find('[data-create]'), taskForm = find('[data-task]')
  const status = find('[data-status]'), taskSelect = taskForm.elements.task
  const person = taskForm.elements.person, state = taskForm.elements.state
  const next = {
    proposed: ['dismissed'], accepted: ['active', 'blocked', 'parked', 'dismissed'],
    active: ['blocked', 'review', 'parked', 'dismissed'], blocked: ['accepted', 'active', 'parked', 'dismissed'],
    review: ['active', 'resolved', 'dismissed'], parked: ['proposed', 'dismissed'], resolved: [], dismissed: []
  }
  let room = null, doc = null, busy = false, polling = false, timer = null, generation = 0
  let pending = null, proposal = null, rendered = '', offlineDraft = null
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
  function controls() {
    const writable = !!doc?.canWrite && !busy
    for (const button of panel.querySelectorAll('form button')) button.disabled = !writable
    const task = selectedTask()
    find('[data-assign]').disabled = !writable || !task || !person.value || ['resolved', 'dismissed'].includes(task.status)
    find('[data-accept]').disabled = !writable || !task || task.status !== 'proposed' || !mine(task.assignee)
    find('[data-transition]').disabled = !writable || !task || !state.value
    find('[data-review]').disabled = !writable || !task || !mine(task.acceptedBy) || task.status === 'proposed'
  }
  function taskControls() {
    const task = selectedTask()
    options(state, (next[task?.status] || []).map(s => [s, s]), 'Choose state')
    controls()
  }
  function render() {
    if (!doc) return
    const signature = JSON.stringify(doc)
    if (signature !== rendered) {
      rendered = signature
      find('[data-notes]').replaceChildren(...doc.notes.map(n =>
        element('li', (n.label ? n.label + ' · ' : '') + (n.author?.label || '') + ' · ' + n.text)))
      find('[data-tasks]').replaceChildren(...doc.tasks.map(t => {
        const label = doc.people.find(p => who(p) === who(t.assignee))?.label || t.assignee?.subject || 'Unassigned'
        return element('li', t.title + ' · ' + t.status + ' · ' + label)
      }))
      options(create.elements.note, doc.notes.map(n => [n.id, n.text.slice(0, 70)]), 'None')
      options(taskSelect, doc.tasks.map(t => [t.id, t.title]))
      options(person, doc.people.map(p => [who(p), p.label]), 'Choose a person')
      taskControls()
    }
    controls()
  }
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
    const text = note.elements.text.value.trim(), label = note.elements.label.value.trim()
    if (text) void apply('note.create', { text, ...(label ? { label } : {}) }, () => {
      if (note.elements.text.value.trim() === text && note.elements.label.value.trim() === label) note.reset()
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
  taskSelect.onchange = () => { closeReview(); taskControls() }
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
    note.reset()
    create.reset()
    taskForm.reset()
    for (const select of [create.elements.note, taskSelect, person, state]) {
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
