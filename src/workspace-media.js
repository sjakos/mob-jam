// Workspace media only. Credentials and media tracks remain in memory.
(() => {
  const form = document.querySelector('#managed-room')
  if (!form) return
  const status = document.querySelector('#managed-status')
  const media = document.querySelector('#managed-media')
  const preview = document.querySelector('#managed-preview')
  const empty = document.querySelector('#managed-empty')
  const roster = document.querySelector('#managed-people')
  const notebookHint = document.querySelector('#managed-notebook-hint')
  const focus = document.querySelector('#managed-focus')
  const source = document.querySelector('#managed-source')
  const sourceLabel = document.querySelector('#managed-source-label')
  const mic = document.querySelector('#managed-mic')
  const share = document.querySelector('#managed-share')
  const leave = document.querySelector('#managed-leave')
  let current = null, epoch = 0
  const say = message => { status.textContent = message }
  const renderPeople = peers => {
    const labels = current?.lease ? ['You', ...peers.map(peer => peer.label)] : []
    if (current) current.labels = new Map(peers.map(peer => [peer.peerId,peer.label]))
    renderStage()
    if (roster.dataset.labels === JSON.stringify(labels)) return
    roster.dataset.labels = JSON.stringify(labels)
    roster.replaceChildren(...labels.map(label => {
      const item = document.createElement('li')
      item.textContent = label
      return item
    }))
  }
  const renderStage = () => {
    const screen = current?.screen
    if (preview.srcObject?.getVideoTracks()[0] !== screen)
      preview.srcObject = screen ? new MediaStream([screen]) : null
    const videos = [...media.querySelectorAll('video')]
    const watching = videos.filter(video => video.srcObject?.getVideoTracks().some(track => track.readyState === 'live' && !track.muted))
    const choices = watching.map(video => [video.dataset.presenter,current?.labels?.get(video.dataset.presenter) ?? 'Shared screen'])
    if (screen) choices.push(['self','Your screen'])
    const signature = JSON.stringify(choices)
    if (source.dataset.choices !== signature) {
      const previous = source.value
      source.replaceChildren(...choices.map(([id,label]) => new Option(label,id)))
      if (choices.some(([id]) => id === previous)) source.value = previous
      source.dataset.choices = signature
    }
    const selected = choices.find(([id]) => id === source.value)?.[0]
    for (const video of videos) video.hidden = video.dataset.presenter !== selected || !watching.includes(video)
    sourceLabel.hidden = choices.length < 2
    const presenting = selected && selected !== 'self'
    media.classList.toggle('has-stage-video',!!presenting)
    preview.hidden = !screen
    preview.classList.toggle('stage-thumbnail',!!presenting)
    empty.hidden = presenting || !!screen
  }
  function watchTrack(track) {
    if (track?.kind !== 'video') return
    for (const event of ['mute','unmute','ended']) track.addEventListener(event,renderStage)
  }
  const controls = () => {
    mic.disabled = share.disabled = leave.disabled = !current?.lease
    form.hidden = !!current?.lease
    notebookHint.hidden = !!current?.lease
    mic.textContent = current?.mic ? 'Mute microphone' : 'Enable microphone'
    share.textContent = current?.screen ? 'Stop sharing' : 'Share screen'
    renderStage()
  }
  async function post(path, body) {
    const response = await fetch(path, { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(5000),
      body: JSON.stringify(body) })
    if (!response.ok) {
      const error = new Error('Request failed')
      error.status = response.status
      throw error
    }
    return response.json()
  }
  function stop(message = 'Left room', preserveDraft = false) {
    const s = current
    ++epoch
    current = null
    if (s) window.dispatchEvent(new CustomEvent('mob:workspace-room', {detail:preserveDraft ? {offline:true} : null}))
    if (s) {
      clearTimeout(s.timer)
      for (const track of [s.mic, s.screen]) track?.stop()
      for (const peer of s.peers.values()) peer.pc.close()
      s.room?.disconnect()
      media.replaceChildren()
      if (s.lease) post(s.base + '/leave', { leaseId: s.lease }).catch(() => {})
    }
    renderPeople([])
    controls()
    say(message)
  }
  function failed(s, preserveDraft = false) {
    if (current === s) stop('Connection ended. Join again to continue.',preserveDraft)
  }
  function send(s, to, type, data) {
    if (current !== s) return Promise.resolve()
    return post(s.base + '/signal', { leaseId: s.lease, message: { to, type, data } })
      .then(result => { if (current === s) return enqueue(s, result.messages || []) })
      .catch(() => failed(s))
  }
  function peerFor(s, id) {
    if (s.peers.has(id)) return s.peers.get(id)
    const pc = new RTCPeerConnection(form.dataset.stunUrl ? {iceServers:[{urls:form.dataset.stunUrl}]} : undefined)
    const peer = { pc, audio: null, video: null, ice: [], element: null }
    s.peers.set(id, peer)
    pc.onicecandidate = event => { if (event.candidate) send(s, id, 'ice', event.candidate.toJSON()) }
    pc.onconnectionstatechange = () => {
      if (['failed', 'disconnected', 'closed'].includes(pc.connectionState)) failed(s)
    }
    pc.ontrack = event => {
      if (current !== s) return
      if (!peer.element) {
        peer.element = document.createElement('video')
        peer.element.autoplay = true
        peer.element.playsInline = true
        peer.element.controls = true
        peer.element.dataset.presenter = id
        peer.element.srcObject = new MediaStream()
        media.append(peer.element)
      }
      peer.element.srcObject.addTrack(event.track)
      watchTrack(event.track)
      peer.element.play().catch(() => {})
      renderStage()
    }
    return peer
  }
  async function receive(s, messages) {
    for (const message of messages) {
      if (current !== s) return
      const peer = peerFor(s, message.from), pc = peer.pc
      if (message.type === 'ice') {
        if (pc.remoteDescription) await pc.addIceCandidate(message.data)
        else peer.ice.push(message.data)
      } else if (message.type === 'offer' || message.type === 'answer') {
        await pc.setRemoteDescription({ type: message.type, sdp: message.data })
        // The remote offer determines the negotiated transceivers.
        if (message.type === 'offer') {
          const transceivers = pc.getTransceivers()
          for (const t of transceivers) {
            const kind = t.receiver.track.kind
            if (kind === 'audio' && !t.stopped) {
              peer.audio = t
              t.direction = 'sendrecv'
              if (s.mic) await t.sender.replaceTrack(s.mic)
            }
            if (kind === 'video' && !t.stopped) {
              peer.video = t
              t.direction = 'sendrecv'
              if (s.screen) await t.sender.replaceTrack(s.screen)
            }
          }
        }
        for (const ice of peer.ice.splice(0)) await pc.addIceCandidate(ice)
        if (message.type === 'offer') {
          await pc.setLocalDescription(await pc.createAnswer())
          // Do not wait for a nested signaling response while processing a batch.
          send(s, message.from, 'answer', pc.localDescription.sdp)
        }
      }
    }
  }
  function enqueue(s, messages) {
    s.incoming = s.incoming.then(() => receive(s, messages))
    return s.incoming
  }
  async function poll(s) {
    if (current !== s) return
    try {
      const {peers} = await post(s.base + '/heartbeat', { leaseId: s.lease })
      if (current === s) renderPeople(peers || [])
      if (!s.room) {
        if ([...s.peers.keys()].some(id => !peers.some(peer => peer.peerId === id))) {
          failed(s)
          return
        }
        const result = await post(s.base + '/signal', { leaseId: s.lease, message: null })
        await enqueue(s, result.messages || [])
      }
      if (current === s) s.timer = setTimeout(() => poll(s), 1000)
    } catch (error) {
      failed(s,!error.status || error.status >= 500)
    }
  }
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (current) stop()
    const generation = ++epoch
    const fields = new FormData(form)
    let workspace = String(fields.get('workspaceId') || '').trim()
    let room = String(fields.get('roomId') || '').trim()
    const invitation = String(fields.get('invitation') || '').trim()
    const s = { peers: new Map(), incoming: Promise.resolve() }
    current = s
    say('Joining room…')
    try {
      if (invitation) {
        const result = await post('/api/guests/redeem', { token: invitation })
        workspace = result.workspaceId
        room = result.roomId
      }
      if (generation !== epoch) return
      s.base = '/api/workspaces/' + encodeURIComponent(workspace) + '/rooms/' + encodeURIComponent(room)
      const result = await post(s.base + '/join', {})
      s.lease = result.leaseId
      if (generation !== epoch) {
        post(s.base + '/leave', { leaseId: s.lease }).catch(() => {})
        return
      }
      if (result.livekitToken) {
        const { Room, RoomEvent, TrackEvent } = LivekitClient
        s.room = new Room()
        s.room.on(RoomEvent.Disconnected, () => failed(s))
        s.room.on(RoomEvent.Reconnecting, () => failed(s))
        s.room.on(RoomEvent.TrackSubscribed, (track,_publication,participant) => {
          if (current !== s) { track.detach(); return }
          const element = track.attach()
          // LiveKit detaches elements before it announces TrackUnsubscribed.
          track.once(TrackEvent.ElementDetached, () => {
            element.remove()
            if (current === s) renderStage()
          })
          if (track.kind === 'video') element.dataset.presenter = participant.identity
          media.append(element)
          watchTrack(track.mediaStreamTrack)
          renderStage()
        })
        await s.room.connect(result.livekitUrl, result.livekitToken, { autoSubscribe: true })
        if (current !== s) { s.room.disconnect(); return }
      } else {
        for (const p of result.peers || []) {
          const peer = peerFor(s, p.peerId)
          peer.audio = peer.pc.addTransceiver('audio', { direction: 'sendrecv' })
          peer.video = peer.pc.addTransceiver('video', { direction: 'sendrecv' })
          await peer.pc.setLocalDescription(await peer.pc.createOffer())
          await send(s, p.peerId, 'offer', peer.pc.localDescription.sdp)
        }
      }
      if (current !== s) return
      window.dispatchEvent(new CustomEvent('mob:workspace-room', {detail:{base:s.base,leaseId:s.lease}}))
      renderPeople(result.peers || [])
      say('Connected')
      controls()
      s.timer = setTimeout(() => poll(s), 1000)
    } catch { failed(s) }
  })
  async function toggle(kind) {
    const s = current, generation = epoch
    if (!s?.lease || s.picking) return
    const key = kind === 'mic' ? 'mic' : 'screen'
    if (s[key]) {
      const track = s[key]
      s[key] = null
      track.stop()
      if (s.room) await s.room.localParticipant.unpublishTrack(track).catch(() => {})
      for (const peer of s.peers.values()) await (key === 'mic' ? peer.audio : peer.video)?.sender.replaceTrack(null).catch(() => {})
      controls()
      return
    }
    s.picking = true
    let stream
    try {
      stream = key === 'mic' ? await navigator.mediaDevices.getUserMedia({ audio: true }) :
        await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false, monitorTypeSurfaces:'exclude' })
      if (current !== s || epoch !== generation) { stream.getTracks().forEach(t => t.stop()); return }
      const track = key === 'mic' ? stream.getAudioTracks()[0] : stream.getVideoTracks()[0]
      if (!track) throw new Error('No track')
      s[key] = track
      for (const other of stream.getTracks()) if (other !== track) other.stop()
      track.addEventListener('ended', () => { if (current === s && s[key] === track) toggle(kind).catch(() => failed(s)) }, { once: true })
      if (s.room) {
        const source = LivekitClient.Track.Source
        await s.room.localParticipant.publishTrack(track, { source: key === 'mic' ? source.Microphone : source.ScreenShare })
      } else {
        for (const peer of s.peers.values()) await (key === 'mic' ? peer.audio : peer.video)?.sender.replaceTrack(track)
      }
      if (current !== s) stream.getTracks().forEach(t => t.stop())
    } catch {
      stream?.getTracks().forEach(t => t.stop())
      if (current === s && s[key]) failed(s)
    } finally { s.picking = false; controls() }
  }
  mic.addEventListener('click', event => { event.preventDefault(); toggle('mic').catch(() => current && failed(current)) })
  share.addEventListener('click', event => { event.preventDefault(); toggle('screen').catch(() => current && failed(current)) })
  leave.addEventListener('click', event => { event.preventDefault(); stop() })
  source.addEventListener('change',renderStage)
  function focusStage(enabled) {
    document.querySelector('.workspace-room').classList.toggle('stage-focused',enabled)
    focus.setAttribute('aria-pressed',String(enabled))
    focus.textContent = enabled ? 'Restore notebook' : 'Focus stage'
  }
  focus.addEventListener('click', () => focusStage(focus.getAttribute('aria-pressed') !== 'true'))
  document.addEventListener('keydown', event => { if (event.key === 'Escape') focusStage(false) })
  window.addEventListener('pagehide', () => stop())
  controls()
})()
