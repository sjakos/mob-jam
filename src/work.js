// Shared work is a projection of immutable revisions. A revision names all of
// its parents so concurrent edits survive Yjs merges until a human reconciles.
const NEXT = {
  proposed: ['accepted', 'dismissed'],
  accepted: ['active', 'blocked', 'parked', 'dismissed'],
  active: ['blocked', 'review', 'parked', 'dismissed'],
  blocked: ['accepted', 'active', 'parked', 'dismissed'],
  review: ['active', 'resolved', 'dismissed'],
  parked: ['proposed', 'accepted', 'dismissed'],
  resolved: [], dismissed: [],
};
const FIELDS = new Set(['status', 'ownerId', 'ownerLabel', 'approverId', 'dependsOn', 'findingIds', 'reason']);
const nonempty = x => typeof x === 'string' && x.trim().length > 0;
const copy = x => structuredClone(x);

// Deterministic 128-bit name mapping for legacy note IDs, with UUID variant
// and custom version bits. The original note ID is also checked on read.
function workId(noteId) {
  const words = [2166136261, 3339675911, 2246822507, 3266489909];
  for (let i = 0; i < noteId.length; i++) {
    for (let j = 0; j < words.length; j++) {
      words[j] = Math.imul(words[j] ^ (noteId.charCodeAt(i) + j * 257), 16777619) >>> 0;
    }
  }
  const h = words.map(n => n.toString(16).padStart(8, '0')).join('').split('');
  h[12] = '8';
  h[16] = ((parseInt(h[16], 16) & 3) | 8).toString(16);
  const s = h.join('');
  return [s.slice(0,8), s.slice(8,12), s.slice(12,16), s.slice(16,20), s.slice(20)].join('-');
}

