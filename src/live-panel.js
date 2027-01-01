import posthog from 'posthog-js';
import { gatewayHeaders } from './gateway-headers.js';
import { connectLive } from './live-media.js';

export function mountFacilitator(parent, { configured, ambient }) {
  const panel = document.createElement('section');
  panel.className = 'facilitator';
  panel.innerHTML = `
    <div class="row"><h2>Live facilitator</h2><span class="tag">GPT-Live-1.2</span>
      <span class="spacer"></span><strong id="capture-state" role="status">Off</strong></div>
    <p id="live-scope">OpenAI receives your microphone and selected tab or window. Share only the app under review.
      Keep this room, credentials and private drafts out of the capture.</p>
    <details><summary>Where the data goes</summary>
      <p>Mob keeps recent captions and drafts in this tab. No media is recorded by Mob.
      OpenAI processes the stream under your API data settings. Pause ends the connection and keeps drafts.
      Stop also clears private drafts. Neither retracts sent data or cancels approved jobs.</p>
      <p>Publishing saves the edited card on the local host and connected replicas, including IndexedDB.
      Selected workers send the card to their configured model providers. Their replies appear in Delegate work.
      Live media and raw transcripts are not attached to worker jobs.</p>
    </details>
    <label><input id="live-quiet" type="checkbox" checked> Quiet mode · mute facilitator audio</label>
    <p>Human captions can suggest tasks and links in the private stage inbox. Review before sharing. Stop clears suggestions.</p>
    <label><input id="consented" type="checkbox"> Everyone agrees to sharing this mic and screen with OpenAI.</label>
    <div class="row"><button id="live-start" class="primary" disabled>Start sharing</button>
      <button id="live-pause" disabled>Pause</button><button id="live-stop">Stop &amp; clear</button>
      <button id="new-draft">Draft manually</button></div>
    <p class="muted" id="live-hint"></p>
    <div class="caption" id="captions"></div><div id="drafts" class="stack"></div>`;
  parent.prepend(panel);
  const el = id => panel.querySelector('#' + id);
  const start = el('live-start'), consent = el('consented'), state = el('capture-state');
  let inRoom = false;
  let session, caller = '', speaker = '';
  const seen = new Set();
  const bridge = () => document.getElementById('bridge-status').textContent === 'Bridge connected'
    && document.getElementById('bridge-token').value;
  const hint = el('live-hint');
  hint.textContent = configured ? 'Connect the local gateway first. Ask to capture a finding, then review it here.'
    : 'No OPENAI_API_KEY on this host. Manual drafts are available.';
  function reset(message, clear = false) {
    const previous = session;
    session = undefined;
    previous?.controller.abort();
    previous?.connection?.close();
    caller = speaker = el('captions').textContent = '';
    seen.clear();
    if (clear) ambient.clear(); else ambient.pause();
    if (clear) el('drafts').replaceChildren();
    consent.checked = false;
    start.disabled = el('live-pause').disabled = true;
    state.dataset.active = 'false';
    state.textContent = message;
    previous?.onRoomEnd?.();
  }
  function draft(text, delegationId, source = session) {
    const form = document.createElement('form');
    form.className = 'stack draft';
    form.innerHTML = `
      <div class="row"><strong>Private draft</strong>
        <select name="kind" aria-label="Card type"><option>observation</option><option>requirement</option><option>decision</option></select>
        <select name="focus" aria-label="Related object"><option value="object-brief">Design brief</option><option value="object-board">Shared board</option></select>
      </div>
      <textarea required maxlength="3000" aria-label="Review draft" placeholder="Correct the finding before publishing"></textarea>
      <div class="row"><span>Request review</span>
        <label><input type="checkbox" name="agents" value="agent-alpha"> Hermes</label>
        <label><input type="checkbox" name="agents" value="agent-beta"> Codex</label></div>
      <div class="row"><button class="primary" type="submit">Publish card</button>
        <button type="button" class="dismiss">Discard</button></div><small role="status"></small>`;
    const area = form.querySelector('textarea');
    area.value = text.slice(-3000);
    const id = crypto.randomUUID();
    const send = content => {
      if (delegationId && source && source === session) {
        try { source.connection?.send({ type: 'session.thinking.append', event_id: crypto.randomUUID(), delegation_id: delegationId, content }); }
        catch { /* The room remains authoritative after a media disconnect. */ }
      }
    };
    form.querySelector('.dismiss').onclick = () => { send('Draft discarded.'); form.remove(); };
    form.onchange = () => {
      const agents = [...form.querySelectorAll('input:checked')].map(i => i.parentElement.textContent.trim());
      form.querySelector('[type=submit]').textContent = agents.length ? 'Publish & run ' + agents.join(' + ') : 'Publish card';
    };
    form.onsubmit = async event => {
      event.preventDefault();
      const token = bridge();
      const status = form.querySelector('small');
      if (!token) { status.textContent = 'Connect the local gateway before publishing.'; return; }
      if (!area.value.trim()) { status.textContent = 'Enter a finding.'; return; }
      const data = new FormData(form);
      const body = { id, text: area.value, kind: data.get('kind'), focusId: data.get('focus'), agents: data.getAll('agents') };
      for (const control of form.elements) control.disabled = true;
      try {
        const response = await fetch('/live/approve', {
          method: 'POST', headers: gatewayHeaders(token),
          body: JSON.stringify(body),
        });
        if (!response.ok) throw new Error();
        document.dispatchEvent(new CustomEvent('mob:dispatched', { detail: (await response.json()).tasks }));
        send(body.agents.length ? 'Card published. Reviews requested, results pending.' : 'Card published.');
        if (body.agents.length) posthog.capture('mob_agent_review_requested', { source: 'facilitator_card', mode: body.kind, agent_count: body.agents.length });
        form.remove();
      } catch {
        status.textContent = 'Publication unconfirmed. Check the board and bridge before retrying.';
        for (const control of form.elements) control.disabled = false;
      }
    };
    el('drafts').prepend(form);
    send('A private draft awaits human review. No shared action yet.');
  }
  el('new-draft').onclick = () => draft(caller || speaker);
  const quiet = el('live-quiet');
  quiet.onchange = () => session?.connection?.setMuted(quiet.checked);
  el('live-stop').onclick = () => reset('Off', true);
  el('live-pause').onclick = () => reset('Paused');
  consent.onchange = () => {
    if (!consent.checked && session) reset('Paused');
    start.disabled = !configured || !consent.checked || !!session;
  };
  window.addEventListener('pagehide', () => reset('Off', true));
  start.onclick = () => { if (!inRoom && consent.checked) begin(); };
  async function begin(roomAudio, includeScreen = true, onRoomEnd) {
    const token = bridge();
    if (!token) { hint.textContent = 'Connect the local gateway first.'; return; }
    if (!configured || session || inRoom !== !!roomAudio) return;
    const current = { onRoomEnd, controller: new AbortController() };
    session = current;
    start.disabled = true;
    el('live-pause').disabled = false;
    state.dataset.active = 'true';
    state.textContent = 'Connecting';
    hint.textContent = 'Pause to end capture. Recheck consent to start a new session.';
    function onEvent(event) {
      if (current !== session) return;
      if (event.type === 'session.started') state.textContent = roomAudio ? (includeScreen ? 'Room audio + screen' : 'Room audio') : 'Sharing mic + screen';
      if (event.type === 'error' || event.type === 'session.ended') return reset('Session ended');
      if (typeof event.delta === 'string') {
        if (event.type === 'session.input_transcript.delta') {
          caller = (caller + event.delta).slice(-1400);
          ambient.push(event.delta);
        }
        if (event.type === 'session.output_transcript.delta') speaker = (speaker + event.delta).slice(-1400);
        el('captions').textContent = [caller, speaker].filter(Boolean).join(' · ');
      }
      if (event.type === 'session.delegation.created' && event.delegation?.target === 'client') {
        const id = event.delegation.id;
        if (!id || seen.has(id)) return;
        seen.add(id);
        draft([caller, speaker].filter(Boolean).join('\n'), id);
        caller = speaker = el('captions').textContent = '';
      }
    }
    try {
      current.connection = await connectLive({ token, roomAudio, includeScreen, muted: quiet.checked, signal: current.controller.signal, onEvent,
        onEnd: () => { if (session === current) reset('Sharing ended'); } });
      if (session !== current) current.connection.close();
      else current.connection.setMuted(quiet.checked);
    } catch {
      if (session === current) reset('Could not connect. Choose a tab or window and check mic permissions and API access.');
    }
  }
  const original = el('live-scope').textContent;
  return {
    ready: () => !!(configured && inRoom && !session && bridge()),
    setRoom(value) {
      if (value === inRoom) return;
      inRoom = value;
      reset('Off');
      consent.parentElement.hidden = start.hidden = inRoom;
      el('live-scope').textContent = inRoom ?
        'Use Room voice to request permission from every participant. Captions and suggestions stay in the host tab until reviewed.' : original;
    },
    startRoom: begin,
    stopRoom() { if (session?.onRoomEnd) reset('Room facilitation stopped'); },
  };
}
