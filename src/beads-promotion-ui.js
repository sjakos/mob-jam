import { gatewayHeaders } from './gateway-headers.js';
import './beads-promotion-ui.css';

// The form lives only in this dialog. Opening it never reads private notes.
export function openBeadsPromotion(task) {
  const origin = document.activeElement;
  const dialog = document.createElement('dialog');
  dialog.className = 'beads-promotion';
  dialog.innerHTML = `
    <form>
      <h2>Promote task to Beads</h2>
      <p>Enter only information suitable for the Beads project. Review the exact payload before creating an issue.</p>
      <label>Title<input name="title" required autocomplete="off"></label>
      <label>Description<textarea name="description" required rows="4"></textarea></label>
      <label>Acceptance criteria<textarea name="acceptance" required rows="3"></textarea></label>
      <label>Dependency IDs <small>Optional, separated by commas or new lines</small>
        <textarea name="dependencies" rows="2"></textarea></label>
      <div class="beads-promotion-actions">
        <button type="button" data-cancel>Cancel</button>
        <button type="submit" class="primary">Preview</button>
      </div>
    </form>
    <section data-review hidden>
      <h3>Review Beads issue</h3>
      <p>Beads also stores a task reference and a fingerprint of the approved fields for safe retries.</p>
      <p data-project></p><p data-visibility></p>
      <pre data-payload></pre>
      <div class="beads-promotion-actions">
        <button type="button" data-back>Edit</button>
        <button type="button" data-review-cancel>Cancel</button>
        <button type="button" class="primary" data-create>Create issue</button>
      </div>
    </section>
    <p role="status" data-message></p>`;
  const find = selector => dialog.querySelector(selector);
  const form = find('form'), review = find('[data-review]');
  const message = find('[data-message]');
  let previewId, busy = false;
  function discardPreview() {
    if (!previewId) return;
    const id = previewId;
    previewId = undefined;
    const token = document.getElementById('bridge-token')?.value;
    if (token) void post('/beads/cancel', token, { previewId: id }).catch(() => {});
  }
  const close = () => {
    if (busy) return;
    discardPreview();
    dialog.close();
  };
  find('[data-cancel]').onclick = find('[data-review-cancel]').onclick = close;
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    close();
  });
  dialog.onclose = () => { dialog.remove(); if (origin?.isConnected) origin.focus(); };
  function credentials() {
    const token = document.getElementById('bridge-token')?.value;
    if (!token || document.getElementById('bridge-status')?.textContent !== 'Bridge connected') {
      message.textContent = 'Connect the local gateway first.';
      return null;
    }
    return token;
  }
  async function post(path, token, body) {
    return fetch(path, { method: 'POST', headers: gatewayHeaders(token), body: JSON.stringify(body) });
  }
  function lock(value) {
    busy = value;
    for (const control of dialog.querySelectorAll('button, input, textarea')) control.disabled = value;
  }
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    const token = credentials();
    if (!token) return;
    const fields = new FormData(form);
    const title = fields.get('title').trim();
    const description = fields.get('description').trim();
    const acceptance = fields.get('acceptance').trim();
    if (!title || !description || !acceptance) {
      message.textContent = 'Enter a title, description and acceptance criteria.';
      return;
    }
    const dependencyIds = fields.get('dependencies').split(/[,\n]+/).map(id => id.trim()).filter(Boolean);
    message.textContent = '';
    lock(true);
    try {
      const response = await post('/beads/preview', token, {
        taskId: task.id, revision: task.revision, title, description, acceptance, dependencyIds,
      });
      if (!response.ok) {
        message.textContent = (await response.json()).error || 'The gateway could not prepare this preview.';
        return;
      }
      const result = await response.json();
      if (!result.previewId || !result.project || !result.visibility ||
          !['title', 'description', 'acceptance', 'dependencyIds'].every(key => key in result)) {
        message.textContent = 'The gateway returned an incomplete preview.';
        return;
      }
      previewId = result.previewId;
      find('[data-project]').textContent = 'Project · ' + (result.project.name ?? result.project);
      find('[data-visibility]').textContent = result.visibility === 'unknown'
        ? 'Visibility unknown. Review as if this issue could become public.'
        : 'Configured visibility · ' + result.visibility;
      find('[data-payload]').textContent = JSON.stringify({
        issueId: result.issueId, title: result.title, description: result.description,
        acceptance: result.acceptance, dependencyIds: result.dependencyIds, metadata: result.metadata,
      }, null, 2);
      form.hidden = true;
      review.hidden = false;
    } catch {
      message.textContent = 'Unable to load the preview. Check the local gateway.';
    } finally {
      lock(false);
    }
  };
  find('[data-back]').onclick = () => {
    discardPreview();
    review.hidden = true;
    form.hidden = false;
    message.textContent = '';
  };
  find('[data-create]').onclick = async () => {
    if (busy || !previewId) return;
    const token = credentials();
    if (!token) return;
    message.textContent = '';
    lock(true);
    try {
      const response = await post('/beads/promote', token, { previewId });
      if (!response.ok) {
        previewId = undefined;
        const error = (await response.json()).error || 'The gateway could not confirm creation.';
        message.textContent = error + ' Use Edit and preview again to retry.';
        return;
      }
      const result = await response.json();
      if (!result.issueId) throw new Error('Missing issue ID');
      previewId = undefined;
      review.hidden = true;
      message.textContent = (result.existing ? 'Beads issue already exists ' : 'Created Beads issue ') + result.issueId + '.';
      const done = document.createElement('button');
      done.type = 'button';
      done.textContent = 'Done';
      done.onclick = close;
      dialog.append(done);
    } catch {
      previewId = undefined;
      message.textContent = 'Creation could not be confirmed. Edit and preview the same fields to check for the issue.';
      find('[data-create]').disabled = true;
    } finally {
      lock(false);
      if (!previewId) find('[data-create]').disabled = true;
    }
  };
  document.body.append(dialog);
  dialog.showModal();
}