export function createWork(doc) {
  const revisions = doc.getMap('workRevisions');
  const notes = doc.getMap('notebookNotes');

  function project() {
    const groups = new Map();
    for (const [key, r] of revisions) {
      if (!r || r.revision !== key || !nonempty(r.id) || !nonempty(r.noteId)
          || r.id !== workId(r.noteId) || !Object.hasOwn(NEXT, r.status)
          || !Array.isArray(r.parents) || !Array.isArray(r.dependsOn) || !Array.isArray(r.findingIds)) continue;
      if (!groups.has(r.id)) groups.set(r.id, []);
      groups.get(r.id).push(r);
    }
    const items = new Map();
    for (const [id, group] of groups) {
      const known = new Set(group.map(r => r.revision));
      const parents = new Set(group.flatMap(r => r.parents.filter(p => known.has(p))));
      let heads = group.filter(r => !parents.has(r.revision)).sort((a,b) => a.revision.localeCompare(b.revision));
      const corrupt = !heads.length;
      if (corrupt) heads = [...group].sort((a,b) => a.revision.localeCompare(b.revision)).slice(-1);
      const head = heads.at(-1);
      const { parents: ignored, ...fields } = head;
      const conflicts = [];
      if (heads.length > 1) conflicts.push('Concurrent changes');
      const visiting = new Set(), visited = new Set(), byRevision = new Map(group.map(r => [r.revision, r]));
      function invalidHistory(key) {
        if (visiting.has(key) || !byRevision.has(key)) return true;
        if (visited.has(key)) return false;
        visiting.add(key);
        const invalid = byRevision.get(key).parents.some(invalidHistory);
        visiting.delete(key);
        visited.add(key);
        return invalid;
      }
      if (!head.historyReconciled && (corrupt || heads.some(r => invalidHistory(r.revision))
          || group.some(r => !known.has(r.revision) || (!visited.has(r.revision) && invalidHistory(r.revision)))))
        conflicts.push('Missing or cyclic revision history');
      if (!notes.has(head.noteId)) conflicts.push('Missing action note: ' + head.noteId);
      for (const finding of head.findingIds) if (!notes.has(finding)) conflicts.push('Missing finding: ' + finding);
      const headIds = heads.map(r => r.revision);
      items.set(id, { ...copy(fields), revision: headIds.length === 1 ? headIds[0] : JSON.stringify(headIds),
        conflicts, heads: headIds, ...(headIds.length > 1 ? { alternatives: copy(heads) } : {}) });
    }
    function reaches(from, target, visited) {
      if (visited.has(from)) return false;
      visited.add(from);
      return (items.get(from)?.dependsOn || []).some(dep => dep === target || reaches(dep, target, visited));
    }
    for (const item of items.values()) {
      for (const dep of item.dependsOn) {
        if (!items.has(dep)) item.conflicts.push('Missing dependency: ' + dep);
        else if (dep === item.id || reaches(dep, item.id, new Set())) item.conflicts.push('Dependency cycle: ' + dep);
        else if (['active', 'resolved'].includes(item.status) && items.get(dep).status !== 'resolved')
          item.conflicts.push('Unresolved dependency: ' + dep);
      }
      if (['accepted', 'active', 'review', 'resolved'].includes(item.status) && !item.ownerId)
        item.conflicts.push('Missing owner');
    }
    return items;
  }
  function list() { return [...project().values()].sort((a,b) => a.id.localeCompare(b.id)); }
  function start(noteId, requesterId) {
    if (!nonempty(noteId)) throw new TypeError('noteId is required');
    const note = notes.get(noteId);
    if (!note || note.label !== 'Action') throw new Error('An existing shared Action note is required');
    const id = workId(noteId);
    const existing = project().get(id);
    if (existing) return copy(existing);
    if (requesterId !== undefined && !nonempty(requesterId)) throw new TypeError('Invalid requesterId');
    // Identical starts on separate replicas share an immutable root key.
    const revision = 'start:' + JSON.stringify([noteId, requesterId ?? null]);
    const root = { id, noteId, status: 'proposed', ...(requesterId ? { requesterId } : {}),
      dependsOn: [], findingIds: [], revision, parents: [], updatedAt: Number(note.createdAt) || 0 };
    revisions.set(revision, root);
    return copy(project().get(id));
  }
  function change(id, revision, patch, repairing) {
    const items = project(), item = items.get(id);
    if (!item) throw new Error('Unknown work');
    if (item.revision !== revision) throw new Error('Stale revision');
    if (item.conflicts.length && !repairing) throw new Error('Resolve conflicts first');
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)
        || Object.keys(patch).some(k => !FIELDS.has(k))) throw new TypeError('Invalid work patch');
    const next = { ...item, ...copy(patch) };
    if (!Object.hasOwn(NEXT, next.status)) throw new Error('Invalid status');
    for (const key of ['ownerId', 'ownerLabel', 'approverId', 'reason']) {
      if (next[key] != null && !nonempty(next[key])) throw new TypeError('Invalid ' + key);
      if (next[key] == null) delete next[key];
    }
    for (const key of ['dependsOn', 'findingIds']) {
      if (!Array.isArray(next[key]) || next[key].some(x => !nonempty(x))) throw new TypeError('Invalid ' + key);
      next[key] = [...new Set(next[key])];
    }
    const reassigned = next.ownerId !== item.ownerId;
    if (reassigned && ['accepted','active','blocked','review'].includes(item.status) && next.status !== 'proposed')
      throw new Error('Reassignment requires a new proposal');
    if (reassigned && next.status === 'proposed') {
      delete next.approverId;
      if (!Object.hasOwn(patch, 'ownerLabel')) delete next.ownerLabel;
    }
    if (next.status !== item.status) {
      const repropose = next.status === 'proposed' && (
        (reassigned && !['resolved','dismissed'].includes(item.status))
        || (repairing && item.heads.length > 1)
      );
      if (!NEXT[item.status].includes(next.status) && !repropose) throw new Error('Invalid transition');
      if (next.status === 'accepted' && (!next.ownerId || !next.approverId)) throw new Error('Acceptance requires owner and approver');
      if (['blocked','dismissed'].includes(next.status) && !nonempty(next.reason)) throw new Error('Reason required');
    }
    if (['active','resolved'].includes(next.status)) {
      for (const dep of next.dependsOn) {
        if (items.get(dep)?.status !== 'resolved' || items.get(dep)?.conflicts.length) throw new Error('Unresolved dependency: ' + dep);
      }
    }
    for (const dep of next.dependsOn) {
      if (dep === id || !items.has(dep)) throw new Error('Unknown or self dependency: ' + dep);
      const visited = new Set();
      function reaches(current) {
        if (current === id) return true;
        if (visited.has(current)) return false;
        visited.add(current);
        return (items.get(current)?.dependsOn || []).some(reaches);
      }
      if (reaches(dep)) throw new Error('Dependency cycle');
    }
    for (const finding of next.findingIds) if (!notes.has(finding)) throw new Error('Unknown finding: ' + finding);
    if (!notes.has(next.noteId)) throw new Error('Missing action note');
    const parents = item.heads;
    delete next.heads;
    delete next.conflicts;
    delete next.alternatives;
    next.revision = crypto.randomUUID();
    next.parents = parents;
    next.updatedAt = Date.now();
    if (repairing && item.conflicts.includes('Missing or cyclic revision history')) next.historyReconciled = true;
    revisions.set(next.revision, next);
    return copy(project().get(id));
  }
  return {
    list, start,
    update: (id, revision, patch) => change(id, revision, patch, false),
    resolve: (id, revision, patch) => change(id, revision, patch, true),
    transitions(id) {
      const item = project().get(id);
      return item ? [...NEXT[item.status]] : [];
    },
  };
}
