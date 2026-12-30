const lifetime = 120_000;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const textLimit = 750;

export function createHandoffs({people, send, change = () => {}, now = Date.now}) {
  const items = new Map();
  const seen = new Map();
  function valid(entry) {
    const roster = people();
    return roster.find(p => p.local)?.participantId === entry.target &&
      now() < entry.expiresAt &&
      roster.some(p => p.participantId === entry.sender && (p.local ? entry.transport === null : p.transportId === entry.transport));
  }
  function list() {
    for (const [id, expiry] of seen) if (expiry <= now()) seen.delete(id);
    for (const [id, entry] of items) if (!valid(entry)) items.delete(id);
    return [...items.values()];
  }
  function receive(transport, message) {
    if (!message || typeof message.target !== 'string' || typeof message.sender !== 'string' ||
        typeof message.id !== 'string' || !uuid.test(message.id) ||
        typeof message.text !== 'string' || !message.text.trim() ||
        message.text.length > textLimit || !Number.isSafeInteger(message.createdAt) ||
        message.createdAt > now() + 15_000 || message.createdAt + lifetime <= now()) return false;
    list();
    if (seen.has(message.id) || seen.size >= 512 || items.size >= 16) return false;
    const expiresAt = Math.min(now() + lifetime, message.createdAt + lifetime);
    const entry = {id:message.id, target:message.target, sender:message.sender,
      text:message.text.trim(), transport, expiresAt};
    if (!valid(entry)) return false;
    seen.set(entry.id, message.createdAt + lifetime);
    items.set(entry.id, entry);
    change();
    return true;
  }
  function propose(targetId, text) {
    const roster = people();
    const self = roster.find(p => p.local);
    const target = roster.find(p => p.participantId === targetId);
    if (!target || !self || typeof text !== 'string' || !text.trim() || text.length > textLimit) return false;
    const message = {id:crypto.randomUUID(), sender:self.participantId, target:targetId, text:text.trim(), createdAt:now()};
    if (target.local) return receive(null,message);
    return !!target.transportId && send(target.transportId,message) === true;
  }
  function remove(id) {
    items.delete(id);
    change();
  }
  function clear() {
    items.clear();
    change();
  }
  const isCurrent = entry => items.get(entry.id) === entry && valid(entry);
  return {list, receive, propose, remove, clear, isCurrent};
}
