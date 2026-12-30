import { askFromNote } from './ask-from-note.js';
import './handoff-panel.css';

export function mountHandoffPanel(root, {handoffs, notebook, people}) {
  const cards = new Map();
  function update() {
    const entries = handoffs.list();
    const roster = people();
    for (const [id, card] of cards) {
      if (!entries.some(entry => entry.id === id)) {
        card.remove();
        cards.delete(id);
      }
    }
    root.hidden = !entries.length;
    for (const entry of entries) {
      if (cards.has(entry.id)) continue;
      const card = document.createElement('form');
      card.className = 'handoff-card stack';
      card.innerHTML = `
        <h3></h3>
        <label>Request text<textarea required maxlength="750" rows="3"></textarea></label>
        <small>Reviewing adds this text to the current shared topic. You choose whether to send it to your agent.</small>
        <div class="row"><button type="button" data-decline>Decline</button>
          <button class="primary" type="submit">Add task and review agents</button></div>
        <small role="status"></small>`;
      const sender = roster.find(person => person.participantId === entry.sender);
      card.querySelector('h3').textContent = 'Request from ' + (sender?.label || 'Participant');
      const input = card.querySelector('textarea');
      input.value = entry.text;
      let reviewedNote;
      card.querySelector('[data-decline]').onclick = () => handoffs.remove(entry.id);
      card.onsubmit = event => {
        event.preventDefault();
        if (!handoffs.isCurrent(entry) || document.querySelector('#ask-note:modal')) return;
        const text = input.value.trim();
        if (!text) return;
        if (!reviewedNote) {
          const id = notebook.add({text, label:'Action'});
          reviewedNote = notebook.notes().find(note => note.id === id);
          input.readOnly = true;
          card.querySelector('[type=submit]').textContent = 'Review agents';
        }
        const current = () => handoffs.isCurrent(entry) &&
          notebook.notes().some(note => note.id === reviewedNote.id && note.text === reviewedNote.text && note.topic === reviewedNote.topic);
        if (!current()) {
          card.querySelector('[role=status]').textContent = 'The shared task changed. Ask from the current note to review it again.';
          return;
        }
        askFromNote(reviewedNote, [reviewedNote], undefined, {
          requestId:entry.id, isCurrent:current, onSent:() => handoffs.remove(entry.id),
        });
      };
      root.append(card);
      cards.set(entry.id,card);
    }
  }
  const timer = setInterval(() => { if (cards.size) update(); }, 1000);
  window.addEventListener('pagehide', () => clearInterval(timer));
  return update;
}
