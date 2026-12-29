import * as Y from 'yjs';

const TOPIC = 'mob-group-yjs-v1';
const CHUNK = 12 * 1024;
const MAX = 32 * 1024 * 1024;
const HEADER = 13;
const MAX_PENDING = 64 * 1024 * 1024;
const TTL = 30_000;
const HELLO = 1;
const UPDATE = 2;
const VECTOR = 3;

// LiveKit reliable data packets have a limited size. Each frame carries a
// message number, chunk index and total byte length.
export function startGroupSync(room, doc, onError = () => {}) {
  const origin = {};
  const pending = new Map();
  let pendingBytes = 0;
  let sequence = 0;
  let stopped = false;
  let connected = true;
  let outgoing = [];
  let outgoingBytes = 0;
  let sending = false;

  function report(error) {
    if (!stopped) onError(error instanceof Error ? error : new Error(String(error)));
  }

  function remove(key) {
    const entry = pending.get(key);
    if (entry) {
      pendingBytes -= entry.bytes.length;
      pending.delete(key);
    }
  }

  function clear() {
    pending.clear();
    pendingBytes = 0;
  }

  function send(type, bytes, destination) {
    if (stopped || !connected) return;
    if (bytes.length > MAX) {
      report(new Error('Group sync message exceeds size limit'));
      return;
    }
    if (outgoingBytes + bytes.length > MAX_PENDING || outgoing.length >= 128) {
      // The next state-vector exchange recovers updates discarded under load.
      outgoing = [];
      outgoingBytes = 0;
      bytes = Y.encodeStateVector(doc);
      type = HELLO;
      destination = undefined;
    }
    outgoing.push({ type, bytes, destination });
    outgoingBytes += bytes.length;
    if (!sending) void drain();
  }

  async function drain() {
    sending = true;
    try {
      while (!stopped && connected && outgoing.length) {
        const { type, bytes, destination } = outgoing.shift();
        outgoingBytes -= bytes.length;
        const id = sequence++ >>> 0;
        try {
          for (let offset = 0; offset < bytes.length || offset === 0; offset += CHUNK) {
            if (stopped || !connected) break;
            const part = bytes.subarray(offset, offset + CHUNK);
            const frame = new Uint8Array(HEADER + part.length);
            const view = new DataView(frame.buffer);
            view.setUint8(0, type);
            view.setUint32(1, id);
            view.setUint32(5, offset / CHUNK);
            view.setUint32(9, bytes.length);
            frame.set(part, HEADER);
            await room.localParticipant.publishData(frame, {
              reliable: true,
              topic: TOPIC,
              ...(destination ? { destinationIdentities: [destination] } : {}),
            });
          }
        } catch (error) {
          report(error);
        }
      }
    } finally {
      sending = false;
    }
  }

  function hello(destination) {
    send(HELLO, Y.encodeStateVector(doc), destination);
  }

  function receive(payload, participant, _kind, topic) {
    if (stopped || !connected || topic !== TOPIC || !participant?.identity ||
        participant.identity === room.localParticipant.identity) return;
    try {
      if (!(payload instanceof Uint8Array) || payload.length < HEADER) throw new Error('Invalid group sync frame');
      const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
      const type = view.getUint8(0);
      const id = view.getUint32(1);
      const index = view.getUint32(5);
      const size = view.getUint32(9);
      const offset = index * CHUNK;
      const part = payload.subarray(HEADER);
      if (![HELLO, UPDATE, VECTOR].includes(type) || size > MAX ||
          (size === 0 ? index !== 0 : offset >= size) ||
          part.length !== Math.min(CHUNK, size - offset)) throw new Error('Invalid group sync frame');
      const now = Date.now();
      for (const [key, entry] of pending) if (now - entry.time > TTL) remove(key);
      const key = JSON.stringify([participant.identity, id]);
      let entry = pending.get(key);
      if (!entry) {
        if (pendingBytes + size > MAX_PENDING || pending.size >= 128) throw new Error('Group sync receive limit exceeded');
        entry = { bytes: new Uint8Array(size), type, chunks: new Set(), time: now };
        pending.set(key, entry);
        pendingBytes += size;
      }
      if (entry.type !== type || entry.bytes.length !== size) {
        remove(key);
        throw new Error('Inconsistent group sync frame');
      }
      if (!entry.chunks.has(index)) {
        entry.bytes.set(part, offset);
        entry.chunks.add(index);
      }
      if (entry.chunks.size === Math.max(1, Math.ceil(size / CHUNK))) {
        remove(key);
        if (type === HELLO || type === VECTOR) {
          send(UPDATE, Y.encodeStateAsUpdate(doc, entry.bytes), participant.identity);
          if (type === HELLO) send(VECTOR, Y.encodeStateVector(doc), participant.identity);
        } else {
          Y.applyUpdate(doc, entry.bytes, origin);
        }
      }
    } catch (error) {
      report(error);
    }
  }

  function update(bytes, source) {
    if (source !== origin) send(UPDATE, bytes);
  }
  function participantConnected(participant) {
    if (participant?.identity) hello(participant.identity);
  }
  function disconnected() {
    connected = false;
    outgoing = [];
    outgoingBytes = 0;
    clear();
  }
  function reconnected() {
    connected = true;
    hello();
  }

  room.on('dataReceived', receive);
  room.on('participantConnected', participantConnected);
  room.on('reconnecting', disconnected);
  room.on('signalReconnecting', disconnected);
  room.on('disconnected', disconnected);
  room.on('reconnected', reconnected);
  doc.on('update', update);
  hello();

  return () => {
    stopped = true;
    outgoing = [];
    outgoingBytes = 0;
    clear();
    room.off('dataReceived', receive);
    room.off('participantConnected', participantConnected);
    room.off('reconnecting', disconnected);
    room.off('signalReconnecting', disconnected);
    room.off('disconnected', disconnected);
    room.off('reconnected', reconnected);
    doc.off('update', update);
  };
}
