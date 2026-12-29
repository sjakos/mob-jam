// Consent is a short-lived exchange on the transport, never part of the room document.
// Only the transport supplies sender identities. A grant applies to one request.
const LEASE = 12000;
const REQUEST_TIMEOUT = 90000;
export function createRoomConsent({ identity, send, change, now = Date.now }) {
  let members = new Set(), round;
  const roster = () => identity ? JSON.stringify([...members, identity].sort()) : 'direct';
  const announce = type => send({ type, id: round.id });
  function state() {
    if (!round) return null;
    return {
      owner: round.owner, active: round.active, approved: round.approved,
      screen: round.screen, count: round.grants.size + 1, total: members.size + 1,
      ready: !round.owner && round.grants.size === members.size,
    };
  }
  function end(notify = true) {
    if (!round) return;
    const id = round.id;
    round = undefined;
    change(null);
    if (notify) send({ type:'end', id });
  }
  function fresh() {
    if (!round) return false;
    const time = now();
    if ((!round.active && time - round.began >= REQUEST_TIMEOUT) ||
        (round.owner && time - round.last >= LEASE) ||
        [...round.grants.values()].some(t => time - t >= LEASE)) {
      end();
      return false;
    }
    return true;
  }
  function begin(id, owner, screen) {
    round = {id, owner, screen, grants:new Map(), active:false, approved:false, began:now(), last:now()};
    change(state());
  }
  function receive(sender, m) {
    if (!members.has(sender) || !m || typeof m.id !== 'string' || !/^[0-9a-f-]{36}$/.test(m.id)) return;
    if (m.type === 'request') {
      if (round?.id === m.id) return;
      if (round) { end(); return; }
      if (m.roster !== roster() || typeof m.screen !== 'boolean') return;
      begin(m.id, sender, m.screen);
      return;
    }
    if (!round || round.id !== m.id || !fresh()) return;
    if (m.type === 'end') { end(!round.owner); return; }
    if (round.owner) {
      if (round.owner !== sender) return;
      if (m.type === 'waiting' || m.type === 'active') {
        if (m.type === 'active' && !round.approved) { end(); return; }
        round.last = now();
        if (m.type === 'active' && !round.active) {
          round.active = true;
          change(state());
        }
      }
    } else if (m.type === 'grant') {
      const first = !round.grants.has(sender);
      round.grants.set(sender, now());
      if (first) change(state());
    }
  }
  return {
    receive, end,
    roster(ids) {
      const next = new Set(ids);
      if (next.size !== members.size || [...next].some(id => !members.has(id))) end();
      members = next;
    },
    request(screen) {
      if (round || !members.size) return;
      begin(crypto.randomUUID(), null, !!screen);
      if (!send({type:'request',id:round.id,roster:roster(),screen:round.screen})) end(false);
    },
    allow() {
      if (!fresh() || !round.owner || round.approved) return;
      round.approved = true;
      change(state());
      if (!announce('grant')) end();
    },
    start() {
      if (!fresh() || !state().ready || round.active) return false;
      round.active = true;
      change(state());
      if (!announce('active')) { end(); return false; }
      return true;
    },
    pulse() {
      if (!fresh()) return;
      if (round.owner && !round.approved) return;
      if (!announce(round.owner ? 'grant' : round.active ? 'active' : 'waiting')) end();
    },
  };
}
