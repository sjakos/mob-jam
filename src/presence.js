// Ephemeral, transport-bound hints. Labels and topics are untrusted display text.
const INTERVAL = 4000;
const TTL = 12000;
const CHUNK = 24;
const MAX_PARTS = 128;
const MAX_ACTIVE = CHUNK * MAX_PARTS - CHUNK;
const FINISHED = CHUNK;
const clean = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const validId = value => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);
function validRuns(ids) {
  return Array.isArray(ids) ? [...new Set(ids.filter(id =>
    typeof id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(id)))] : [];
}

export function createPresence({ group, getPeer, notebook, change = () => {} }, {
  now = Date.now, uuid = () => crypto.randomUUID(), schedule = fn => setInterval(fn, INTERVAL),
  unschedule = timer => clearInterval(timer),
} = {}) {
  let connected = false, sessionStarted = false, participantId = uuid(), sharing = false, presenting = false;
  let members = new Map(), hints = new Map(), fallbackIds = new Map(), boundIds = new Map(), batches = new Map(), versions = new Map();
  let timer, runIds = [], active = new Set(), version = 0;
  function packet(ids, part, parts) {
    return { kind: 'participant-presence', participantId,
      label: clean(notebook.author(), 40) || 'Guest',
      presenting, topic: sharing ? clean(notebook.currentTopic()?.title, 60) : '',
      runIds: ids, runsVersion: version, part, parts };
  }
  function send() {
    if (!connected) return;
    const parts = Math.max(1, Math.ceil(runIds.length / CHUNK));
    try {
      const peer = getPeer();
      for (let part = 0; part < parts; part++) {
        peer?.sendPresence(packet(runIds.slice(part * CHUNK, (part + 1) * CHUNK), part, parts));
      }
    } catch { /* unavailable */ }
  }
  function expire() {
    let changed = false;
    for (const [sender, hint] of hints) {
      if (now() - hint.at >= TTL) { hints.delete(sender); changed = true; }
      else if (hint.runIds.length && now() - hint.runsAt >= TTL) { hint.runIds = []; changed = true; }
    }
    for (const [sender, batch] of batches) if (now() - batch.at >= TTL) batches.delete(sender);
    if (changed) change();
  }
  function tick() { expire(); send(); }
  function status(text) {
    const next = text === 'Connected';
    if (next === connected && (text !== 'Disconnected' || !sessionStarted)) return;
    connected = next;
    if (timer !== undefined) { unschedule(timer); timer = undefined; }
    if (connected) {
      sessionStarted = true;
      timer = schedule(tick); send();
    } else {
      members.clear(); hints.clear(); fallbackIds.clear(); boundIds.clear(); batches.clear(); versions.clear();
      presenting = false; sharing = false;
      // A transport reconnect retains its connection identity. A departure starts a new session.
      if (text === 'Disconnected' && sessionStarted) {
        participantId = uuid(); sessionStarted = false; runIds = []; active.clear(); version = 0;
      }
    }
    change();
  }
  function roster(peers) {
    const next = new Map((peers || []).map(p => [p.identity, p]));
    let changed = next.size !== members.size;
    for (const sender of hints.keys()) if (!next.has(sender)) { hints.delete(sender); changed = true; }
    for (const sender of batches.keys()) if (!next.has(sender)) batches.delete(sender);
    for (const sender of versions.keys()) if (!next.has(sender)) versions.delete(sender);
    for (const sender of fallbackIds.keys()) if (!next.has(sender)) fallbackIds.delete(sender);
    for (const sender of boundIds.keys()) if (!next.has(sender)) boundIds.delete(sender);
    for (const sender of next.keys()) if (!fallbackIds.has(sender)) fallbackIds.set(sender, uuid());
    for (const [sender, p] of next) if (!members.has(sender) || members.get(sender)?.sharing !== p.sharing) changed = true;
    members = next;
    if (changed) { send(); change(); }
  }
  function receive(sender, message) {
    if (!connected || !members.has(sender) || message?.kind !== 'participant-presence' ||
      !validId(message.participantId) || message.participantId === participantId ||
      typeof message.presenting !== 'boolean') return;
    if (boundIds.has(sender) && boundIds.get(sender) !== message.participantId) return;
    for (const [other, id] of boundIds) if (other !== sender && id === message.participantId) return;
    const { runsVersion, part, parts } = message;
    if (!Number.isSafeInteger(runsVersion) || runsVersion < 0 ||
        !Number.isInteger(parts) || parts < 1 || parts > MAX_PARTS ||
        !Number.isInteger(part) || part < 0 || part >= parts ||
        !Array.isArray(message.runIds) || message.runIds.length > CHUNK) return;
    const previous = hints.get(sender);
    if (runsVersion < (versions.get(sender) ?? -1)) return;
    boundIds.set(sender, message.participantId);
    let batch = batches.get(sender);
    if (batch && runsVersion < batch.version) return;
    if (!batch || batch.version !== runsVersion || batch.parts !== parts) {
      batch = { version: runsVersion, parts, chunks: new Map(), at: now() };
      batches.set(sender, batch);
    }
    batch.chunks.set(part, validRuns(message.runIds));
    batch.at = now();
    const complete = batch.chunks.size === parts;
    const ids = complete ? [...new Set(Array.from({ length: parts }, (_, i) => batch.chunks.get(i)).flat())] :
      previous?.runIds || [];
    const hint = { participantId: message.participantId, label: clean(message.label, 40) || 'Guest',
      presenting: message.presenting, topic: clean(message.topic, 60), runIds: ids,
      version: complete ? runsVersion : previous?.version ?? -1,
      // Incomplete new batches cannot extend the lifetime of old run claims.
      runsAt: complete ? now() : previous?.runsAt ?? now(), at: now() };
    if (complete) { batches.delete(sender); versions.set(sender, runsVersion); }
    hints.set(sender, hint);
    if (!previous || ['participantId','label','presenting','topic'].some(key => previous[key] !== hint[key]) ||
      JSON.stringify(previous.runIds) !== JSON.stringify(hint.runIds)) change();
  }
  function people() {
    expire();
    const local = { participantId, label: clean(notebook.author(), 40) || 'Guest', local: true, identityKind: 'local',
      presenting, topic: sharing ? clean(notebook.currentTopic()?.title, 60) : '', runIds: [...runIds] };
    if (!connected) return [];
    if (group?.identity) local.transportId = group.identity;
    return [local, ...[...members].map(([sender, peer]) => {
      const hint = hints.get(sender);
      return { participantId: boundIds.get(sender) || fallbackIds.get(sender),
        transportId: sender, label: hint?.label || 'Guest', local: false, identityKind: 'guest',
        presenting: group ? !!peer.sharing : !!hint?.presenting, topic: hint?.topic || '',
        runIds: hint && now() - hint.runsAt < TTL ? [...hint.runIds] : [] };
    })];
  }
  function setTopicSharing(value) { sharing = !!value; send(); change(); }
  function setPresenting(value) {
    if (presenting === !!value) return;
    presenting = !!value; send(); change();
  }
  function replaceRuns(ids) {
    if (JSON.stringify(ids) === JSON.stringify(runIds)) return false;
    runIds = ids; version++; send(); return true;
  }
  function prune(ids) {
    const live = ids.filter(id => active.has(id)).slice(-MAX_ACTIVE);
    const finished = ids.filter(id => !active.has(id)).slice(-FINISHED);
    const keep = new Set([...live, ...finished]);
    return ids.filter(id => keep.has(id));
  }
  function trackRuns(ids) {
    if (!connected) return;
    const incoming = validRuns(ids);
    const next = prune([...runIds.filter(id => !incoming.includes(id)), ...incoming]);
    if (replaceRuns(next)) change();
  }
  function setActiveRuns(ids) {
    const next = new Set(validRuns(ids));
    if (next.size === active.size && [...next].every(id => active.has(id))) return;
    active = next;
    // Called during rendering. Announce changes without recursively notifying the renderer.
    replaceRuns(prune(runIds));
  }
  function refresh() { send(); change(); }
  const unsubscribe = notebook.onTopicChange?.(() => { if (sharing) { send(); change(); } });
  function close() {
    status('Disconnected');
    unsubscribe?.();
  }
  return { status, roster, receive, setTopicSharing, setPresenting, trackRuns, setActiveRuns, refresh, people, close };
}
