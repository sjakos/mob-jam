// Bind a microphone only for the lifetime of its transport source. Generations
// distinguish replacements and reused transport identities, even for the same track ID.
let nextGeneration = 0;

export function createMicrophoneBindings(onChange = () => {}) {
  const bindings = new Map();
  function bind(participantId, track) {
    if (!participantId || !track || track.kind !== 'audio' || track.readyState === 'ended') return;
    const old = bindings.get(participantId);
    if (old?.track === track) return old;
    if (old) remove(participantId, old.track);
    const binding = { participantId, track, trackId: track.id || '', generation: ++nextGeneration };
    bindings.set(participantId, binding);
    onChange(participantId, track, binding.generation);
    return binding;
  }
  function remove(participantId, track) {
    const binding = bindings.get(participantId);
    if (!binding || (track && binding.track !== track)) return;
    bindings.delete(participantId);
    onChange(participantId, null, binding.generation);
  }
  function clear() {
    for (const id of [...bindings.keys()]) remove(id);
  }
  return { bind, remove, clear, get: id => bindings.get(id) };
}
