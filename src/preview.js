import './preview.css';

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[c]);
const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const image = value => typeof value === 'string' && value.length <= 90000 &&
  /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : '';

export function normalizePrototype(value) {
  if (!value || typeof value !== 'object') return null;
  const result = Object.fromEntries(['title', 'description', 'action', 'success'].map(key =>
    [key, text(value[key], key === 'description' || key === 'success' ? 2000 : 160)]));
  return Object.values(result).every(Boolean) ? result : null;
}

// The template is fixed. Agent output is escaped text inside a script-free sandbox.
export function prototypeDocument(value) {
  const p = normalizePrototype(value);
  if (!p) throw new Error('Invalid prototype');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <style>
      *{box-sizing:border-box}body{margin:0;padding:18px;font:15px/1.5 system-ui,sans-serif;color:#e4eafa;background:#182236}
      body{display:flex;flex-direction:column;align-items:flex-start}h2{font-size:19px;margin:0 0 8px;order:0}p{margin:0 0 14px;white-space:pre-wrap;overflow-wrap:anywhere}.initial{order:1}label{order:2}.success{order:3}
      label{display:inline-block;background:#b9caff;color:#15213a;padding:8px 14px;border-radius:7px;cursor:pointer;font-weight:600}
      input{position:absolute;opacity:0;width:1px;height:1px}input:focus-visible+label{outline:3px solid white;outline-offset:3px}
      .success{display:none;padding:12px;background:#204b43;border-radius:8px;margin-top:12px}
      input:checked~.success{display:block}input:checked~.initial{display:none}
    </style></head><body><h2>${escape(p.title)}</h2>
    <input type="checkbox" id="state"><label for="state">${escape(p.action)}</label>
    <p class="initial">${escape(p.description)}</p>
    <p class="success">${escape(p.success)}</p></body></html>`;
}

export function mountPreviews(container, { room, notebook }) {
  const versions = room.doc.getMap('previewVersions');
  const comments = room.doc.getMap('previewComments');
  let selected = '', signature = '', localSignature = '', sharedSignature = '';
  const drafts = new Map();
  container.classList.add('preview-panel');
  container.innerHTML = `
    <div class="preview-heading"><div><small>INTERACTIVE REVIEW</small><h2>Prototype comparisons</h2></div></div>
    <p class="preview-help">Try a two-state prototype from an agent result. Promote a version to share it with the room.</p>
    <label class="preview-choice">Agent result <select data-preview-select aria-label="Agent prototype"></select></label>
    <div data-preview-local></div>
    <h3>Shared comparisons</h3><div data-preview-shared></div>`;
  const select = container.querySelector('[data-preview-select]');
  const local = container.querySelector('[data-preview-local]');
  const shared = container.querySelector('[data-preview-shared]');
  const el = (tag, content, cls) => {
    const node = document.createElement(tag);
    if (content) node.textContent = content;
    if (cls) node.className = cls;
    return node;
  };
  function previewFrame(p) {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', '');
    frame.title = 'Interactive prototype: ' + p.title;
    frame.srcdoc = prototypeDocument(p);
    return frame;
  }
  function evidence(note) {
    const box = el('div', '', 'preview-evidence');
    box.append(el('strong', 'Original note'), el('p', note?.text || 'Note unavailable'));
    const src = image(note?.image);
    if (src) {
      const img = el('img');
      img.src = src; img.alt = 'Original note evidence'; box.append(img);
    }
    return box;
  }
  function comparison(p, note) {
    const pair = el('div', '', 'preview-pair');
    pair.append(evidence(note), previewFrame(p));
    return pair;
  }
  function available() {
    const s = room.snapshot();
    return s.artifacts.flatMap(a => {
      const run = s.invocations.find(i => i.id === a.invocationId);
      const note = run && notebook.notes().find(n => n.id === run.noteId);
      const p = normalizePrototype(a.prototype);
      return run && note && p ? [{ id: run.id, note, p, agentId: a.agentId }] : [];
    });
  }
  function renderLocal() {
    const item = available().find(a => a.id === selected);
    const next = JSON.stringify(item || null);
    if (next === localSignature) return;
    localSignature = next;
    local.replaceChildren();
    if (!item) { local.append(el('p', 'No agent prototypes available yet.', 'preview-help')); return; }
    local.append(comparison(item.p, item.note));
    const button = el('button', 'Promote to shared comparison');
    button.type = 'button';
    button.dataset.previewPromote = item.id;
    local.append(button);
  }
  function render() {
    const items = available();
    if (!items.some(i => i.id === selected)) selected = items[0]?.id || '';
    const state = JSON.stringify([items, [...versions.values()], [...comments.values()]]);
    if (state === signature) return;
    signature = state;
    select.replaceChildren(...items.map(i => {
      const option = el('option', i.p.title + ' · ' + (i.agentId || 'Agent'));
      option.value = i.id; return option;
    }));
    select.value = selected; select.disabled = !items.length;
    renderLocal();
    const nextShared = JSON.stringify([[...versions.values()], [...comments.values()]]);
    if (nextShared === sharedSignature) return;
    sharedSignature = nextShared;
    const focus = document.activeElement?.dataset?.previewComment;
    const selection = focus ? document.activeElement.selectionStart : null;
    shared.replaceChildren();
    const list = [...versions.values()].filter(v => v && typeof v.id === 'string' && normalizePrototype(v.prototype));
    if (!list.length) shared.append(el('p', 'No shared comparisons yet.', 'preview-help'));
    for (const v of list) {
      const card = el('article', '', 'preview-version');
      card.append(el('h4', v.prototype.title), el('small', 'Version ' + v.id.slice(0, 8)));
      card.append(comparison(v.prototype, v.note));
      const thread = el('div', '', 'preview-comments');
      for (const c of comments.values()) if (c.versionId === v.id) {
        thread.append(el('p', (text(c.author, 40) || 'Guest') + ' · ' + text(c.text, 1000)));
      }
      const form = el('form');
      const input = el('input');
      input.name = 'comment'; input.dataset.previewComment = v.id; input.maxLength = 1000; input.required = true;
      input.placeholder = 'Comment on this version'; input.setAttribute('aria-label', 'Version comment');
      input.value = drafts.get(v.id) || '';
      input.addEventListener('input', () => drafts.set(v.id, input.value));
      const submit = el('button', 'Add comment'); submit.type = 'submit';
      form.append(input, submit);
      form.addEventListener('submit', event => {
        event.preventDefault();
        const value = text(input.value, 1000);
        if (!value || !versions.has(v.id)) return;
        const id = crypto.randomUUID();
        drafts.delete(v.id);
        comments.set(id, { id, versionId: v.id, text: value, author: text(notebook.author?.(), 40) || 'Guest', createdAt: Date.now() });
      });
      card.append(thread, form); shared.append(card);
      if (focus === v.id) { input.focus(); if (selection !== null) input.setSelectionRange(selection, selection); }
    }
  }
  select.addEventListener('change', () => { selected = select.value; renderLocal(); });
  local.addEventListener('click', event => {
    const id = event.target.closest('[data-preview-promote]')?.dataset.previewPromote;
    const item = available().find(i => i.id === id);
    if (!item) return;
    const versionId = crypto.randomUUID();
    versions.set(versionId, {
      id: versionId, invocationId: item.id, agentId: item.agentId,
      prototype: item.p, note: { id: item.note.id, text: text(item.note.text, 4000), image: image(item.note.image) },
      createdAt: Date.now()
    });
  });
  // Observe the document so comparison and comment changes also trigger rendering.
  const unsubscribe = room.subscribe(render);
  const observe = () => render();
  room.doc.on('update', observe);
  render();
  return { destroy() { unsubscribe(); room.doc.off('update', observe); container.replaceChildren(); } };
}
