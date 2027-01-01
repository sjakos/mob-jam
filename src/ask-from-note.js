import posthog from 'posthog-js';
import { gatewayHeaders } from './gateway-headers.js';
import { contextText, objectives } from './note-context.js';

export function askFromNote(note, notes, suggestion, {requestId, isCurrent = () => true, onSent = () => {}} = {}) {
  const dialog = document.createElement('dialog');
  dialog.id = 'ask-note';
  dialog.innerHTML = `
    <form class="stack">
      <div class="row"><h2>Ask an agent</h2><span class="spacer"></span><button type="button" data-close>Cancel</button></div>
      <select name="mode" aria-label="Task">
        <option value="document">Document the approach</option>
        <option value="options">Explore alternatives</option>
        <option value="critique">Critique and test</option>
        <option value="prototype">Prototype an interaction</option>
        <option value="research">Research public sources · Codex</option>
      </select>
      <small data-objective></small>
      <section data-private>
        <details><summary>Include related notes</summary><div class="stack more-notes"></div></details>
        <pre></pre>
        <div class="stack" data-frame hidden><img alt="Approved attachment">
          <label><input type="checkbox" name="frame"> Send this snapshot too</label>
        </div>
        <div class="row">
          <label><input type="checkbox" name="agents" value="agent-alpha"> Hermes</label>
          <label><input type="checkbox" name="agents" value="agent-beta"> Codex</label>
        </div>
        <small>Send this selection to the chosen local agents and their configured model providers. The request and results appear in the room.</small>
      </section>
      <section class="stack" data-public hidden>
        <label>Public search question<textarea name="query" rows="3" maxlength="500"></textarea></label>
        <small>Only this question goes to a separate Codex web search. Leave out private details. The question, findings and links will be shared with the room.</small>
      </section>
      <p role="alert"></p><button class="primary" type="submit">Send selection</button>
    </form>`;
  const find = s => dialog.querySelector(s);
  const form = find('form'), submit = find('[type=submit]'), message = find('[role=alert]');
  if (suggestion) {
    form.elements.mode.value = suggestion.mode;
    for (const box of form.querySelectorAll('[name=agents]')) box.checked = box.value === suggestion.agent;
  }
  const extras = notes.filter(n => n.id !== note.id).reverse();
  for (const other of extras) {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.name = 'related';
    label.append(box, ' ' + other.topicTitle + ' · ' + other.text.slice(0, 110));
    find('.more-notes').append(label);
  }
  if (note.pin && /^data:image\/jpeg;base64,\/9j\//.test(note.image)) {
    find('[data-frame]').hidden = false;
    find('img').src = note.image;
  }
  const mode = () => form.elements.mode.value;
  const boxes = form.querySelectorAll('[name=related]');
  const selection = () => [note, ...extras.filter((_,i) => boxes[i].checked)];
  const refresh = () => {
    const research = mode() === 'research';
    find('[data-private]').hidden = research;
    find('[data-public]').hidden = !research;
    find('[data-objective]').textContent = objectives[mode()];
    find('pre').textContent = contextText(selection());
    submit.textContent = research ? 'Search publicly with Codex' : 'Send selection';
    message.textContent = '';
  };
  const id = requestId || crypto.randomUUID();
  form.onchange = refresh;
  form.onsubmit = async event => {
    event.preventDefault();
    const token = document.getElementById('bridge-token').value;
    if (!token || document.getElementById('bridge-status').textContent !== 'Bridge connected') {
      message.textContent = 'Run npm run facilitate and connect this browser to its local gateway first.';
      return;
    }
    const research = mode() === 'research';
    const selected = research ? [] : selection();
    const text = research ? form.elements.query.value.trim() : contextText(selected);
    const agents = research ? ['agent-beta'] : new FormData(form).getAll('agents');
    if (!agents.length || !text) { message.textContent = 'Select a worker or enter a public query.'; return; }
    if (selected.length > 8 || text.length > 12000) { message.textContent = 'Choose up to eight notes totaling 12,000 characters.'; return; }
    const body = { id, mode: mode(), noteId: note.id, agents, noteIds: selected.map(n => n.id), text };
    if (!research && form.elements.frame.checked) body.image = note.image;
    if (submit.disabled) return;
    if (!isCurrent()) {
      message.textContent = 'This request expired or its source changed. Ask for a fresh review.';
      return;
    }
    submit.disabled = true;
    try {
      const result = await fetch('/notes/ask', {
        method: 'POST', headers: gatewayHeaders(token),
        body: JSON.stringify(body),
      });
      if (!result.ok) {
        message.textContent = result.status === 409 ? 'Wait for sync or reopen the note to review changes.' : 'Check the facilitator host and gateway token.';
        return;
      }
      document.dispatchEvent(new CustomEvent('mob:dispatched', { detail: (await result.json()).tasks }));
      posthog.capture('mob_agent_review_requested', { source: 'note', mode: body.mode, agent_count: agents.length, note_count: selected.length, has_image: !!body.image });
      onSent();
      dialog.close();
    } catch { message.textContent = 'Unable to confirm dispatch. Check activity before retrying.'; }
    finally { submit.disabled = false; }
  };
  refresh();
  find('[data-close]').onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
