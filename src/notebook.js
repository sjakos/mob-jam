import posthog from 'posthog-js';
import './notebook.css';

const defaults = [
  { id: 'overview', title: 'Overview' },
  { id: 'decisions', title: 'Decisions' },
  { id: 'questions', title: 'Questions' },
];
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const uid = () => crypto.randomUUID();
const agentNames = { 'agent-alpha': 'Hermes', 'agent-beta': 'Codex' };
function safeSource(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
const validImage = image => typeof image === 'string' && image.length <= 90000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image);

export function mountNotebook(container, { room, identity, storageKey, onAsk = () => {}, onAction = () => {} }) {
  const topicsMap = room.doc.getMap('notebookTopics');
  const notesMap = room.doc.getMap('notebookNotes');
  let topic = 'overview', showAll = false, replyTo = null, selected = null;
  const drafts = new Map(), chosenFindings = new Map();
  let branchSource = null;
  const markerKey = storageKey ? storageKey + ':caught-up' : 'mob-notebook-caught-up';
  let alias = identity || 'Guest';
  let caughtUpAt = 0;
  try { caughtUpAt = Number(localStorage.getItem(markerKey)) || 0; } catch {}
  if (!identity) try { alias = localStorage.getItem('mob-notebook-alias') || alias; } catch {}
  const listeners = new Set(), topicListeners = new Set();
  const topics = () => [...defaults, ...[...topicsMap.values()].filter(t => !defaults.some(d => d.id === t.id)).sort((a,b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))];
  const notes = () => [...notesMap.values()].sort((a,b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)).map(n => ({ ...n }));
  const author = () => alias;
  container.classList.add('topic-notebook');
  container.innerHTML = `
    <div class="nb-heading"><div><span class="nb-eyebrow">02 / Shared</span><h2>Notebook</h2></div><span class="nb-count" data-nb-count></span></div>

    <div class="nb-nav"><label>Focus <select data-nb-topic aria-label="Notebook topic"></select></label><button type="button" data-nb-new>+ Topic</button></div>
    <form class="nb-new-topic" hidden><input maxlength="60" required placeholder="Topic name" aria-label="New topic name"><button type="submit">Create</button><button type="button" data-nb-cancel-topic>Cancel</button></form>
    <div class="nb-branch-bar" hidden><span></span><button type="button" data-nb-source>Source note</button><button type="button" data-nb-merge>Merge selected findings</button></div>
    <form class="nb-compose">
      <div class="nb-compose-head"><label>Display name <input data-nb-author maxlength="40" required></label><label>Label <select data-nb-label><option>Note</option><option>Decision</option><option>Question</option><option>Action</option></select></label></div>
      <div class="nb-reply" hidden><span></span><button type="button" data-nb-cancel-reply>Cancel reply</button></div>
      <textarea data-nb-text rows="3" maxlength="4000" required placeholder="Write a note for the room…" aria-label="Note text"></textarea>
      <div class="nb-compose-foot"><small>Shared with the room</small><button class="nb-primary" type="submit">Add note</button></div>
    </form>
    <div class="nb-history-head"><h3>Activity</h3><button type="button" class="nb-catchup-button" data-nb-catchup>Catch up</button><button type="button" data-nb-history>All topics</button></div>
    <div class="nb-history" aria-live="polite"></div>
    <dialog class="nb-branch-dialog"><form><div class="nb-heading"><h3>Branch from note</h3><button type="button" data-nb-close-branch>Cancel</button></div>
      <label>Alternative topic name <input required maxlength="60" data-nb-branch-title></label><p>Explore this alternative in a linked topic.</p><button type="submit" class="nb-primary">Create branch</button></form></dialog>
    <dialog class="nb-timeline"><div class="nb-heading"><div><span class="nb-eyebrow">ACROSS TOPICS</span><h3>Catch-up timeline</h3></div><button type="button" data-nb-close-timeline>Close</button></div>
      <div class="nb-timeline-controls"><label>Time range <select data-nb-range><option value="since">Since caught up</option><option value="day">Last 24 hours</option><option value="week">Last 7 days</option><option value="all">All time</option></select></label><button type="button" data-nb-caught-up>Mark caught up</button></div>
      <p class="nb-timeline-status"></p><div class="nb-timeline-list"></div></dialog>
    <dialog class="nb-dialog"><div class="nb-heading"><h3>Pinned evidence</h3><button type="button" data-nb-close>Close</button></div><div class="nb-evidence-large"></div><p class="nb-dialog-caption"></p></dialog>`;
  const find = selector => container.querySelector(selector);
  const topicInput = find('[data-nb-topic]');
  const authorInput = find('[data-nb-author]');
  const textInput = find('[data-nb-text]');
  const compose = find('.nb-compose');
  const newTopic = find('.nb-new-topic');
  authorInput.value = alias;
  authorInput.readOnly = !!identity;
  function updateReply() {
    const box = find('.nb-reply');
    box.hidden = !replyTo;
    if (replyTo) box.querySelector('span').textContent = 'Replying to ' + (notes().find(n => n.id === replyTo)?.author || 'note');
    compose.querySelector('[type=submit]').textContent = replyTo ? 'Post reply' : 'Add note';
  }
  function render() {
    const all = notes(), labels = topics(), snapshot = room.snapshot();
    const options = labels.map(t => `<option value="${escape(t.id)}">${escape(t.title)}</option>`).join('');
    if (topicInput.innerHTML !== options) topicInput.innerHTML = options;
    topicInput.value = topic;
    find('[data-nb-count]').textContent = all.length + (all.length === 1 ? ' note' : ' notes');
    find('[data-nb-history]').textContent = showAll ? 'Current topic' : 'All topics';
    find('[data-nb-history]').setAttribute('aria-pressed', String(showAll));
    const currentBranch = topicsMap.get(topic);
    const branchBar = find('.nb-branch-bar');
    branchBar.hidden = !currentBranch?.sourceNoteId;
    if (!branchBar.hidden) {
      const parentTitle = labels.find(t => t.id === currentBranch.parentTopicId)?.title || 'source topic';
      branchBar.querySelector('span').textContent = 'Branch of ' + parentTitle;
      const count = chosenFindings.get(topic)?.size || 0;
      find('[data-nb-merge]').disabled = !count;
      find('[data-nb-merge]').textContent = count ? `Merge selected findings (${count})` : 'Merge selected findings';
    }
    const visible = all.filter(n => showAll || n.topic === topic).slice().reverse();
    const html = visible.map(n => {
      const topicTitle = labels.find(t => t.id === n.topic)?.title || n.topic;
      const parent = n.parentId && all.find(p => p.id === n.parentId);
      const runs = snapshot.invocations.filter(i => i.noteId === n.id);
      const results = runs.map(i => {
        const artifact = snapshot.artifacts.find(a => a.invocationId === i.id);
        const agent = agentNames[i.agentId] || snapshot.participants.find(p => p.id === i.agentId)?.name || i.agentId;
        const sources = Array.isArray(artifact?.sources) ? artifact.sources.map(safeSource).filter(Boolean) : [];
        return `<div class="nb-result"><strong>${i.requestedBy ? escape(i.requestedBy) + ' · ' : ''}${escape(agent || 'Agent')}</strong> <span>${escape(i.status)}</span>${i.objective ? `<p>${escape(i.objective)}</p>` : ''}${artifact ? `<p>${escape(artifact.summary || artifact.content || JSON.stringify(artifact))}</p>` : ''}${sources.length ? `<ul>${sources.map(url => `<li><a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(url)}</a></li>`).join('')}</ul>` : ''}</div>`;
      }).join('');
      const pin = n.pin;
      const image = pin && validImage(n.image) ? `<button class="nb-evidence" type="button" data-nb-evidence="${escape(n.id)}" aria-label="Open pinned evidence"><img alt="Pinned stage evidence" src="${escape(n.image)}"><i style="left:${Math.max(0,Math.min(1,Number(pin.x)||0))*100}%;top:${Math.max(0,Math.min(1,Number(pin.y)||0))*100}%"></i></button>` : '';
      return `<article class="nb-note ${selected === n.id ? 'nb-selected' : ''}" data-nb-id="${escape(n.id)}">
        <div class="nb-meta"><span class="nb-label">${escape(n.label || 'Note')}</span><span>${escape(topicTitle)}</span><time datetime="${new Date(n.createdAt).toISOString()}">${escape(new Date(n.createdAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}))}</time></div>
        <div class="nb-by">${escape(n.author)}</div>${parent ? `<button type="button" class="nb-parent" data-nb-open="${escape(parent.id)}">↳ ${n.sourceNoteId ? 'Decision linked to' : 'Reply to'} ${escape(parent.author)}</button>` : ''}${n.sourceNoteId ? `<button type="button" class="nb-parent" data-nb-open="${escape(n.sourceNoteId)}">View original finding</button>` : ''}
        <p class="nb-text">${escape(n.text)}</p>${image}
        <div class="nb-actions"><button type="button" data-nb-reply="${escape(n.id)}">Reply</button><button type="button" data-nb-ask="${escape(n.id)}">Ask agent</button><button type="button" data-nb-branch="${escape(n.id)}">Branch</button>${pin && !image ? `<button type="button" data-nb-open="${escape(n.id)}">Open pin</button>` : ''}</div>${results}${currentBranch?.sourceNoteId && n.topic === topic ? `<label class="nb-select-finding"><input type="checkbox" data-nb-finding="${escape(n.id)}" ${chosenFindings.get(topic)?.has(n.id) ? 'checked' : ''}> Include as finding</label>` : ''}</article>`;
    }).join('') || '<p class="nb-empty">No notes in this view yet.</p>';
    const history = find('.nb-history');
    if (history.innerHTML !== html) {
      const active = document.activeElement;
      const action = history.contains(active) ? { id: active.dataset.nbOpen || active.dataset.nbReply || active.dataset.nbAsk, key: Object.keys(active.dataset)[0] } : null;
      history.innerHTML = html;
      if (action?.id && action.key) [...history.querySelectorAll('button')].find(b => b.dataset[action.key] === action.id)?.focus({preventScroll:true});
    }
  }
  function switchTopic(next, { reply = null, select = null } = {}) {
    if (!topics().some(t => t.id === next)) return;
    if (next !== topic) {
      drafts.set(topic, { text: textInput.value, label: find('[data-nb-label]').value, replyTo });
      const draft = drafts.get(next);
      textInput.value = draft?.text || '';
      find('[data-nb-label]').value = draft?.label || 'Note';
      replyTo = draft?.replyTo || null;
      topic = next;
      for (const notify of topicListeners) notify();
    }
    if (reply !== null) replyTo = reply;
    selected = select; showAll = false;
    updateReply(); render();
  }
  function mergeFindings() {
    const branch = topicsMap.get(topic);
    if (!branch?.sourceNoteId || !notesMap.has(branch.sourceNoteId)) return;
    const chosen = chosenFindings.get(topic) || new Set();
    room.doc.transact(() => {
      for (const id of chosen) {
        const finding = notesMap.get(id);
        if (!finding || finding.topic !== topic) continue;
        const mergeId = 'merge-' + id + '-' + branch.sourceNoteId;
        if (notesMap.has(mergeId)) continue;
        notesMap.set(mergeId, {
          id: mergeId, topic: branch.parentTopicId, topicTitle: topics().find(t => t.id === branch.parentTopicId)?.title || branch.parentTopicId,
          text: finding.text, author: alias, label: 'Decision', createdAt: Date.now(),
          parentId: branch.sourceNoteId, sourceNoteId: id, sourceTopicId: topic,
        });
      }
      chosen.clear();
    });
    render();
  }
  find('.nb-branch-dialog form').addEventListener('submit', e => {
    e.preventDefault();
    const source = notesMap.get(branchSource);
    const title = find('[data-nb-branch-title]').value.trim();
    if (!source || !title) return;
    const id = uid();
    topicsMap.set(id, { id, title, createdAt: Date.now(), parentTopicId: source.topic, sourceNoteId: source.id });
    find('.nb-branch-dialog').close();
    branchSource = null;
    switchTopic(id);
    textInput.focus();
  });
  container.addEventListener('change', e => {
    const id = e.target.dataset.nbFinding;
    if (!id) return;
    if (!chosenFindings.has(topic)) chosenFindings.set(topic, new Set());
    const chosen = chosenFindings.get(topic);
    if (e.target.checked) chosen.add(id); else chosen.delete(id);
    const button = find('[data-nb-merge]');
    button.disabled = !chosen.size;
    button.textContent = chosen.size ? `Merge selected findings (${chosen.size})` : 'Merge selected findings';
  });
  function openEvidence(id) {
    const note = notesMap.get(id);
    if (!note?.pin || !validImage(note.image)) return;
    const frame = find('.nb-evidence-large');
    frame.innerHTML = `<img alt="Pinned stage evidence" src="${escape(note.image)}"><i style="left:${Math.max(0,Math.min(1,Number(note.pin.x)||0))*100}%;top:${Math.max(0,Math.min(1,Number(note.pin.y)||0))*100}%"></i>`;
    find('.nb-dialog-caption').textContent = note.text;
    find('.nb-dialog').showModal();
  }
  function renderTimeline() {
    const range = find('[data-nb-range]').value;
    const cutoff = range === 'since' ? caughtUpAt : range === 'day' ? Date.now() - 86400000 : range === 'week' ? Date.now() - 7 * 86400000 : 0;
    const all = notes(), snapshot = room.snapshot();
    const byId = new Map(all.map(n => [n.id, n]));
    const events = [];
    for (const note of all) {
      events.push({ kind: 'Note', note, at: note.createdAt, text: note.text });
      if (note.pin && validImage(note.image)) events.push({ kind: 'Evidence', note, at: note.evidenceAt || note.createdAt, text: note.text });
    }
    for (const run of snapshot.invocations) {
      const note = byId.get(run.noteId);
      if (!note || !['completed','failed','revoked'].includes(run.status)) continue;
      const artifact = snapshot.artifacts.find(a => a.invocationId === run.id);
      const agent = agentNames[run.agentId] || snapshot.participants.find(p => p.id === run.agentId)?.name || run.agentId;
      events.push({ kind: 'Result', note, at: run.completedAt || run.createdAt || note.createdAt, text: `${run.requestedBy ? run.requestedBy + ' · ' : ''}${agent} · ${run.status}${artifact?.summary ? ' · ' + artifact.summary : ''}` });
    }
    const visible = events.filter(e => Number.isFinite(e.at) && e.at > cutoff).sort((a,b) => b.at - a.at || a.kind.localeCompare(b.kind));
    find('.nb-timeline-status').textContent = caughtUpAt ? 'Last marked caught up ' + new Date(caughtUpAt).toLocaleString() : 'No catch-up marker yet. Mark caught up to start tracking new activity.';
    const list = find('.nb-timeline-list');
    const html = visible.map(e => `<article class="nb-timeline-event"><div class="nb-meta"><span class="nb-label">${e.kind}</span><span>${escape(e.note.topicTitle || e.note.topic)}</span><time>${escape(new Date(e.at).toLocaleString())}</time></div><p>${escape(e.text)}</p><button type="button" data-nb-jump="${escape(e.note.id)}" data-nb-kind="${e.kind}">${e.kind === 'Evidence' ? 'Open evidence' : 'Go to note'}</button></article>`).join('') || '<p class="nb-empty">No activity in this time range.</p>';
    if (list.innerHTML !== html) list.innerHTML = html;
  }
  find('[data-nb-range]').addEventListener('change', renderTimeline);
  function add({ text, pin, topic: requestedTopic, label, parentId } = {}) {
    if (typeof text !== 'string' || !text.trim()) throw new Error('Note text is required');
    const chosenTopic = requestedTopic || topic;
    if (!topics().some(t => t.id === chosenTopic)) throw new Error('Unknown topic');
    if (pin && (!Number.isFinite(pin.x) || !Number.isFinite(pin.y) || pin.x < 0 || pin.x > 1 || pin.y < 0 || pin.y > 1 || typeof pin.stageId !== 'string')) throw new Error('Invalid pin');
    const id = uid();
    const note = { id, topic: chosenTopic, topicTitle: topics().find(t => t.id === chosenTopic).title, text: text.trim().slice(0,4000), author: alias, label: label || 'Note', createdAt: Date.now() };
    if (pin) note.pin = { x: pin.x, y: pin.y, stageId: pin.stageId };
    if (parentId && notesMap.has(parentId)) note.parentId = parentId;
    notesMap.set(id, note);
    posthog.capture('mob_note_created', { label: note.label, has_pin: !!note.pin, is_reply: !!note.parentId });
    if (note.label === 'Action') onAction(id);
    return id;
  }
  function attach(id, image) {
    if (!validImage(image)) throw new Error('Evidence must be a JPEG data URL of at most 90k characters');
    const note = notesMap.get(id);
    if (!note?.pin) throw new Error('Pinned note required');
    notesMap.set(id, { ...note, image, evidenceAt: Date.now() });
  }
  function focus(id) {
    const note = notesMap.get(id);
    if (!note) return;
    switchTopic(note.topic, { select: id });
    [...find('.nb-history').querySelectorAll('[data-nb-id]')].find(el => el.dataset.nbId === id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  topicInput.addEventListener('change', () => switchTopic(topicInput.value));
  authorInput.addEventListener('input', () => {
    if (identity) return;
    alias = authorInput.value.trim() || 'Guest';
    try { localStorage.setItem('mob-notebook-alias', alias); } catch {}
  });
  newTopic.addEventListener('submit', e => {
    e.preventDefault();
    const input = newTopic.querySelector('input'), title = input.value.trim();
    if (!title) return;
    const id = uid();
    topicsMap.set(id, { id, title, createdAt: Date.now() });
    input.value = ''; newTopic.hidden = true; switchTopic(id);
  });
  compose.addEventListener('submit', e => {
    e.preventDefault();
    if (!textInput.value.trim()) return;
    add({ text: textInput.value, label: find('[data-nb-label]').value, parentId: replyTo });
    textInput.value = ''; replyTo = null; selected = null; updateReply();
  });
  container.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (!button || !container.contains(button)) return;
    const d = button.dataset;
    if ('nbNew' in d) { newTopic.hidden = false; newTopic.querySelector('input').focus(); }
    if ('nbCancelTopic' in d) newTopic.hidden = true;
    if ('nbHistory' in d) { showAll = !showAll; render(); }
    if ('nbCancelReply' in d) { replyTo = null; updateReply(); }
    if ('nbClose' in d) find('.nb-dialog').close();
    if ('nbCloseBranch' in d) find('.nb-branch-dialog').close();
    if (d.nbBranch) {
      const note = notesMap.get(d.nbBranch);
      if (note) {
        branchSource = note.id;
        find('[data-nb-branch-title]').value = ('Alternative to ' + note.text.replace(/\s+/g, ' ')).slice(0,60);
        find('.nb-branch-dialog').showModal();
      }
    }
    if ('nbSource' in d) focus(topicsMap.get(topic)?.sourceNoteId);
    if ('nbMerge' in d) mergeFindings();
    if (d.nbEvidence) openEvidence(d.nbEvidence);
    if ('nbCatchup' in d) {
      renderTimeline();
      find('.nb-timeline').showModal();
    }
    if ('nbCloseTimeline' in d) find('.nb-timeline').close();
    if ('nbCaughtUp' in d) {
      caughtUpAt = Date.now();
      try { localStorage.setItem(markerKey, String(caughtUpAt)); } catch {}
      find('[data-nb-range]').value = 'since';
      renderTimeline();
    }
    if (d.nbJump) {
      find('.nb-timeline').close();
      focus(d.nbJump);
      if (d.nbKind === 'Evidence') openEvidence(d.nbJump);
    }
    if (d.nbOpen) focus(d.nbOpen);
    if (d.nbReply) {
      const note = notesMap.get(d.nbReply);
      if (note) { switchTopic(note.topic, { reply: note.id }); textInput.focus(); }
    }
    if (d.nbAsk) { const note = notesMap.get(d.nbAsk); if (note) onAsk({ ...note }); }
  });
  room.subscribe(() => { render(); if (find('.nb-timeline').open) renderTimeline(); for (const listener of [...listeners]) listener(); });
  render();
  return { topics, switchTopic, onTopicChange(fn) { topicListeners.add(fn); return () => topicListeners.delete(fn); }, currentTopic: () => topics().find(t => t.id === topic), author, add, notes, attach, focus, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
}
