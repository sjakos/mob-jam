import posthog from 'posthog-js';
import './work-panel.css';

function element(tag, value) {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  return node;
}

export function mountWorkPanel(root, { work, notebook, getActor, inspect, promote }) {
  root.innerHTML = `
    <summary>Tasks <span data-task-count></span></summary>
    <div class="task-panel">
      <label>Show <select data-task-filter>
        <option value="open">Open tasks</option><option value="mine">Mine</option>
        <option value="unassigned">Unassigned</option><option value="blocked">Blocked</option>
        <option value="review">Awaiting review</option><option value="all">All tasks</option>
      </select></label>
      <div data-task-list></div><p role="status" data-task-message></p>
    </div>`;
  const find = selector => root.querySelector(selector);
  const list = find('[data-task-list]');
  const filter = find('[data-task-filter]');
  let people = [], activity = { all: [] }, editing;
  function button(parent, text, action) {
    const control = element('button', text);
    control.type = 'button';
    control.onclick = () => {
      try { find('[data-task-message]').textContent = ''; action(control); }
      catch (error) { find('[data-task-message]').textContent = error.message; }
    };
    parent.append(control);
    return control;
  }
  function picker(parent, label, options, selected, action) {
    const wrapper = element('label', label);
    const select = element('select');
    for (const [id, title] of options) select.add(new Option(title, id));
    select.value = selected;
    wrapper.append(select);
    parent.append(wrapper);
    editing = parent.dataset.key;
    button(parent, 'Apply', () => { editing = undefined; action(select.value); render(); });
    button(parent, 'Cancel', () => { editing = undefined; render(); });
    select.focus();
  }
  function render() {
    const tasks = work.list();
    find('[data-task-count]').textContent = String(tasks.filter(t => t.conflicts?.length || !['resolved', 'dismissed'].includes(t.status)).length);
    if (!root.open || editing) return;
    const activeElement = document.activeElement;
    const focusedKey = list.contains(activeElement) && activeElement.closest('[data-key]')?.dataset.key;
    const focusedText = focusedKey && activeElement.textContent;
    const actor = getActor();
    const roster = [actor, ...people.filter(p => p.participantId !== actor.participantId)];
    const notes = new Map(notebook.notes().map(note => [note.id, note]));
    const byId = new Map(tasks.map(task => [task.id, task]));
    const title = task => notes.get(task.noteId)?.text || 'Source note unavailable';
    const options = {
      open: task => task.conflicts?.length || !['resolved', 'dismissed'].includes(task.status),
      mine: task => task.ownerId === actor.participantId,
      unassigned: task => !task.ownerId,
      blocked: task => task.status === 'blocked' || task.conflicts?.length,
      review: task => task.status === 'review',
      all: () => true,
    };
    list.replaceChildren();
    for (const task of tasks.filter(options[filter.value])) {
      const row = element('details');
      row.dataset.key = task.id;
      const summary = element('summary', title(task));
      const expanded = expandedIds.has(task.id);
      row.open = expanded;
      row.ontoggle = () => { if (row.isConnected) row.open ? expandedIds.add(task.id) : expandedIds.delete(task.id); };
      row.append(summary);
      const owner = roster.find(p => p.participantId === task.ownerId);
      row.append(element('small', [task.status, owner ? owner.label : task.ownerId ? (task.ownerLabel || 'Owner') + ' (away)' : 'Unassigned'].join(' · ')));
      if (promote && !task.conflicts?.length && task.status !== 'dismissed')
        button(row, 'Promote to Beads', () => promote(task));
      if (task.reason) row.append(element('p', task.reason));
      if (task.conflicts?.length) row.append(element('p', 'Needs review · ' + task.conflicts.join(', ')));
      button(row, 'Inspect source and agent runs', control => inspect('action:' + task.id, control));
      const change = patch => {
        work.update(task.id, task.revision, patch);
        if (patch.status && patch.status !== task.status)
          posthog.capture('mob_task_status_changed', { from_status: task.status, to_status: patch.status });
      };
      const owns = !task.ownerId || task.ownerId === actor.participantId || !owner;
      if (!task.conflicts?.length && owns && !['resolved', 'dismissed'].includes(task.status)) {
        button(row, 'Choose owner', () => picker(row, 'Proposed owner', [['', 'Unassigned'], ...roster.map(p => [p.participantId, p.label + (p.local ? ' (you)' : '')])], task.ownerId || '', id => {
          if ((task.ownerId || '') === id) return;
          change({ownerId:id || null, ownerLabel:roster.find(p => p.participantId === id)?.label || null, status:'proposed'});
        }));
      }
      for (const status of task.conflicts?.length ? [] : work.transitions(task.id)) {
        if (task.ownerId && task.ownerId !== actor.participantId && status !== 'resolved') continue;
        const labels = {accepted:'Accept', dismissed:'Decline or dismiss', active:'Start or resume', review:'Ready for review', resolved:'Resolve', parked:'Park', blocked:'Mark blocked', proposed:'Reopen proposal'};
        button(row, labels[status] || status, () => {
          const patch = {status};
          if (status === 'accepted') Object.assign(patch, {ownerId:actor.participantId, ownerLabel:actor.label, approverId:actor.participantId});
          if (status === 'resolved') patch.approverId = actor.participantId;
          if (status === 'blocked' || status === 'dismissed') {
            const reason = window.prompt('Why is this task ' + status + '?');
            if (!reason?.trim()) return;
            patch.reason = reason;
          }
          change(patch);
        });
      }
      for (const id of task.dependsOn || []) {
        const dependency = byId.get(id);
        const name = dependency ? title(dependency) : 'Unavailable task';
        row.append(element('p', 'Depends on ' + name));
        if (!task.conflicts?.length) button(row, 'Remove dependency', () => change({dependsOn:task.dependsOn.filter(dep => dep !== id)}));
      }
      for (const id of task.findingIds || []) {
        button(row, notes.get(id)?.text || 'Unavailable finding', control => {
          const event = activity.all.find(item => item.noteId === id && item.kind !== 'run');
          if (event) inspect(event.id, control);
        });
        if (!task.conflicts?.length) button(row, 'Remove finding', () => change({findingIds:task.findingIds.filter(noteId => noteId !== id)}));
      }
      if (!task.conflicts?.length) {
        const deps = tasks.filter(t => t.id !== task.id && !task.dependsOn?.includes(t.id));
        if (deps.length) button(row, 'Link dependency', () => picker(row, 'Depends on', deps.map(t => [t.id, title(t)]), deps[0].id, id => change({dependsOn:[...(task.dependsOn || []), id]})));
        const findings = [...notes.values()].filter(note => note.id !== task.noteId && !task.findingIds?.includes(note.id));
        if (findings.length) button(row, 'Link finding', () => picker(row, 'Finding', findings.map(note => [note.id, note.text]), findings[0].id, id => change({findingIds:[...(task.findingIds || []), id]})));
      } else {
        for (const alternate of task.alternatives || []) {
          const related = [...alternate.dependsOn.map(id => byId.has(id) ? title(byId.get(id)) : id),
            ...alternate.findingIds.map(id => notes.get(id)?.text || id)];
          row.append(element('p', [alternate.status, alternate.ownerLabel || alternate.ownerId || 'Unassigned', ...related].join(' · ')));
        }
        button(row, 'Reconcile task', () => {
          const message = task.alternatives?.length
            ? 'Reset this task to an unassigned proposal and clear its links?'
            : 'Clear dependencies and finding links to repair this task?';
          if (!window.confirm(message)) return;
          work.resolve(task.id, task.revision, {
            status:task.alternatives?.length ? 'proposed' : task.status,
            ...(task.alternatives?.length ? {ownerId:null, ownerLabel:null, approverId:null} : {}),
            dependsOn:[], findingIds:[],
          });
        });
      }
      list.append(row);
    }
    if (filter.value === 'open' || filter.value === 'all') {
      const tracked = new Set(tasks.map(task => task.noteId));
      for (const note of notes.values()) {
        if (note.label !== 'Action' || tracked.has(note.id)) continue;
        button(list, 'Track action · ' + note.text, () => work.start(note.id, actor.participantId));
      }
    }
    if (!list.children.length) list.append(element('p', 'No tasks match this view.'));
    if (focusedKey) {
      const row = [...list.children].find(node => node.dataset.key === focusedKey);
      ([...row?.querySelectorAll('button,summary') || []].find(node => node.textContent === focusedText) || filter).focus({preventScroll:true});
    }
  }
  const expandedIds = new Set();
  root.ontoggle = render;
  filter.onchange = () => { editing = undefined; render(); };
  return (roster, projection) => { people = roster; activity = projection; render(); };
}
