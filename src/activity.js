// Read-only projection of published room records. Labels never establish ownership.
const terminal = new Set(['completed', 'failed', 'revoked', 'resolved', 'dismissed', 'parked']);
const unsuccessful = new Set(['failed', 'revoked', 'dismissed']);
const runStates = new Set(['assigned', 'running', 'completed', 'failed', 'revoked']);
const workStates = new Set(['proposed', 'accepted', 'active', 'blocked', 'review', 'resolved', 'parked', 'dismissed']);
const rank = ['proposed', 'assigned', 'accepted', 'running', 'active', 'blocked', 'review', 'parked', 'completed', 'resolved', 'dismissed', 'revoked', 'failed'];
const string = v => typeof v === 'string' && v.trim() ? v : undefined;
const time = v => Number.isFinite(v) && v >= 0 ? v : 0;
const publicRecord = r => r && r.private !== true && r.visibility !== 'private' && r.published !== false;
const array = v => Array.isArray(v) ? v : [];
function newest(records) {
  const result = new Map();
  for (const r of array(records)) {
    if (!publicRecord(r) || !string(r.id)) continue;
    const previous = result.get(r.id);
    const stamp = x => Math.max(time(x.updatedAt), time(x.completedAt), time(x.createdAt));
    if (!previous || stamp(r) > stamp(previous) ||
        stamp(r) === stamp(previous) && (rank.indexOf(r.status) > rank.indexOf(previous.status) ||
          rank.indexOf(r.status) === rank.indexOf(previous.status) && JSON.stringify(r) > JSON.stringify(previous))) result.set(r.id, r);
  }
  return result;
}

export function projectActivity(snapshot = {}, notes = [], people = []) {
  const noteMap = newest(notes);
  const objects = newest(snapshot.objects);
  const artifacts = newest(snapshot.artifacts);
  const artifactsByRun = new Map();
  for (const artifact of artifacts.values()) {
    if (string(artifact.invocationId)) artifactsByRun.set(artifact.invocationId, artifact);
  }
  const members = new Map(array(people).filter(p => string(p.participantId)).map(p => [p.participantId, p]));
  const events = [];
  const add = (r, kind, source, status, title, detail) => {
    const claims = kind === 'run' ? [...members.values()].filter(p => array(p.runIds).includes(r.id)) : [];
    const recordedOwner = string(r.ownerId);
    const conflict = claims.length > 1 || Boolean(recordedOwner && claims.some(p => p.participantId !== recordedOwner));
    const ownerId = conflict ? undefined : recordedOwner || (claims.length === 1 ? claims[0].participantId : undefined);
    const requesterId = string(r.requesterId);
    const person = ownerId && members.get(ownerId);
    const requesterPerson = requesterId && members.get(requesterId);
    const event = {
      id: kind + ':' + r.id, kind, status, title, detail,
      at: Math.max(time(r.updatedAt), time(r.completedAt), time(r.createdAt)),
      ...(kind === 'run' ? { runId: r.id } : {}),
      ...(string(r.noteId) ? { noteId: r.noteId } : {}),
      ...(string(r.objectId) || string(source?.id) && kind === 'board' ? { objectId: string(r.objectId) || source.id } : {}),
      ...(ownerId ? { ownerId } : {}),
      ...(ownerId ? { ownerSource: recordedOwner ? 'recorded' : 'reported' } : {}),
      ...(string(r.agentId) ? { agentId: r.agentId } : {}),
      ...(requesterId ? { requesterId } : {}),
      ...(requesterId || string(r.requestedBy) ? { requester: requesterPerson?.label || string(r.requestedBy) || requesterId } : {}),
      ...(string(source?.topic) ? { topic: source.topic } : {}),
      ownership: conflict ? 'conflict' : ownerId ? person ? 'present' : 'stale' : 'unknown',
    };
    events.push(event);
  };
  for (const r of newest(snapshot.invocations).values()) {
    const note = noteMap.get(r.noteId);
    const object = objects.get(r.objectId || array(r.objectIds)[0]);
    // Only explicitly shared objective and result summaries are projected.
    const artifact = artifacts.get(r.id) || artifactsByRun.get(r.id);
    const status = runStates.has(r.status) ? r.status : 'unknown';
    add({ ...r, ...(object ? { objectId: object.id } : {}) }, 'run', note || object, status,
      string(r.objective) || string(object?.title) || 'Agent run',
      string(artifact?.summary) || (status === 'unknown' ? 'Run status unknown' : ''));
  }
  const work = [...array(snapshot.workItems), ...array(snapshot.work), ...array(snapshot.workRecords)];
  const explicitNotes = new Set(work.filter(publicRecord).map(w => w.noteId));
  for (const n of noteMap.values()) {
    if (n.label === 'Action' && !explicitNotes.has(n.id)) {
      add({ id: n.id, noteId: n.id, createdAt: n.createdAt }, 'action', n, 'proposed', string(n.text) || 'Action', 'Legacy action');
    } else if (n.label !== 'Action') {
      const kind = n.pin ? 'pin' : n.label === 'Decision' ? 'decision' : 'note';
      add({ id: n.id, noteId: n.id, createdAt: n.createdAt, requestedBy: n.author },
        kind, n, 'published', string(n.text) || 'Note', '');
    }
  }
  for (const r of newest(work).values()) {
    const note = noteMap.get(r.noteId);
    add(r, 'action', note, workStates.has(r.status) ? r.status : 'unknown',
      string(r.title) || string(note?.text) || 'Action', string(r.reason) || '');
  }
  events.sort((a,b) => b.at - a.at || a.id.localeCompare(b.id));
  return {
    active: events.filter(e => !terminal.has(e.status) && !['proposed', 'accepted', 'unknown', 'published'].includes(e.status)),
    recent: events.slice(0, 12),
    failures: events.filter(e => unsuccessful.has(e.status)),
    all: events,
  };
}
