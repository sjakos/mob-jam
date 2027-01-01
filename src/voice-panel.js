import posthog from 'posthog-js';
import { createVoiceGraph } from './voice-graph.js';
import { createRoomConsent } from './room-consent.js';
import './voice-panel.css';

export function mountVoice(container, {getPeer, group, configured, live}) {
  container.innerHTML = `
    <div class="row">
      <strong>Room voice</strong><span data-mic-state>Mic off</span>
      <span class="spacer"></span>
      <button type="button" data-join-voice class="primary">Join voice</button>
      <button type="button" data-mute hidden>Mute</button>
      <button type="button" data-leave-voice hidden>Leave voice</button>
    </div>
    <small data-audio-info></small>
    <div data-ai>
      <div class="row"><strong>Ambient facilitator</strong><span data-ai-state>Off</span></div>
      <p data-explain></p>
      <div class="row">
        <label data-option><input type="checkbox" data-ai-screen> Include a tab or window I select</label>
        <button data-request>Request consent</button>
        <button data-allow class="primary">Allow for this session</button>
        <button data-begin class="primary">Start facilitator</button>
        <button data-end></button>
      </div>
    </div>
    <small role="status" data-voice-error></small>`;
  const el = name => container.querySelector('[data-' + name + ']');
  const remote = new Map();
  let members = new Set(), connected = false, graph, mic, muted = false, vote;
  const warn = text => { el('voice-error').textContent = text; };
  const consent = createRoomConsent({
    identity: group?.identity,
    send: message => {
      try { return getPeer()?.sendVoice(message); } catch { return false; }
    },
    change(next) {
      const stop = vote?.active && !vote.owner && !next;
      vote = next;
      if (stop) live?.stopRoom();
      render();
    },
  });
  function render() {
    container.hidden = !connected;
    el('join-voice').hidden = !!graph;
    el('leave-voice').hidden = !graph;
    el('mute').hidden = !mic;
    el('mute').textContent = muted ? 'Unmute' : 'Mute';
    el('mic-state').textContent = mic ? (muted ? 'Muted' : 'Mic live') : graph ? 'Connecting…' : 'Mic off';
    el('mic-state').dataset.live = !!mic && !muted;
    el('audio-info').textContent = mic ?
      (remote.size ? 'Voice connected with ' + [...remote.keys()].join(', ') : 'Waiting for others to join voice.') :
      'Join to hear others and share your microphone with the room. Headphones recommended.';
    const canRequest = !!mic && configured && members.size > 0;
    el('ai').hidden = !vote && !canRequest;
    el('option').hidden = el('request').hidden = !!vote || !canRequest;
    el('allow').hidden = !vote?.owner || vote.approved;
    el('begin').hidden = !vote?.ready || vote.active;
    el('end').hidden = !vote;
    el('end').textContent = vote?.owner ? vote.approved ? 'Withdraw consent' : 'Decline' :
      vote?.active ? 'Stop facilitator' : 'Cancel request';
    el('ai-state').textContent = !vote ? 'Off' : vote.active ? 'AI enabled' :
      vote.owner ? vote.approved ? 'You agreed · waiting' : 'Consent requested' :
      vote.count + ' of ' + vote.total + ' agreed';
    el('ai-state').dataset.live = !!vote?.active;
    const screen = vote ? vote.screen : el('ai-screen').checked;
    const who = vote?.owner || 'You';
    el('explain').textContent = who + (vote?.owner ? ' hosts' : ' host') +
      ' this session. OpenAI receives the room’s unmuted microphones' +
      (screen ? ' and the host’s selected window or tab' : ' only') +
      '. The host sees private captions and suggestions. Everyone must agree. Anyone can stop it.' +
      (!vote ? ' Requesting consent counts as your agreement.' : '');
  }
  function leave() {
    consent.end();
    const old = graph;
    graph = mic = undefined;
    muted = false;
    old?.close();
    if (old) getPeer()?.setAudio(null).catch(() => {});
    render();
  }
  el('join-voice').onclick = async () => {
    if (!connected || graph) return;
    warn('');
    const current = graph = createVoiceGraph();
    const peer = getPeer();
    render();
    try {
      for (const [id, track] of remote) current.remote(id,track);
      const track = await current.join();
      if (current !== graph) return;
      track.addEventListener('ended', () => { if (current === graph) leave(); }, {once:true});
      await peer.setAudio(track);
      if (current !== graph) return;
      mic = track;
      posthog.capture('mob_voice_joined', { transport: group ? 'livekit' : 'direct' });
      render();
    } catch {
      if (current !== graph) return;
      leave();
      warn('Voice unavailable. Check microphone permission and the room connection, then try again.');
    }
  };
  el('mute').onclick = () => {
    muted = !muted;
    graph.mute(muted);
    render();
  };
  el('leave-voice').onclick = leave;
  el('ai-screen').onchange = render;
  function bridgeReady() {
    if (live?.ready()) { warn(''); return true; }
    warn('Connect your local agent gateway under Connect first.');
    return false;
  }
  el('request').onclick = () => {
    if (mic && bridgeReady()) consent.request(el('ai-screen').checked);
  };
  el('allow').onclick = consent.allow;
  el('end').onclick = () => consent.end();
  el('begin').onclick = () => {
    if (!mic || !bridgeReady() || !consent.start()) return;
    try { live.startRoom(graph.mix(), vote.screen, () => consent.end()); }
    catch { consent.end(); warn('Unable to start room audio.'); }
  };
  setInterval(() => consent.pulse(), 3000);
  function roster(ids) {
    consent.roster(ids);
    members = new Set(ids);
    for (const id of remote.keys()) if (!members.has(id)) audio(id, null);
    render();
  }
  function audio(id,track) {
    if (track && (!connected || !members.has(id))) return;
    if (track) remote.set(id, track); else remote.delete(id);
    graph?.remote(id, track);
    render();
  }
  function status(text) {
    connected = text === 'Connected';
    live?.setRoom(!!group || connected || text.startsWith('Waiting'));
    if (!connected) {
      leave();
      roster([]);
      warn('');
    } else if (!group) roster(['peer']);
    render();
  }
  window.addEventListener('pagehide', () => status('Disconnected'));
  status('Disconnected');
  return { roster, status, audio, receive: consent.receive };
}
