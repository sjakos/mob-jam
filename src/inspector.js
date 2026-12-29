import { askFromNote } from './ask-from-note.js';

export function mountInspector(panel, { notebook, shell, feed }) {
  panel.innerHTML = `
    <div class="row"><button data-back>← Back</button><span class="spacer"></span><small>Shared detail</small></div>
    <div class="inspector-body">
      <small data-meta></small><h3></h3><p data-result></p>
      <section data-source><small></small><p></p><img hidden alt="Approved frame"></section>
      <button data-ask-source>Ask agent</button>
    </div>`;
  const find = selector => panel.querySelector(selector);
  let events = [], people = [], selected, trigger;
  const source = () => {
    const event = events.find(e => e.id === selected);
    return event?.noteId && notebook.notes().find(n => n.id === event.noteId);
  };
  function render() {
    if (!selected) return;
    const event = events.find(e => e.id === selected);
    const note = source();
    const owner = people.find(p => p.participantId === event?.ownerId);
    const agent = { 'agent-alpha':'Hermes', 'agent-beta':'Codex' }[event?.agentId] || event?.agentId;
    const labels = event?.runId
      ? [agent, event.status, owner ? 'Reported by ' + owner.label : 'Owner unknown',
        event.requester && 'Requested by ' + event.requester]
      : [event?.kind, note?.author, note?.topicTitle];
    find('[data-meta]').textContent = labels.filter(Boolean).join(' · ');
    find('h3').textContent = event?.title || 'Item unavailable';
    find('[data-result]').textContent = event?.detail || '';
    find('[data-source]').hidden = !event?.noteId;
    find('[data-source] small').textContent = note ? (event.runId ? 'Source · ' + note.topicTitle : '') : 'Source unavailable';
    find('[data-source] p').textContent = note && event.runId ? note.text : '';
    const image = find('img');
    const approved = note?.pin && /^data:image\/(png|jpeg);base64,/.test(note.image);
    image.hidden = !approved;
    if (approved && image.getAttribute('src') !== note.image) image.src = note.image;
    if (!approved) image.removeAttribute('src');
    find('[data-ask-source]').hidden = !note;
  }
  function back() {
    selected = undefined;
    panel.hidden = true;
    feed.hidden = false;
    const target = trigger?.isConnected ? trigger : feed.querySelector('button') || document.querySelector('[data-focus-stage]');
    target.focus();
    trigger = undefined;
  }
  find('[data-back]').onclick = back;
  find('[data-ask-source]').onclick = () => {
    const note = source();
    if (note) askFromNote(note, notebook.notes());
  };
  panel.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); back(); }
  });
  return {
    inspect(id, origin) {
      shell.focusStage(false);
      selected = id;
      trigger = origin;
      feed.hidden = true;
      panel.hidden = false;
      render();
      find('.inspector-body').scrollTop = 0;
      find('[data-back]').focus({preventScroll:true});
      panel.scrollIntoView({block:'nearest'});
    },
    update(roster, activity) {
      people = roster;
      events = activity.all;
      render();
    },
  };
}
