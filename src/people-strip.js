import './people-strip.css';

const running = event => event.kind === 'run' && ['assigned', 'running'].includes(event.status);
const agentLabel = id => ({ 'agent-alpha': 'Hermes', 'agent-beta': 'Codex' }[id] || id || 'Agent');

export function mountPeople(container, { inspect, setTopicSharing }) {
  const root = document.createElement('section');
  root.className = 'people-strip';
  root.tabIndex = -1;
  root.setAttribute('aria-label', 'People and agents');
  root.innerHTML = `
    <div class="people-heading"><span>People</span><small data-people-count></small></div>
    <div class="people-scroll" aria-label="Room participants"></div>
    <div class="people-detail" hidden>
      <div class="people-detail-head"><strong data-person-title></strong><button type="button" data-person-close>Close details</button></div>
      <p data-person-state></p>
      <label class="people-share" hidden><input type="checkbox"> Share my current notebook topic</label>
      <div class="people-runs"></div>
    </div>`;
  container.append(root);
  const find = selector => root.querySelector(selector);
  const strip = find('.people-scroll'), detail = find('.people-detail'), share = find('.people-share');
  const checkbox = share.querySelector('input'), runs = find('.people-runs');
  const detailId = 'people-details-' + crypto.randomUUID();
  detail.id = detailId;
  let selected = null, people = [], activity = { all: [], active: [] }, shared = false;
  const chips = new Map(), rows = new Map();
  function focusSelected() { chips.get(selected)?.focus(); }
  function select(id) {
    if (selected === id) { selected = null; render(); return; }
    selected = id; render();
  }
  function reconcile(parent, cache, items, key, create, fill) {
    const wanted = new Set(items.map(key));
    for (const [id, node] of cache) if (!wanted.has(id)) { node.remove(); cache.delete(id); }
    let cursor = parent.firstElementChild;
    for (const item of items) {
      const id = key(item);
      let node = cache.get(id);
      if (!node) { node = create(id); cache.set(id, node); }
      fill(node, item);
      if (node !== cursor) parent.insertBefore(node, cursor);
      cursor = node.nextElementSibling;
    }
  }
  const all = () => Array.isArray(activity?.all) ? activity.all : [];
  function render() {
    const focused = root.contains(document.activeElement) ? document.activeElement : null;
    renderContents();
    if (focused && document.activeElement !== focused) {
      if (root.contains(focused) && !focused.closest('[hidden]')) focused.focus({ preventScroll: true });
      else (chips.get(selected) || chips.values().next().value || root).focus({ preventScroll: true });
    }
  }
  function renderContents() {
    const ids = new Set(people.map(p => p.participantId));
    const unknown = all().filter(e => e.kind === 'run' && !ids.has(e.ownerId));
    const entries = people.map(p => {
      const names = people.filter(other => other.label === p.label);
      const suffix = names.length > 1 ? ' · ' + (names.indexOf(p) + 1) : '';
      return { ...p, label: p.label + suffix, key: p.participantId };
    });
    if (unknown.length) entries.push({ key: 'unassigned', label: 'Unassigned runs', unassigned: true });
    if (selected && !entries.some(p => p.key === selected)) selected = null;
    if (!people.some(p => p.local)) { shared = false; checkbox.checked = false; }
    find('[data-people-count]').textContent = people.length ? String(people.length) + ' in room' : 'Disconnected';
    strip.hidden = entries.length === 0;
    reconcile(strip, chips, entries, p => p.key, id => {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'people-chip';
      button.setAttribute('aria-controls', detailId);
      button.innerHTML = '<strong></strong><small></small>';
      button.onclick = () => select(id);
      return button;
    }, (button, p) => {
      const jobs = activity.active.filter(e => running(e) && (p.unassigned ? !ids.has(e.ownerId) : e.ownerId === p.participantId));
      const count = jobs.length;
      const agents = [...new Set(jobs.map(e => agentLabel(e.agentId)))].join(', ');
      button.querySelector('strong').textContent = p.label + (p.local ? ' (you)' : '');
      button.querySelector('small').textContent = [
        p.identityKind === 'local' ? 'Local' : p.identityKind === 'guest' ? 'Guest' : '',
        p.presenting ? 'Presenting' : '', agents, count ? count + (count === 1 ? ' active run' : ' active runs') : '',
        p.topic,
      ].filter(Boolean).join(' · ') || (p.unassigned ? 'Owner unknown' : 'In room');
      button.setAttribute('aria-expanded', String(selected === p.key));
    });
    const person = entries.find(p => p.key === selected);
    detail.hidden = !person;
    if (!person) { reconcile(runs, rows, [], e => e.id, () => {}, () => {}); return; }
    find('[data-person-title]').textContent = person.label + (person.local ? ' (you)' : '');
    find('[data-person-state]').textContent = person.unassigned
      ? 'These runs have no current, unambiguous owner.'
      : [person.identityKind === 'local' ? 'Local · unverified' : person.identityKind === 'guest' ? 'Guest · unverified' : '',
        person.presenting ? 'Presenting' : 'In room', person.topic ? 'Shared topic: ' + person.topic : ''].filter(Boolean).join(' · ');
    share.hidden = !person.local;
    checkbox.checked = shared;
    const events = person.unassigned ? unknown : all().filter(e => e.ownerId === person.participantId);
    // Keep every active run and the newest result for each local worker type.
    const seen = new Set();
    let otherCount = 0;
    const visible = events.filter(e => {
      if (e.kind !== 'run') return otherCount++ < 3;
      const agent = e.agentId || 'unknown';
      if (running(e)) return true;
      if (seen.has(agent)) return false;
      seen.add(agent); return true;
    });
    reconcile(runs, rows, visible, e => e.id, id => {
      const row = document.createElement('div');
      row.className = 'people-run';
      row.innerHTML = '<div><strong></strong><p></p><small></small><p data-result></p></div><button type="button"></button>';
      row.querySelector('button').onclick = event => inspect(id, event.currentTarget);
      return row;
    }, (row, e) => {
      row.querySelector('strong').textContent = e.kind === 'run' ? agentLabel(e.agentId) : 'Shared ' + e.kind;
      row.querySelector('button').textContent = e.kind === 'run' ? 'Inspect run' : 'Inspect activity';
      row.querySelector('div > p').textContent = e.title || 'Agent run';
      row.querySelector('small').textContent = [e.status, e.topic, e.ownerSource === 'reported' ? 'Ownership reported by participant' : ''].filter(Boolean).join(' · ');
      const result = row.querySelector('[data-result]');
      result.textContent = e.detail || '';
      result.hidden = !e.detail;
    });
    let empty = find('[data-no-runs]');
    if (!empty) {
      empty = document.createElement('p'); empty.dataset.noRuns = ''; empty.textContent = 'No shared runs to show.';
      detail.append(empty);
    }
    empty.hidden = visible.length > 0;
  }
  find('[data-person-close]').onclick = () => { focusSelected(); selected = null; render(); };
  checkbox.onchange = () => { shared = checkbox.checked; setTopicSharing(shared); };
  function update(nextPeople, nextActivity) {
    people = Array.isArray(nextPeople) ? nextPeople : [];
    activity = nextActivity || { all: [] };
    render();
  }
  render();
  return update;
}
