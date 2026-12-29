import { gatewayHeaders } from './gateway-headers.js';
// Only an explicitly published excerpt is ever written to Yjs.
export function mountPrivateThread(container, notebook) {
  container.innerHTML = `<details class="private-chat">
    <summary>Private investigation <small>Only on this tab</small></summary>
    <form class="stack">
      <small>Keep this window off screen share. The selected provider receives this question and previous turns.
        Reloading clears this tab's history. Nothing enters the notebook until you publish an excerpt.</small>
      <select name="agent" aria-label="Private worker"><option value="agent-alpha">Hermes</option><option value="agent-beta">Codex</option></select>
      <div class="private-log"></div>
      <textarea name="question" maxlength="2000" required placeholder="Ask privately. Include only context you can share with this worker."></textarea>
      <div class="row"><button class="primary">Ask privately</button><button type="button" data-clear>Clear thread</button></div>
      <small role="status"></small>
    </form>
    <section class="stack" hidden>
      <label>Review and edit before sharing<textarea rows="4" maxlength="4000"></textarea></label>
      <button type="button" data-publish>Publish excerpt to current topic</button>
    </section>
  </details>`;
  const form = container.querySelector('form');
  const { question, agent } = form.elements;
  const status = form.querySelector('[role=status]');
  const excerpt = container.querySelector('section');
  const text = excerpt.querySelector('textarea');
  const log = form.querySelector('.private-log');
  let history = '';
  form.onsubmit = async event => {
    event.preventDefault();
    const token = document.querySelector('#bridge-token').value;
    if (!token || document.querySelector('#bridge-status').textContent !== 'Bridge connected') {
      status.textContent = 'Connect to your local facilitator gateway first.';
      return;
    }
    if (!question.value.trim()) return;
    const turn = 'Question: ' + question.value.trim();
    for (const control of form.elements) control.disabled = true;
    status.textContent = 'Working privately…';
    try {
      const response = await fetch('/private/ask', {
        method: 'POST', headers: gatewayHeaders(token),
        body: JSON.stringify({ agent: agent.value, question: (history + turn).slice(-12000) }),
      });
      if (!response.ok) throw new Error();
      const {summary} = await response.json();
      history += turn + '\n\n' + agent.selectedOptions[0].textContent + ': ' + summary + '\n\n';
      log.textContent = history;
      log.scrollTop = log.scrollHeight;
      question.value = '';
      text.value = summary.slice(0,4000);
      excerpt.hidden = false;
      status.textContent = 'Reply ready. Edit or clear the excerpt below.';
    } catch { status.textContent = 'Request failed. Check your local worker login and facilitator host.'; }
    finally {
      for (const control of form.elements) control.disabled = false;
      agent.disabled = !!history;
    }
  };
  form.querySelector('[data-clear]').onclick = () => {
    status.textContent = history = log.textContent = question.value = text.value = '';
    excerpt.hidden = true;
    agent.disabled = false;
  };
  container.querySelector('[data-publish]').onclick = () => {
    if (!text.value.trim()) return;
    notebook.add({ text: text.value, label: 'Excerpt' });
    text.value = '';
    excerpt.hidden = true;
    status.textContent = 'Published the edited excerpt.';
  };
}
