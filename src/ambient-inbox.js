import './ambient-inbox.css';

const titles = {
  decision: 'Decision', park: 'Park for later', recall: 'Related context',
  document: 'Document', research: 'Research', options: 'Explore options', critique: 'Critique',
};
const workers = { 'agent-alpha': 'Hermes', 'agent-beta': 'Codex' };
const limit = 6;

export function mountInbox(container, { onManual, onOpen, onApprove, onClear, people = () => [] }) {
  const root = document.createElement('details');
  root.className = 'ambient-inbox';
  root.dataset.ambientInbox = '';
  root.innerHTML = `
    <summary><span class="ambient-heading"><svg class="ambient-mark" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6">
      <path d="M2 11l3-7h10l3 7v5H2zM2 11h5l1 2h4l1-2h5"/>
    </svg>
      <span>Suggestion inbox <small>Private · this tab</small></span></span>
      <span class="ambient-count" data-ambient-count>0</span></summary>
    <div class="ambient-body">
      <p class="ambient-help">Suggestions stay here until you choose to share. Review the destination and context before approving.</p>
      <div class="ambient-list" data-ambient-list></div>
      <p class="ambient-empty" data-ambient-empty>No suggestions yet.</p>
      <form class="ambient-manual" data-ambient-manual>
        <label>Suggest from text<textarea rows="2" maxlength="1200" required placeholder="Paste a thought or request…"></textarea></label>
        <button type="submit" data-ambient-detect>Check text</button>
        <small role="status" data-ambient-status></small>
      </form>
      <button type="button" class="ambient-clear" data-ambient-clear>Clear inbox</button>
    </div>`;
  container.append(root);
  const find = selector => root.querySelector(selector);
  const list = find('[data-ambient-list]');
  const count = find('[data-ambient-count]');
  const empty = find('[data-ambient-empty]');
  const status = find('[data-ambient-status]');
  const manual = find('[data-ambient-manual]');
  const input = manual.querySelector('textarea');

  function refresh() {
    count.textContent = String(list.children.length);
    empty.hidden = !!list.children.length;
    find('[data-ambient-clear]').disabled = !list.children.length && !input.value;
  }
  function clear() {
    list.replaceChildren();
    input.value = '';
    status.textContent = '';
    refresh();
    onClear?.();
  }
  find('[data-ambient-clear]').onclick = clear;
  input.oninput = refresh;
  manual.onsubmit = event => {
    event.preventDefault();
    const value = input.value.trim();
    if (!value) return;
    if (onManual?.(value)) {
      input.value = '';
      status.textContent = 'Suggestion added.';
    } else {
      status.textContent = 'No suggestion detected. Try a decision, question, or follow-up request.';
    }
    refresh();
  };

  function add({ context: earlier, ...cue }) {
    if (!cue.text) return;
    // Preserve an actively edited card when the queue fills.
    if (list.children.length >= limit) {
      const oldest = [...list.children].reverse().find(card => !card.contains(document.activeElement));
      if (!oldest) return;
      oldest.remove();
    }
    const id = ++sequence;
    const card = document.createElement('article');
    card.className = 'ambient-card';
    card.dataset.ambientCue = '';
    card.innerHTML = `
      <div class="ambient-card-head"><strong data-ambient-kind></strong><button type="button" data-ambient-dismiss aria-label="Dismiss suggestion">×</button></div>
      <p class="ambient-destination" data-ambient-topic></p>
      <label>Review text<textarea rows="3" maxlength="4000" data-ambient-text></textarea></label>
      <div class="ambient-related" data-ambient-related></div>
      <div class="ambient-actions"><button type="button" class="ambient-approve" data-ambient-approve></button><small role="status" data-ambient-error></small></div>`;
    const el = selector => card.querySelector(selector);
    el('[data-ambient-kind]').textContent = titles[cue.kind] || 'Suggestion';
    el('[data-ambient-topic]').textContent = 'To ' + (cue.topicTitle || 'current topic') +
      (cue.mode ? ' · ' + (workers[cue.agent] || 'Worker') + ' review' : '');
    const edit = el('[data-ambient-text]');
    edit.value = cue.text;
    let recipient;
    if (cue.addressee) {
      el('[data-ambient-topic]').textContent = 'Private proposal · ' + (cue.addressee.worker || 'Worker') + ' review';
      const label = document.createElement('label');
      label.textContent = 'Recipient';
      recipient = document.createElement('select');
      recipient.dataset.ambientRecipient = '';
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = 'Choose recipient';
      recipient.append(placeholder);
      const roster = people();
      for (const person of roster) {
        if (!person?.participantId) continue;
        const option = document.createElement('option');
        option.value = person.participantId;
        const matches = roster.filter(candidate => candidate.label.toLowerCase() === person.label.toLowerCase());
        const discriminator = matches.length > 1 ? ' · ' + (matches.indexOf(person) + 1) : '';
        option.textContent = (person.label || 'Participant') + discriminator + (person.local ? ' (you)' : '');
        recipient.append(option);
      }
      recipient.value = cue.addressee.targetId || '';
      label.append(recipient);
      edit.parentElement.before(label);
    }
    if (earlier) {
      const context = document.createElement('p');
      context.dataset.ambientContext = '';
      context.className = 'ambient-help';
      context.textContent = 'Earlier, private · ' + earlier;
      edit.parentElement.before(context);
      setTimeout(() => { context.textContent = ''; context.remove(); }, 15000);
    }
    const related = el('[data-ambient-related]');
    const matches = !cue.addressee && Array.isArray(cue.related) ? cue.related : [];
    let selected;
    for (const match of matches) {
      if (!match?.note?.id) continue;
      const row = document.createElement('div');
      row.className = 'ambient-match';
      const label = document.createElement('label');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'ambient-related-' + id;
      radio.value = match.note.id;
      radio.dataset.ambientSelect = '';
      radio.onchange = () => { selected = radio.value; };
      const description = document.createElement('span');
      description.textContent = (match.note.topicTitle || 'Topic') + ' · ' + (match.reason || 'Related note') + ' · ' + (match.note.text || '').slice(0, 120);
      label.append(radio, description);
      const open = document.createElement('button');
      open.type = 'button';
      open.textContent = 'Open note';
      open.dataset.ambientOpen = '';
      open.onclick = () => onOpen?.(match.note.id);
      row.append(label, open);
      related.append(row);
    }
    if (related.children.length) {
      const none = document.createElement('button');
      none.type = 'button';
      none.textContent = 'Use no related note';
      none.onclick = () => {
        selected = undefined;
        related.querySelectorAll('input').forEach(radio => { radio.checked = false; });
      };
      related.append(none);
    }
    el('[data-ambient-dismiss]').onclick = () => { card.remove(); refresh(); };
    const approve = el('[data-ambient-approve]');
    approve.textContent = cue.addressee ? 'Send private proposal' : cue.mode ? 'Share and review assignment' : 'Share to topic';
    approve.onclick = () => {
      const value = edit.value.trim();
      const error = el('[data-ambient-error]');
      if (!value) { error.textContent = 'Enter text before sharing.'; return; }
      if (recipient && !recipient.value) { error.textContent = 'Choose a recipient before sending.'; return; }
      try {
        const result = onApprove?.({ ...cue, text: value, relatedId: selected, targetId: recipient?.value });
        if (result === false) { error.textContent = 'Unable to share. Review the topic and try again.'; return; }
        card.remove();
        refresh();
      } catch {
        error.textContent = 'Unable to share. Check the topic and try again.';
      }
    };
    list.prepend(card);
    refresh();
  }
  let sequence = 0;
  refresh();
  function forgetContext() {
    for (const context of root.querySelectorAll('[data-ambient-context]')) {
      context.textContent = '';
      context.remove();
    }
  }
  return { add, clear, forgetContext };
}
