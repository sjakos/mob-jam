import { createMicrophoneBindings } from './microphone-bindings.js';

// Roster entries come from presence.people(). Transport events carry their own
// generation so delayed removals cannot remove a replacement.
export function createRoomMicrophones() {
  let roomId;
  const roster = new Map(), sources = new Map(), latest = new Map();
  const bindings = createMicrophoneBindings();
  const local = Symbol('local');

  function clear() {
    bindings.clear();
    roster.clear(); sources.clear(); latest.clear();
    roomId = undefined;
  }
  function sync(sessionId, people) {
    if (sessionId !== roomId) {
      clear();
      roomId = sessionId;
    }
    if (!roomId) return;
    const next = new Map(), counts = new Map();
    for (const person of people || []) {
      if (!person.participantId) continue;
      counts.set(person.participantId, (counts.get(person.participantId) || 0) + 1);
      const transport = person.local ? local : person.transportId;
      if (transport !== undefined && !next.has(transport)) next.set(transport, person.participantId);
    }
    for (const [transport, participantId] of next) if (counts.get(participantId) !== 1) next.delete(transport);
    for (const [transport, previous] of roster) {
      if (next.get(transport) !== previous) {
        bindings.remove(previous);
        // A continuous transport may acquire its advertised participant ID.
        // Rebind with a new generation, invalidating all earlier evidence.
        if (!next.has(transport)) sources.delete(transport);
      }
    }
    roster.clear();
    for (const [transport, participantId] of next) {
      roster.set(transport, participantId);
      const source = sources.get(transport);
      if (source) bindings.bind(participantId, source.track);
    }
  }
  function audio(transport, track, generation) {
    if (!roomId || !roster.has(transport) || !Number.isSafeInteger(generation)) return;
    const previous = sources.get(transport);
    const last = latest.get(transport) ?? -1;
    if (track) {
      if (generation <= last || track.kind !== 'audio' || track.readyState === 'ended') return;
      latest.set(transport, generation);
      sources.set(transport, { track, generation });
      const participantId = roster.get(transport);
      bindings.remove(participantId);
      bindings.bind(participantId, track);
    } else if (previous?.generation === generation) {
      sources.delete(transport);
      bindings.remove(roster.get(transport), previous.track);
    }
  }
  function get(participantId) {
    const binding = bindings.get(participantId);
    if (!binding) return;
    return { roomId, participantId, trackId: binding.trackId || String(binding.generation),
      generation: binding.generation, track: binding.track };
  }
  function current(evidence) {
    const binding = evidence && get(evidence.participantId);
    return !!binding && binding.roomId === evidence.roomId &&
      binding.trackId === evidence.trackId && binding.generation === evidence.generation;
  }
  return { sync, audio, localAudio: (track, generation) => audio(local, track, generation),
    get, current, clear };
}
