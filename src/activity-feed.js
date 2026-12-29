import './activity-feed.css';

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const signature = e => e.id + '|' + e.status + '|' + e.at;
const isFailure = e => ['failed','revoked','dismissed'].includes(e.status);
const worker = id => ({'agent-alpha':'Hermes','agent-beta':'Codex'})[id] || id;
const labels = {run:'Agent run', action:'Action', note:'Note', decision:'Decision', pin:'Pin'};

// Following controls only this viewer's feed. All room updates continue normally.
export function mountFeed(container, { inspect = () => {} } = {}) {
  const root = el('section','mob-feed');
  const heading = el('h2','mob-feed-heading','Activity');
  const controls = el('div','mob-feed-controls');
  const filterLabel = el('label','mob-feed-filter','Filter ');
  const filter = el('select');
  filterLabel.append(filter);
  const follow = el('button','mob-feed-follow','Pause following');
  follow.type = 'button';
  const jump = el('button','mob-feed-jump','Jump to latest');
  jump.type = 'button';
  const count = el('span','mob-feed-count');
  const announcement = el('span','mob-feed-announcement');
  announcement.setAttribute('role','status');
  const viewport = el('div','mob-feed-viewport');
  viewport.tabIndex = 0;
  viewport.setAttribute('aria-label','Activity entries');
  controls.append(filterLabel, follow, jump, count);
  root.append(heading, controls, viewport, announcement);
  container.replaceChildren(root);
  let data = {all:[],active:[],failures:[]}, people = [], shown = {all:[],active:[],failures:[]};
  let following = true, reading = false, focusedReading = false, unread = new Set(), initialized = false;
  let lastFilter = '', renderKey = '', announceTimer;
  const seen = new Set();
  function matches(e) {
    if (!lastFilter) return true;
    const [type, value] = JSON.parse(lastFilter);
    if (type === 'person') return e.ownerId === value || e.requesterId === value;
    if (type === 'requester') return e.requester === value;
    if (type === 'agent') return e.agentId === value;
    return e.topic === value;
  }
  function options() {
    const entries = new Map([['','All activity']]);
    const add = (type, value, label) => {
      if (value) entries.set(JSON.stringify([type,value]), label);
    };
    for (const p of people) add('person',p.participantId, 'Person · ' + p.label);
    for (const e of data.all) {
      if (e.ownerId && !people.some(p => p.participantId === e.ownerId)) add('person',e.ownerId,'Person · departed');
      if (e.requester && !e.ownerId) add('requester',e.requester,'By label · ' + e.requester);
      add('agent',e.agentId,'Agent · ' + worker(e.agentId));
      add('topic',e.topic,'Topic · ' + e.topic);
    }
    if (lastFilter && !entries.has(lastFilter)) entries.set(lastFilter,'Previous filter');
    const key = JSON.stringify([...entries]);
    if (filter.dataset.key === key) return;
    filter.dataset.key = key;
    filter.replaceChildren(...[...entries].map(([value,label]) => {
      const option = el('option','',label);
      option.value = value;
      return option;
    }));
    filter.value = lastFilter;
  }
  function controlsState() {
    follow.textContent = following ? 'Pause following' : 'Resume following';
    follow.setAttribute('aria-pressed',String(!following));
    jump.textContent = unread.size ? 'Jump to latest (' + unread.size + ')' : 'Jump to latest';
    jump.hidden = following && !reading && !unread.size;
    count.textContent = !following ? 'Following paused' : reading ? 'Reading activity' : '';
  }
  function entry(e) {
    const row = el('div','mob-feed-row');
    row.dataset.eventId = e.id;
    const button = el('button','mob-feed-entry');
    button.type = 'button';
    button.dataset.inspectId = e.id;
    button.append(el('span','mob-feed-kind',worker(e.agentId) || labels[e.kind] || e.kind),
      el('span','mob-feed-title',e.title));
    const person = people.find(p => p.participantId === e.ownerId);
    const owner = e.kind === 'run' || e.kind === 'action'
      ? (person ? person.label + (e.ownerSource === 'reported' ? ' (reported)' : '') :
          e.ownership === 'stale' ? 'Owner left' : e.ownership === 'conflict' ? 'Conflicting owners' : 'Owner unknown') : e.requester;
    const meta = [e.status, owner, e.topic].filter(Boolean).join(' · ');
    button.append(el('span','mob-feed-meta',meta));
    if (isFailure(e)) row.classList.add('mob-feed-failure');
    button.addEventListener('click', () => inspect(e.id, button));
    row.append(button);
    return row;
  }
  function section(title, items) {
    const part = el('section','mob-feed-section');
    part.append(el('h3','mob-feed-subheading',title));
    let i = 0;
    while (i < items.length) {
      const first = items[i], group = [first];
      // Group only adjacent published notes from the same author and topic.
      if (first.status === 'published') {
        let j = i + 1;
        while (j < items.length && items[j].status === 'published' &&
          items[j].requester === first.requester && items[j].topic === first.topic &&
          Math.abs(first.at - items[j].at) <= 60000) group.push(items[j++]);
      }
      if (group.length > 2) {
        const details = el('details','mob-feed-burst');
        details.dataset.groupId = first.id;
        details.append(el('summary','',group.length + ' shared updates' + (first.requester ? ' · ' + first.requester : '')));
        group.forEach(e => details.append(entry(e)));
        part.append(details);
      } else group.forEach(e => part.append(entry(e)));
      i += group.length;
    }
    return part;
  }
  function render() {
    const active = shown.active.filter(matches);
    const failures = shown.failures.filter(matches);
    const recent = shown.all.filter(matches).slice(0, 40);
    const used = new Set([...active,...failures].map(e => e.id));
    const recentOnly = recent.filter(e => !used.has(e.id));
    const key = JSON.stringify([active,failures,recentOnly,people.map(p => [p.participantId,p.label])]);
    if (key === renderKey) return;
    renderKey = key;
    const focused = viewport.contains(document.activeElement) ? document.activeElement.dataset.inspectId : null;
    const openGroups = new Set([...viewport.querySelectorAll('details[open]')].map(n => n.dataset.groupId));
    const oldTop = viewport.getBoundingClientRect().top;
    const anchor = [...viewport.querySelectorAll('[data-event-id]')].find(n => n.getBoundingClientRect().bottom > oldTop);
    const anchorId = anchor?.dataset.eventId;
    const offset = anchor ? anchor.getBoundingClientRect().top - oldTop : 0;
    const previousScroll = viewport.scrollTop;
    const children = [];
    if (active.length) children.push(section('Ongoing',active));
    if (failures.length) children.push(section('Needs attention',failures));
    if (recentOnly.length) children.push(section('Recent',recentOnly));
    if (!children.length) children.push(el('p','mob-feed-empty','No activity in this view.'));
    viewport.replaceChildren(...children);
    for (const group of viewport.querySelectorAll('details')) {
      if (openGroups.has(group.dataset.groupId)) group.open = true;
    }
    if (reading || !following) {
      const next = [...viewport.querySelectorAll('[data-event-id]')].find(n => n.dataset.eventId === anchorId);
      if (next) viewport.scrollTop += next.getBoundingClientRect().top - viewport.getBoundingClientRect().top - offset;
      else viewport.scrollTop = previousScroll;
    } else viewport.scrollTop = 0;
    if (focused) [...viewport.querySelectorAll('[data-inspect-id]')].find(n => n.dataset.inspectId === focused)?.focus({preventScroll:true});
  }
  function latest() {
    following = true; reading = false; focusedReading = false; unread.clear(); shown = data;
    for (const e of data.all) seen.add(signature(e));
    render(); viewport.scrollTop = 0; controlsState();
  }
  filter.addEventListener('change', () => {
    lastFilter = filter.value; reading = false; unread.clear();
    render(); viewport.scrollTop = 0; controlsState();
  });
  follow.addEventListener('click', () => {
    if (!following) latest();
    else { following = false; controlsState(); }
  });
  jump.addEventListener('click', latest);
  viewport.addEventListener('scroll', () => {
    const was = reading;
    reading = viewport.scrollTop > 12;
    if (was && !reading && following) { unread.clear(); shown = data; render(); }
    controlsState();
  }, {passive:true});
  viewport.addEventListener('focusin', () => { focusedReading = true; controlsState(); });
  viewport.addEventListener('focusout', () => {
    queueMicrotask(() => {
      if (viewport.contains(document.activeElement)) return;
      focusedReading = false;
      if (following && !reading) { unread.clear(); shown = data; render(); }
      controlsState();
    });
  });
  function update(nextPeople = [], activity = {}) {
    people = nextPeople;
    data = {all:activity.all || [],active:activity.active || [],failures:activity.failures || []};
    let added = 0;
    for (const e of data.all) {
      const sig = signature(e);
      if (!seen.has(sig)) {
        seen.add(sig);
        if (initialized && (!following || reading || focusedReading) && matches(e)) { unread.add(sig); added++; }
      }
    }
    initialized = true;
    options();
    if (following && !reading && !focusedReading) shown = data;
    render();
    controlsState();
    if (added && !announceTimer) {
      announceTimer = setTimeout(() => {
        announcement.textContent = unread.size + ' unread activity updates';
        announceTimer = null;
      }, 2000);
    }
  }
  controlsState();
  return update;
}
