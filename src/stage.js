import posthog from 'posthog-js';
import './stage.css';
import { mountGestures } from './gestures.js';
import './gestures.css';

// A stack of tilted rings forms the idle slate. No playback or network required.
function signalArtwork() {
  return Array.from({ length: 68 }, (_, i) => {
    const t = i / 67;
    const x = 167 + 466 * t;
    const y = 225 - 57 * Math.sin(2 * Math.PI * t);
    const tilt = -34 + 78 * t;
    const radius = 106 + 32 * Math.cos(2 * Math.PI * t);
    return `<ellipse rx="68" ry="${radius}" transform="translate(${x} ${y}) rotate(${tilt})"/>`;
  }).join('');
}

/** Mount a private, live screen stage. Only explicitly approved frames enter the notebook. */
export function mountStage(container, { getPeer, notebook, group }) {
  container.innerHTML = `
    <section class="shared-stage" aria-label="Shared screen stage">
      <div class="stage-heading"><div><span class="stage-eyebrow">01 / Room</span><h2>Shared stage</h2></div><span class="stage-badge" data-badge>Idle</span></div>
      <div class="stage-screen" data-screen>
        <video data-video autoplay playsinline muted></video><canvas data-frozen hidden></canvas>
        <div class="stage-empty" data-empty>
          <svg viewBox="0 0 800 450" aria-hidden="true" fill="none" stroke="currentColor">
            ${signalArtwork()}
          </svg>
          <span class="slate-mode">${group ? 'LiveKit' : 'Direct WebRTC'}</span>
          <strong>No screen shared</strong>
        </div>
        <div class="stage-overlay" data-overlay></div>
      </div>
      <button type="button" class="stage-secondary" data-swap hidden><span class="stage-thumbnail"><video data-secondary-video autoplay playsinline muted></video><span class="stage-thumb-pointer" data-thumb-pointer hidden></span></span><span data-secondary-label>Swap view</span></button>
      <div class="stage-actions"><a data-connect href="${group ? '#group-panel' : '#connections'}">${group ? 'Join room' : 'Connect peer'} <span aria-hidden="true">↗</span></a><button data-share>Share screen</button><button data-stop hidden>Stop sharing</button><button data-freeze disabled>Freeze view</button><button data-pin disabled>Place pin</button></div>
      <div class="stage-tools" data-tools hidden><button type="button" data-draw>Draw</button><button type="button" data-arrow>Arrow</button><button type="button" data-react>👍 React</button></div>
      <p class="stage-hint" data-hint role="status">Everyone in the room can see the tab or window you share.</p>
      <form class="stage-compose" data-compose hidden><label>Pin note <input data-text maxlength="1000" required placeholder="Describe this location"></label><button type="submit">Add pin</button><button type="button" data-cancel>Cancel</button></form>
      <div class="stage-review" data-review></div>
    </section>`;
  const $ = name => container.querySelector('[data-' + name + ']');
  const video = $('video'), frozen = $('frozen'), screen = $('screen'), overlay = $('overlay');
  let local = null, remote = null, remoteInfo = null, ownId = null, frozenView = false, primary = null;
  const secondary = $('secondary-video');
  let tool = null;
  const pointers = new Map();
  let connected = false, pinMode = false, draft = null, lastSent = 0, preview = null;
  const tell = message => { $('hint').textContent = message; };
  const send = message => {
    try { getPeer()?.sendPresence({ ...message, author: notebook.author() }); } catch { /* peer unavailable */ }
  };
  const gestures = mountGestures(screen, { sendPresence: send, getBounds: fittedBounds });
  const thumbnailGestures = mountGestures(secondary.parentElement, { getBounds: thumbnailBounds });
  const activeId = () => primary === 'local' ? ownId : remoteInfo?.stageId;
  const source = () => primary === 'local' ? local : primary === 'remote' ? remote : null;
  const otherSource = () => primary === 'local' ? remote : local;
  function updateVideos() {
    if (!source()) primary = local ? 'local' : remote ? 'remote' : null;
    const stream = source() || null, other = otherSource() || null;
    if (video.srcObject !== stream) { video.srcObject = stream; if (stream) video.play().catch(() => {}); }
    if (secondary.srcObject !== other) { secondary.srcObject = other; if (other) secondary.play().catch(() => {}); }
    $('swap').hidden = !(local && remote);
    $('secondary-label').textContent = primary === 'local' ? 'Swap to shared screen' : 'Swap to your screen';
    gestures.setStage(activeId() || null);
    thumbnailGestures.setStage((primary === 'local' ? remoteInfo?.stageId : ownId) || null);
  }
  function resetView() {
    frozenView = false; pinMode = false; draft = null; pointers.clear();
    setTool(null);
    updateVideos();
  }
  function setTool(value) {
    tool = value;
    gestures.setTool(value);
    $('draw').setAttribute('aria-pressed', String(value === 'draw'));
    $('arrow').setAttribute('aria-pressed', String(value === 'arrow'));
  }
  function refresh() {
    const has = !!source();
    $('empty').hidden = has;
    video.hidden = !has || frozenView;
    frozen.hidden = !has || !frozenView;
    $('badge').textContent = frozenView ? 'View frozen' : primary === 'local' && ownId ? 'Presenting' : has ? 'Viewing live' : 'Idle';
    $('share').hidden = !!ownId;
    $('connect').hidden = connected;
    $('share').disabled = !connected;
    $('tools').hidden = !has || !activeId();
    $('stop').hidden = !ownId;
    $('freeze').disabled = !has;
    $('freeze').textContent = frozenView ? 'Resume view' : 'Freeze view';
    $('pin').disabled = !has || !activeId();
    $('pin').textContent = pinMode ? 'Cancel pin' : 'Place pin';
    screen.classList.toggle('placing', pinMode);
    $('compose').hidden = !draft;
    renderMarkers();
    renderReview();
  }
  $('swap').onclick = () => {
    if (!local || !remote) return;
    primary = primary === 'local' ? 'remote' : 'local';
    resetView(); refresh(); tell('Primary view switched locally.');
  };
  async function stopShare() {
    const stream = local, peer = getPeer();
    if (!stream) return;
    local = null; ownId = null; preview = null;
    stream.getTracks().forEach(track => track.stop());
    send({ type: 'stage-stop' });
    if (primary === 'local') { primary = null; resetView(); }
    else updateVideos();
    refresh(); tell('Your screen sharing stopped.');
    try { await peer?.setVideo(null); } catch (error) { tell(error.message); }
  }
  $('share').onclick = async () => {
    try {
      const peer = getPeer();
      if (!connected || !peer) throw Error('Connect to the room first.');
      if (!navigator.mediaDevices?.getDisplayMedia) throw Error('Screen capture is unavailable in this browser.');
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      if (!connected || getPeer() !== peer) { stream.getTracks().forEach(t => t.stop()); return; }
      local = stream; ownId = crypto.randomUUID();
      if (!primary) primary = 'local';
      updateVideos();
      const track = stream.getVideoTracks()[0];
      track.addEventListener('ended', () => { if (local === stream) stopShare(); }, { once: true });
      await peer.setVideo(track, ownId);
      if (local !== stream || !connected || getPeer() !== peer) return;
      send({ type: 'stage-share', stageId: ownId });
      posthog.capture('mob_screen_share_started', { transport: group ? 'livekit' : 'direct' });
      refresh(); tell('Your screen is shared. Frame attachments require your approval.');
    } catch (error) {
      if (local) await stopShare();
      tell(error.message || 'Screen sharing was cancelled.');
    }
  };
  $('stop').onclick = stopShare;
  $('freeze').onclick = () => {
    if (!source()) return;
    if (!frozenView) {
      if (!video.videoWidth) { tell('Wait for a screen frame to arrive.'); return; }
      frozen.width = video.videoWidth; frozen.height = video.videoHeight;
      frozen.getContext('2d').drawImage(video, 0, 0);
    }
    frozenView = !frozenView;
    refresh(); tell(frozenView ? 'Only your view is frozen.' : 'Your view is live.');
  };
  $('pin').onclick = () => {
    setTool(null); pinMode = !pinMode; draft = null;
    refresh(); tell(pinMode ? 'Click a location on the shared screen.' : 'Pin placement cancelled.');
  };
  $('draw').onclick = () => { pinMode = false; draft = null; setTool(tool === 'draw' ? null : 'draw'); refresh(); };
  $('arrow').onclick = () => { pinMode = false; draft = null; setTool(tool === 'arrow' ? null : 'arrow'); refresh(); };
  $('react').onclick = () => gestures.react('👍');
  $('cancel').onclick = () => { draft = null; pinMode = false; refresh(); };
  function thumbnailBounds() {
    const rect = secondary.getBoundingClientRect(), width = secondary.videoWidth, height = secondary.videoHeight;
    if (!width || !height || !rect.width || !rect.height) return null;
    const scale = Math.min(rect.width / width, rect.height / height);
    const w = width * scale, h = height * scale;
    return { left: rect.left + (rect.width - w) / 2, top: rect.top + (rect.height - h) / 2, width: w, height: h };
  }
  function fittedBounds() {
    if (!source()) return null;
    const element = frozenView ? frozen : video;
    const rect = element.getBoundingClientRect();
    const width = frozenView ? frozen.width : video.videoWidth;
    const height = frozenView ? frozen.height : video.videoHeight;
    if (!width || !height || !rect.width || !rect.height) return null;
    const scale = Math.min(rect.width / width, rect.height / height);
    const w = width * scale, h = height * scale;
    return { left: rect.left + (rect.width - w) / 2, top: rect.top + (rect.height - h) / 2, width: w, height: h };
  }
  function point(event) {
    const bounds = fittedBounds();
    if (!bounds) return null;
    const { left, top, width: w, height: h } = bounds;
    const x = (event.clientX - left) / w, y = (event.clientY - top) / h;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return { x, y, left, top, w, h };
  }
  screen.addEventListener('pointermove', event => {
    const p = point(event), now = Date.now();
    if (!p || !activeId() || now - lastSent < 50) return;
    lastSent = now;
    send({ type: 'stage-pointer', stageId: activeId(), x: p.x, y: p.y });
  });
  screen.addEventListener('pointerleave', () => send({ type: 'stage-pointer-out', stageId: activeId() }));
  screen.addEventListener('click', event => {
    if (!pinMode || !activeId()) return;
    const p = point(event);
    if (!p) return;
    draft = { x: p.x, y: p.y, stageId: activeId() };
    pinMode = false; $('text').value = ''; refresh(); $('text').focus();
  });
  $('compose').onsubmit = event => {
    event.preventDefault();
    const text = $('text').value.trim();
    if (!text || !draft || draft.stageId !== activeId()) return;
    notebook.add({ text, pin: draft });
    draft = null; refresh(); tell('Pin added to the shared notebook.');
  };
  function renderMarkers() {
    overlay.replaceChildren();
    const thumbPointer = $('thumb-pointer');
    const otherId = primary === 'local' ? remoteInfo?.stageId : ownId;
    for (const [author, cursor] of pointers) {
      if (Date.now() - cursor.time >= 1800) pointers.delete(author);
    }
    const pointer = [...pointers.values()].findLast(cursor => cursor.stageId === otherId);
    thumbPointer.hidden = true;
    if (pointer &&
        Number.isFinite(pointer.x) && Number.isFinite(pointer.y) && pointer.x >= 0 && pointer.x <= 1 && pointer.y >= 0 && pointer.y <= 1) {
      const rect = secondary.getBoundingClientRect(), width = secondary.videoWidth, height = secondary.videoHeight;
      if (width && height && rect.width && rect.height) {
        const scale = Math.min(rect.width / width, rect.height / height);
        const w = width * scale, h = height * scale;
        thumbPointer.style.left = ((rect.width - w) / 2 + pointer.x * w) + 'px';
        thumbPointer.style.top = ((rect.height - h) / 2 + pointer.y * h) + 'px';
        thumbPointer.textContent = pointer.author || 'Peer';
        thumbPointer.hidden = false;
      }
    }
    if (!source()) return;
    const element = frozenView ? frozen : video;
    const rect = element.getBoundingClientRect(), base = screen.getBoundingClientRect();
    const width = frozenView ? frozen.width : video.videoWidth, height = frozenView ? frozen.height : video.videoHeight;
    if (!width || !height || !rect.width || !rect.height) return;
    const scale = Math.min(rect.width / width, rect.height / height);
    const w = width * scale, h = height * scale;
    const left = rect.left - base.left + (rect.width - w) / 2, top = rect.top - base.top + (rect.height - h) / 2;
    function marker(x, y, label, kind) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) return;
      const el = document.createElement('span');
      el.className = 'stage-marker ' + kind;
      el.style.left = (left + x * w) + 'px'; el.style.top = (top + y * h) + 'px';
      el.textContent = label; overlay.append(el);
    }
    notebook.notes().filter(n => n.pin?.stageId === activeId()).forEach((n, i) => marker(n.pin.x, n.pin.y, String(i + 1), 'pin'));
    if (draft && draft.stageId === activeId()) marker(draft.x, draft.y, '+', 'pin');
    for (const cursor of pointers.values()) {
      if (cursor.stageId === activeId()) marker(cursor.x, cursor.y, cursor.author || 'Peer', 'cursor');
    }
  }
  function captureFrame() {
    const localVideo = primary === 'local' ? video : secondary;
    if (!local || !localVideo.videoWidth) throw Error('No local presentation frame is available.');
    const canvas = document.createElement('canvas');
    let scale = Math.min(1, 960 / localVideo.videoWidth);
    let data;
    for (let attempt = 0; attempt < 12; attempt++) {
      canvas.width = Math.max(1, Math.round(localVideo.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(localVideo.videoHeight * scale));
      canvas.getContext('2d').drawImage(localVideo, 0, 0, canvas.width, canvas.height);
      data = canvas.toDataURL('image/jpeg', 0.75);
      if (data.length <= 90000) return data;
      scale *= 0.75;
    }
    throw Error('Unable to make a sufficiently small preview.');
  }
  function renderReview() {
    const review = $('review');
    review.replaceChildren();
    if (!ownId) return;
    const candidates = notebook.notes().filter(n => n.pin?.stageId === ownId && !n.image);
    if (!candidates.length) return;
    const title = document.createElement('strong'); title.textContent = 'Frame attachments'; review.append(title);
    const detail = document.createElement('p'); detail.textContent = 'Preview a current frame before approving it. Approved images are saved to the shared notebook and may be sent to their Hermes or Codex providers.'; review.append(detail);
    for (const note of candidates) {
      const row = document.createElement('div'); row.className = 'stage-review-row';
      const label = document.createElement('span'); label.textContent = note.text;
      row.append(label);
      const button = document.createElement('button'); button.textContent = 'Preview frame';
      button.onclick = () => {
        try { preview = { id: note.id, image: captureFrame() }; renderReview(); }
        catch (error) { tell(error.message); }
      };
      row.append(button); review.append(row);
      if (preview?.id === note.id) {
        const img = document.createElement('img'); img.src = preview.image; img.alt = 'Local frame preview'; review.append(img);
        const approve = document.createElement('button'); approve.textContent = 'Approve attachment';
        approve.onclick = () => {
          if (!local || ownId !== note.pin.stageId || !preview || preview.id !== note.id) return;
          const image = preview.image; preview = null;
          notebook.attach(note.id, image); renderReview(); tell('Frame attached to the shared notebook.');
        };
        const cancel = document.createElement('button'); cancel.textContent = 'Discard preview';
        cancel.onclick = () => { preview = null; renderReview(); };
        review.append(approve, cancel);
      }
    }
  }
  video.addEventListener('loadedmetadata', renderMarkers);
  new ResizeObserver(renderMarkers).observe(screen);
  setInterval(renderMarkers, 1000);
  notebook.subscribe(() => { renderMarkers(); renderReview(); });
  refresh();
  return {
    onVideo(stream, stageId) {
      if (stream && stageId) remoteInfo = { stageId };
      const changed = remote !== (stream || null);
      remote = stream || null;
      if (!remote) remoteInfo = null;
      if (changed && primary === 'remote') { primary = null; resetView(); }
      else updateVideos();
      refresh();
    },
    onPresence(message) {
      if (!message || typeof message !== 'object') return;
      if (message.kind === 'gestures') { gestures.receive(message); thumbnailGestures.receive(message); return; }
      if (message.type === 'stage-share' && typeof message.stageId === 'string') {
        remoteInfo = { stageId: message.stageId };
        updateVideos(); refresh();
      } else if (message.type === 'stage-stop') {
        remoteInfo = null; pointers.clear();
        if (primary === 'remote') { primary = null; resetView(); }
        refresh();
      } else if (message.type === 'stage-pointer' && (message.stageId === activeId() || message.stageId === ownId || message.stageId === remoteInfo?.stageId)) {
        const author = typeof message.author === 'string' ? message.author : 'Peer';
        pointers.delete(author);
        if (pointers.size >= 64) pointers.delete(pointers.keys().next().value);
        pointers.set(author, { ...message, author, time: Date.now() });
        renderMarkers();
      } else if (message.type === 'stage-pointer-out' && pointers.get(message.author)?.stageId === message.stageId) {
        pointers.delete(message.author);
        renderMarkers();
      }
    },
    onStatus(status) {
      connected = status === 'Connected';
      if (!connected) {
        if (local) local.getTracks().forEach(t => t.stop());
        local = null; ownId = null; remote = null; remoteInfo = null; primary = null; preview = null;
        resetView();
      } else if (ownId) send({ type: 'stage-share', stageId: ownId });
      refresh();
    }
  };
}
