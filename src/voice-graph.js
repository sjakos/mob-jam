export function createVoiceGraph() {
  let context, microphone, localSource, localGain, bus, destination;
  let joining, joined = false, closed = false, muted = false;
  const remotes = new Map();

  function connectRemote(entry) {
    if (!joined || entry.source) return;
    const stream = new MediaStream([entry.track]);
    // Chromium can leave a WebRTC receiver silent until a media element pulls it.
    // Keep the element muted. Web Audio handles the single audible playback path.
    entry.sink = new Audio();
    entry.sink.muted = true;
    entry.sink.srcObject = stream;
    void entry.sink.play().catch(() => {});
    entry.source = context.createMediaStreamSource(stream);
    entry.source.connect(context.destination);
    entry.source.connect(bus);
  }

  function disconnectRemote(entry) {
    entry.source?.disconnect();
    if (entry.sink) {
      entry.sink.pause();
      entry.sink.srcObject = null;
    }
  }

  function join() {
    if (closed) return Promise.reject(new Error('Voice graph is closed'));
    if (joining) return joining;
    joining = (async () => {
      try {
        context = new AudioContext();
        // Resume while the join gesture is still active.
        const resumed = context.resume();
        const permission = navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        const stream = await permission;
        if (closed) {
          stream.getTracks().forEach(track => track.stop());
          throw new Error('Voice graph is closed');
        }
        microphone = stream.getAudioTracks()[0];
        stream.getTracks().filter(track => track !== microphone).forEach(track => track.stop());
        if (!microphone) throw new Error('No microphone track');
        await resumed;
        if (closed) throw new Error('Voice graph is closed');
        bus = context.createGain();
        destination = context.createMediaStreamDestination();
        bus.connect(destination);
        localSource = context.createMediaStreamSource(new MediaStream([microphone]));
        localGain = context.createGain();
        localGain.gain.value = muted ? 0 : 1;
        microphone.enabled = !muted;
        localSource.connect(localGain);
        localGain.connect(bus);
        joined = true;
        for (const entry of remotes.values()) connectRemote(entry);
        return microphone;
      } catch (error) {
        close();
        throw error;
      }
    })();
    return joining;
  }

  function remote(identity, track) {
    if (closed) return;
    const previous = remotes.get(identity);
    if (previous?.track === track) return;
    if (previous) disconnectRemote(previous);
    remotes.delete(identity);
    if (track) {
      const entry = { track };
      remotes.set(identity, entry);
      connectRemote(entry);
    }
  }

  function mute(value) {
    muted = Boolean(value);
    if (microphone) microphone.enabled = !muted;
    if (localGain) localGain.gain.value = muted ? 0 : 1;
  }

  function mix() {
    if (!joined || closed) throw new Error('Voice graph is not joined');
    // Clones share the single destination without retaining per-request nodes.
    return new MediaStream([destination.stream.getAudioTracks()[0].clone()]);
  }

  function close() {
    if (closed) return;
    closed = true;
    joined = false;
    for (const entry of remotes.values()) disconnectRemote(entry);
    remotes.clear();
    localSource?.disconnect();
    localGain?.disconnect();
    bus?.disconnect();
    microphone?.stop();
    destination?.stream.getTracks().forEach(track => track.stop());
    if (context && context.state !== 'closed') void context.close().catch(() => {});
  }

  return { join, remote, mute, mix, close };
}
