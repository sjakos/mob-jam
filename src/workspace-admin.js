// Owner administration. Invitation codes remain in the current page only.
(() => {
  const root = document.querySelector('#workspace-admin')
  if (!root) return
  const workspaceId = root.dataset.workspaceId
  if (!workspaceId) return
  const socialPilot = root.hasAttribute('data-social-pilot')
  const base = '/api/workspaces/' + encodeURIComponent(workspaceId) + '/'
  root.innerHTML = `
    <h2>Workspace administration</h2>
    <p data-status role="status" aria-live="polite"></p>
    <p data-error role="alert" hidden></p>
    <button type="button" data-refresh>Refresh administration</button>
    <section><h3>Members</h3><ul data-members></ul>
      <form data-invite>
        <label>Member role <select name="role"><option>viewer</option><option>editor</option><option>owner</option></select></label>
        <label>Target principal ID (optional) <input name="target" autocomplete="off" maxlength="256"></label>
        <button>Create member invitation</button>
      </form>
    </section>
    <section><h3>Rooms</h3><ul data-rooms></ul>
      <form data-room>
        <label>Room name <input name="name" required maxlength="100"></label>
        <label>Transport <select name="transport"><option value="direct">Direct</option><option value="livekit">LiveKit</option></select></label>
        <button>Create room</button>
      </form>
    </section>
    <section><h3>Guests</h3><ul data-guests></ul>
      <form data-guest>
        <label>Guest room <select name="room" required aria-label="Guest room"></select></label>
        <label>Guest alias <input name="alias" required maxlength="256"></label>
        <label><input type="checkbox" name="edit"> Allow editing</label>
        <button>Create guest invitation</button>
      </form>
      <form data-revoke-member-invite>
        <label>Member invitation code <input name="token" type="password" autocomplete="off" required></label>
        <button>Revoke member invitation</button>
      </form>
      <form data-revoke-invite>
        <label>Guest invitation code <input name="token" type="password" autocomplete="off" required></label>
        <button>Revoke guest invitation</button>
      </form>
    </section>
    <section data-code-panel hidden><h3>Invitation code</h3>
      <p>Share this single-use code securely. It is shown only here until dismissed or refreshed.</p>
      <label>Code <input data-code readonly autocomplete="off"></label>
      <button type="button" data-dismiss>Dismiss code</button>
    </section>
    ${socialPilot ? '<p>Team SSO and new room guest grants are disabled during the social sign-in pilot.</p>' : ''}
    <section ${socialPilot ? 'hidden' : ''}><h3>Single sign-on</h3>
      <p data-policy></p>
      <form data-stage>
        <label>Issuer URL <input name="issuer" type="url" required maxlength="2048"></label>
        <label>Tenant <input name="tenant" required maxlength="256"></label>
        <label>Verified email domains (comma separated) <input name="domains" maxlength="2048"></label>
        <label><input name="jit" type="checkbox"> Allow just-in-time viewers</label>
        <label><input name="guests" type="checkbox"> Allow room guests</label>
        <button>Stage policy</button>
      </form>
      <p>Sign in under the staged policy as the owner who staged it before enforcing.</p>
      <button type="button" data-enforce>Enforce staged policy</button>
      <button type="button" data-rollback>Roll back policy</button>
      <h4>SSO audit</h4><ul data-audit></ul>
    </section>
    <section><h3>Recent membership and room activity</h3><ul data-activity></ul></section>`
  const find = selector => root.querySelector(selector)
  const status = find('[data-status]'), error = find('[data-error]')
  let view = null, busy = false, policyInitialized = false
  const element = (tag, text) => {
    const node = document.createElement(tag)
    if (text !== undefined) node.textContent = text
    return node
  }
  function clearCode() {
    find('[data-code]').value = ''
    find('[data-code-panel]').hidden = true
  }
  function controls() {
    for (const button of root.querySelectorAll('button')) button.disabled = busy
    if (!busy) {
      find('[data-enforce]').disabled = !view?.policy?.staged
      find('[data-rollback]').disabled = !view?.policy?.canRollback
      find('[data-room] option[value=livekit]').disabled = !view?.livekit
      find('[data-guest] button').disabled = !view?.policy?.active?.allowGuests || !view?.rooms?.length
      for (const button of root.querySelectorAll('form button')) {
        if (!view) button.disabled = true
      }
    }
  }
  async function request(path, body = {}) {
    const response = await fetch(base + path, {
      method: 'POST', credentials: 'same-origin',
      headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)
    })
    const result = await response.json()
    if (!response.ok) {
      const failure = new Error(result.error || 'Workspace operation failed')
      failure.status = response.status
      throw failure
    }
    return result
  }
  function action(label, run) {
    const button = element('button', label)
    button.type = 'button'
    button.addEventListener('click', run)
    return button
  }
  function render() {
    const members = find('[data-members]'), guests = find('[data-guests]')
    members.replaceChildren()
    for (const member of view.members || []) {
      const row = element('li')
      row.append(element('p', [member.name, member.principalId, member.role, member.disabled ? 'disabled' : member.state].filter(Boolean).join(' · ')))
      if (member.state === 'active') {
        const select = element('select')
        select.setAttribute('aria-label', 'Role for ' + (member.name || member.principalId))
        for (const role of ['viewer','editor','owner']) select.add(new Option(role, role))
        select.value = member.role
        row.append(select, action('Save role', () => run('role', {principalId:member.principalId, role:select.value})))
        if (member.principalId !== view.principalId && !member.disabled) row.append(action('Transfer ownership to this member', () => {
          if (window.confirm('Transfer ownership to this member? Your role will become editor.'))
            run('transfer', {principalId:member.principalId})
        }))
        if (member.principalId !== view.principalId) row.append(action('Remove member', () => {
          if (window.confirm('Remove this member from the workspace?')) run('remove', {principalId:member.principalId})
        }))
        if (member.role !== 'owner') row.append(action(member.disabled ? 'Enable SSO access' : 'Disable SSO access',
          () => run('sso/disable', {principalId:member.principalId, disabled:!member.disabled})))
      }
      members.append(row)
    }
    if (!members.childElementCount) members.append(element('li', 'No members available.'))
    guests.replaceChildren()
    for (const guest of view.guests || []) {
      const row = element('li')
      row.append(element('span', (guest.alias || guest.id) + ' · ' + guest.roomId + ' '),
        action('Revoke guest session', () => {
          if (window.confirm('Revoke this guest session?')) run('guests/revoke', {sessionId:guest.id || guest.sessionId})
        }))
      guests.append(row)
    }
    if (!guests.childElementCount) guests.append(element('li', 'No guest sessions available.'))
    const rooms = find('[data-rooms]')
    rooms.replaceChildren()
    for (const item of view.rooms || []) {
      const row = element('li')
      const link = element('a', item.name || item.id)
      link.href = '/media?' + new URLSearchParams({workspaceId, roomId:item.id})
      row.append(link, element('span', ' · ' + item.transport))
      rooms.append(row)
    }
    if (!rooms.childElementCount) rooms.append(element('li', 'No rooms available.'))
    const room = find('[data-guest]').elements.room
    const previous = room.value
    room.replaceChildren(new Option('Choose a room', ''))
    for (const item of view.rooms || []) room.add(new Option(item.name || item.id, item.id))
    if ([...room.options].some(option => option.value === previous)) room.value = previous
    const policy = view.policy || {}
    const stage = find('[data-stage]').elements
    if (view.issuer) stage.issuer.value = view.issuer
    if (!policyInitialized) {
      const initial = policy.staged || policy.active
      if (initial) {
        stage.issuer.value = initial.issuer
        stage.tenant.value = initial.tenant
        stage.domains.value = (initial.domains || []).join(', ')
        stage.jit.checked = !!initial.jit
        stage.guests.checked = !!initial.allowGuests
      }
      policyInitialized = true
    }
    const describe = p => p ? p.issuer + ' · ' + p.tenant + ' · Domains: ' + ((p.domains || []).join(', ') || 'None') +
      ' · JIT viewers: ' + (p.jit ? 'Enabled' : 'Disabled') + ' · Guests: ' + (p.allowGuests ? 'Allowed' : 'Disabled') : 'None'
    find('[data-policy]').textContent = 'Active: ' + describe(policy.active) + '. Staged: ' + describe(policy.staged) + '.'
    const audit = find('[data-audit]')
    audit.replaceChildren()
    for (const entry of view.audit || []) {
      const date = new Date(entry.at)
      audit.append(element('li', (Number.isNaN(date.getTime()) ? '' : date.toLocaleString() + ' · ') +
        entry.action + (entry.actor_id ? ' · ' + entry.actor_id : '') +
        (entry.detail?.issuer ? ' · ' + describe(entry.detail) : '') +
        (entry.detail?.principalId ? ' · Target ' + entry.detail.principalId : '')))
    }
    if (!audit.childElementCount) audit.append(element('li', 'No audit events available.'))
    const activity = find('[data-activity]')
    activity.replaceChildren()
    for (const entry of view.activity || []) {
      activity.append(element('li', [new Date(entry.at).toLocaleString(), entry.action,
        entry.actor_id && 'Actor ' + entry.actor_id, entry.target_id && 'Target ' + entry.target_id].filter(Boolean).join(' · ')))
    }
    if (!activity.childElementCount) activity.append(element('li', 'No recent activity.'))
  }
  function clearView() {
    view = null
    clearCode()
    policyInitialized = false
    for (const selector of ['[data-rooms]', '[data-members]', '[data-guests]', '[data-audit]', '[data-activity]'])
      find(selector).replaceChildren()
    find('[data-policy]').textContent = 'Access unavailable. Sign in again to continue.'
  }
  async function refresh() {
    try {
      view = await request('admin/overview')
      render()
    } catch (failure) {
      clearView()
      throw failure
    }
  }
  async function run(path, body) {
    if (busy) return
    busy = true
    clearCode()
    error.hidden = true
    status.textContent = 'Working…'
    controls()
    try {
      const result = path ? await request(path, body) : null
      if (path === 'transfer' || (path === 'role' && body.principalId === view?.principalId && body.role !== 'owner')) {
        clearView()
        status.textContent = 'Ownership changed. Administration access may no longer be available.'
        return
      }
      if (result?.token) {
        find('[data-code]').value = result.token
        find('[data-code-panel]').hidden = false
      }
      try {
        await refresh()
      } catch (failure) {
        if (path) failure.message = 'Operation completed, but refreshing administration failed. ' + failure.message
        throw failure
      }
      status.textContent = path ? 'Operation completed.' : 'Administration refreshed.'
    } catch (failure) {
      status.textContent = ''
      error.textContent = failure.message
      error.hidden = false
      if (failure.status === 401 || failure.status === 403) {
        clearView()
      }
    } finally {
      busy = false
      controls()
    }
  }
  function form(selector, handler) {
    const node = find(selector)
    node.addEventListener('submit', event => {
      event.preventDefault()
      handler(node.elements)
    })
  }
  form('[data-invite]', fields => run('invite', {role:fields.role.value,
    targetId:fields.target.value.trim() || null}))
  form('[data-room]', fields => run('rooms', {name:fields.name.value.trim(), transport:fields.transport.value}))
  form('[data-revoke-member-invite]', fields => {
    const token = fields.token.value.trim()
    fields.token.value = ''
    run('revoke-invite', {token})
  })
  form('[data-guest]', fields => run('guests/invite', {roomId:fields.room.value, alias:fields.alias.value.trim(),
    permissions:fields.edit.checked ? ['participate','edit'] : ['participate']}))
  form('[data-revoke-invite]', fields => {
    const token = fields.token.value.trim()
    fields.token.value = ''
    run('guests/revoke-invite', {token})
  })
  form('[data-stage]', fields => run('sso/stage', {issuer:fields.issuer.value.trim(), tenant:fields.tenant.value.trim(),
    domains:fields.domains.value.split(',').map(value => value.trim()).filter(Boolean),
    jit:fields.jit.checked, allowGuests:fields.guests.checked}))
  find('[data-enforce]').addEventListener('click', () => {
    if (window.confirm('Enforce the staged SSO policy?')) run('sso/enforce', {})
  })
  find('[data-rollback]').addEventListener('click', () => {
    if (window.confirm('Restore the previous SSO policy?')) run('sso/rollback', {})
  })
  find('[data-dismiss]').addEventListener('click', clearCode)
  find('[data-refresh]').addEventListener('click', () => run())
  run()
})()
