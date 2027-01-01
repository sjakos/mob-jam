import posthog from 'posthog-js';
import './group-panel.css';

export function mountGroupPanel(container, { group, doc, stage, setPeer, voice, presence, onMicrophone = () => {}, onLocalMicrophone = () => {}, onMicrophoneClear = () => {}, onHandoff = () => {}, onHandoffClear = () => {} }) {
  container.innerHTML = `
    <div class="row group-heading"><span class="group-light"></span><strong data-room></strong>
      <span data-size></span><small data-server></small><span class="spacer"></span><button type="button" data-leave hidden>Leave room</button></div>
    <form data-join>
      <p>Joining shares this room’s board and notebook with current and future participants. The LiveKit operator can read shared data and media.</p>
      <div class="row"><input type="password" aria-label="LiveKit invitation" autocomplete="off" required placeholder="Paste your LiveKit invitation">
        <button class="primary" type="submit">Join room</button></div>
      <small>Your agents stay local. <a href="#connections">Connect your gateway</a> to request a review.</small>
    </form>
    <div data-members hidden><div data-roster></div>
      <label>Watch <select aria-label="Watch a screen" data-watch></select></label>
    </div>
    <small data-group-error role="status"></small>`;
  const find = name => container.querySelector('[data-' + name + ']');
  const form = find('join'), token = form.querySelector('input'), watch = find('watch');
  const pill = document.getElementById('peer-pill');
  find('room').textContent = group.room + ' · ' + group.identity;
  find('server').textContent = new URL(group.url).host;
  let connection, attempt = 0;
  function roster(peers, selected) {
    voice.roster(peers.map(p => p.identity));
    presence?.roster(peers);
    find('size').textContent = (peers.length + 1) + ' in room';
    const labels = peers.map(p => {
      const tag = document.createElement('span');
      tag.textContent = p.identity + (p.sharing ? ' · presenting' : '');
      tag.className = p.sharing ? 'presenting' : '';
      return tag;
    });
    find('roster').replaceChildren(...labels);
    watch.replaceChildren(new Option('No remote screen', ''), ...peers.filter(p => p.sharing).map(p => new Option(p.identity, p.identity)));
    watch.value = selected;
  }
  function status(text) {
    const joined = text === 'Connected', off = text === 'Disconnected';
    pill.textContent = off ? 'Group offline' : text;
    container.dataset.state = text;
    form.hidden = !off;
    find('leave').hidden = off;
    find('members').hidden = !joined;
    if (!joined) find('size').textContent = '';
    if (text !== "Connected") onHandoffClear();
    voice.status(text);
    presence?.status(text);
    stage.onStatus(text);
  }
  function leave() {
    attempt++;
    const old = connection;
    connection = undefined;
    setPeer(undefined);
    old?.close();
    onMicrophoneClear();
    token.value = '';
    status('Disconnected');
  }
  status('Disconnected');
  watch.onchange = () => connection?.select(watch.value);
  find('leave').onclick = leave;
  window.addEventListener('pagehide', leave);
  form.onsubmit = async event => {
    event.preventDefault();
    const current = ++attempt;
    const invitation = token.value.trim();
    token.value = '';
    find('group-error').textContent = '';
    status('Joining');
    try {
      const { createGroupPeer } = await import('./group-peer.js');
      if (current !== attempt) return;
      connection = createGroupPeer(doc, {
        ...group,
        onStatus(text) {
          if (current !== attempt) return;
          if (text === 'Disconnected') leave();
          else status(text);
        },
        onRoster(peers, selected) { if (current === attempt) roster(peers, selected); },
        onVoice(id, message) { if (current === attempt) voice.receive(id, message); },
        onHandoff(id, message) { if (current === attempt) onHandoff(id, message); },
        onAudio(id, track, generation) {
          if (current !== attempt) return;
          voice.audio(id, track);
          onMicrophone(id, track, generation);
        },
        onLocalAudio(track, generation) {
          if (current === attempt) onLocalMicrophone(track, generation);
        },
        onVideo(stream, id) { if (current === attempt) stage.onVideo(stream, id); },
        onPresence(message) {
          if (current !== attempt) return;
          if (message.kind === 'participant-presence') presence?.receive(message.author, message);
          else stage.onPresence(message);
        },
        onError(message) { if (current === attempt) find('group-error').textContent = message; },
      });
      setPeer(connection);
      await connection.join(invitation);
      if (current === attempt) posthog.capture('mob_group_room_joined');
    } catch {
      if (current !== attempt) return;
      leave();
      find('group-error').textContent = 'Unable to join. Check the server and use a current invitation for this room and identity.';
    }
  };
}
