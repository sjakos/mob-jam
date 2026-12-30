import { Room, RoomEvent, Track } from 'livekit-client';
import { startGroupSync } from './group-sync.js';
import { createMicrophoneBindings } from './microphone-bindings.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const PRESENCE_TOPIC = 'mob-stage-presence-v1';
const VOICE_TOPIC = 'mob-stage-voice-v1';
const HANDOFF_TOPIC = 'mob-stage-handoff-v1';

function tokenMatches(token, roomName, identity) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    const payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(payload), c => c.charCodeAt(0));
    const claims = JSON.parse(decoder.decode(bytes));
    // This is only an early mismatch check. LiveKit verifies the signature.
    return !!roomName && !!identity && claims.sub === identity &&
      claims.video?.roomJoin === true && claims.video?.room === roomName;
  } catch { return false; }
}

function validPresence(m) {
  if (m?.kind === 'participant-presence') return true;
  return m && typeof m === 'object' && !Array.isArray(m) &&
    (m.kind === 'gestures' || m.type === 'stage-pointer' || m.type === 'stage-pointer-out') &&
    typeof m.stageId === 'string' && m.stageId.length > 0 && m.stageId.length <= 160;
}

function validVoice(m) {
  return !!m && typeof m === 'object' && !Array.isArray(m);
}

function validHandoff(m) {
  return !!m && typeof m === 'object' && !Array.isArray(m);
}

export function createGroupPeer(doc, {
  url, room: roomName, identity, onStatus = () => {}, onVideo = () => {},
  onPresence = () => {}, onRoster = () => {}, onError = () => {},
  onVoice = () => {}, onAudio = () => {}, onLocalAudio = () => {}, onHandoff = () => {},
}) {
  const room = new Room({ adaptiveStream: false, dynacast: false });
  let closed = false, verified = false, joining = false, reconnectingNow = false, cleanup, selected = null;
  let displayed = null, displayedId = null, localTrack = null, localAudio = null;
  let operations = Promise.resolve(), mediaEpoch = 0;
  const streams = new Map();
  const audioTracks = new Map();
  const microphones = createMicrophoneBindings(onAudio);
  const localMicrophone = createMicrophoneBindings((_id, track, generation) => onLocalAudio(track, generation));
  // Transport identities may be reused after a participant disconnects.
  const currentParticipant = p => !!p && room.remoteParticipants.get(p.identity) === p;
  const safeError = () => { if (!closed) onError('Group media operation failed.'); };
  const screen = p => [...p.videoTrackPublications.values()].find(pub => pub.source === Track.Source.ScreenShare && typeof pub.trackName === 'string' && pub.trackName.length > 0 && pub.trackName.length <= 160);
  function display(stream, id = null) {
    if (displayed === stream && displayedId === id) return;
    displayed = stream; displayedId = id;
    onVideo(stream, id);
  }
  function microphonePublication(p) {
    return [...p.audioTrackPublications.values()].filter(pub => pub.source === Track.Source.Microphone).at(-1);
  }
  function receiveAudio(p, pub, track) {
    if (microphonePublication(p) !== pub) return;
    const media = track?.mediaStreamTrack;
    if (!currentParticipant(p) || !media || media.readyState === 'ended') return;
    const previous = audioTracks.get(pub.trackSid);
    if (previous?.track === media) return;
    if (previous) forgetAudio(pub.trackSid);
    audioTracks.set(pub.trackSid, { identity: p.identity, participant: p, track: media });
    media.addEventListener('ended', () => forgetAudio(pub.trackSid, media), { once: true });
    microphones.bind(p.identity, media);
  }
  function refresh() {
    if (!verified || closed || reconnectingNow) return;
    const peers = [...room.remoteParticipants.values()];
    for (const [sid, entry] of audioTracks) {
      const p = room.remoteParticipants.get(entry.identity);
      if (p !== entry.participant || microphonePublication(p)?.trackSid !== sid) forgetAudio(sid);
    }
    const roster = peers.map(p => ({ identity: p.identity, sharing: !!screen(p) }));
    if (selected === null || (selected && !roster.some(p => p.identity === selected && p.sharing))) {
      selected = roster.find(p => p.sharing)?.identity ?? null;
    }
    const target = peers.find(p => p.identity === selected);
    const targetPub = target && screen(target);
    onRoster(roster, selected ?? '');
    for (const p of peers) {
      for (const pub of p.videoTrackPublications.values()) {
        const wanted = pub === targetPub;
        if (pub.isDesired !== wanted) pub.setSubscribed(wanted);
      }
      for (const pub of p.audioTrackPublications.values()) {
        const wanted = pub === microphonePublication(p);
        if (pub.isDesired !== wanted) pub.setSubscribed(wanted);
        if (wanted && pub.isSubscribed) receiveAudio(p, pub, pub.track);
      }
    }
    const entry = targetPub && streams.get(targetPub.trackSid);
    display(entry?.stream ?? null, entry ? targetPub.trackName : null);
  }
  function forget(pub) {
    if (pub) streams.delete(pub.trackSid);
  }
  function forgetAudio(sid, track) {
    const entry = audioTracks.get(sid);
    if (!entry || (track && entry.track !== track)) return;
    audioTracks.delete(sid);
    microphones.remove(entry.identity, entry.track);
  }
  function clearAudio() {
    for (const sid of [...audioTracks.keys()]) forgetAudio(sid);
  }
  room.on(RoomEvent.ParticipantConnected, refresh);
  room.on(RoomEvent.ParticipantDisconnected, p => {
    for (const pub of p.videoTrackPublications.values()) forget(pub);
    for (const pub of p.audioTrackPublications.values()) {
      if (audioTracks.get(pub.trackSid)?.participant === p) forgetAudio(pub.trackSid);
    }
    refresh();
  });
  room.on(RoomEvent.TrackPublished, refresh);
  room.on(RoomEvent.TrackUnpublished, pub => { forget(pub); forgetAudio(pub.trackSid); refresh(); });
  room.on(RoomEvent.TrackSubscribed, (track, pub, p) => {
    if (pub.source === Track.Source.Microphone) {
      if (!verified || closed || reconnectingNow || !currentParticipant(p)) return;
      if (microphonePublication(p) !== pub) return;
      refresh();
      receiveAudio(p, pub, track);
      return;
    }
    if (!verified || closed || reconnectingNow || !currentParticipant(p) || pub.source !== Track.Source.ScreenShare || !pub.trackName || pub.trackName.length > 160) return;
    const stream = new MediaStream([track.mediaStreamTrack]);
    streams.set(pub.trackSid, { stream });
    track.mediaStreamTrack.addEventListener('ended', () => {
      if (streams.get(pub.trackSid)?.stream === stream) { forget(pub); refresh(); }
    }, { once: true });
    refresh();
  });
  room.on(RoomEvent.TrackUnsubscribed, (track, pub) => {
    forgetAudio(pub.trackSid, track.mediaStreamTrack);
    if (streams.get(pub.trackSid)?.stream.getVideoTracks()[0] === track.mediaStreamTrack) forget(pub);
    refresh();
  });
  room.on(RoomEvent.TrackSubscriptionFailed, () => { safeError(); });
  room.on(RoomEvent.DataReceived, (data, p, _kind, topic) => {
    if (topic === HANDOFF_TOPIC) {
      if (!verified || closed || reconnectingNow || !currentParticipant(p) || data.length > 4096) return;
      try {
        const message = JSON.parse(decoder.decode(data));
        if (validHandoff(message)) onHandoff(p.identity, message);
      } catch { /* Ignore malformed handoff data. */ }
      return;
    }
    if (verified && !closed && !reconnectingNow && currentParticipant(p) && topic === VOICE_TOPIC && data.length <= 4096) {
      try {
        const message = JSON.parse(decoder.decode(data));
        if (validVoice(message)) onVoice(p.identity, message);
      } catch { /* Ignore malformed voice data. */ }
      return;
    }
    if (!verified || closed || reconnectingNow || !currentParticipant(p) || topic !== PRESENCE_TOPIC || data.length > 4096) return;
    try {
      const message = JSON.parse(decoder.decode(data));
      if (validPresence(message)) onPresence({ ...message, author: p.identity });
    } catch { /* Ignore malformed ephemeral data. */ }
  });
  const reconnecting = () => {
    if (!verified || closed) return;
    if (reconnectingNow) return;
    mediaEpoch++; reconnectingNow = true; display(null); clearAudio(); microphones.clear(); localMicrophone.clear(); onStatus('Reconnecting');
    // Do not republish a screen after a connection interruption.
    const operation = operations.then(async () => {
      if (localTrack) {
        const track = localTrack;
        localTrack = null;
        await room.localParticipant.unpublishTrack(track, false);
      }
      if (localAudio) {
        const track = localAudio;
        localAudio = null;
        await room.localParticipant.unpublishTrack(track, false);
      }
    });
    operations = operation.catch(safeError);
  };
  room.on(RoomEvent.Reconnecting, () => { streams.clear(); reconnecting(); });
  room.on(RoomEvent.SignalReconnecting, reconnecting);
  room.on(RoomEvent.Reconnected, () => {
    if (!verified || closed) return;
    reconnectingNow = false; onStatus('Connected'); refresh();
  });
  room.on(RoomEvent.Disconnected, () => {
    if (!verified || closed) return;
    mediaEpoch++; verified = false;
    cleanup?.(); cleanup = undefined;
    streams.clear(); clearAudio(); microphones.clear(); localMicrophone.clear(); localTrack = null; localAudio = null;
    display(null); onRoster([], ''); onStatus('Disconnected');
  });
  async function join(token) {
    if (closed || joining || verified) throw new Error('Group connection is unavailable');
    if (!tokenMatches(token, roomName, identity)) throw new Error('Group connection failed');
    joining = true;
    try {
      await room.connect(url, token, { autoSubscribe: false });
      if (closed || room.name !== roomName || room.localParticipant.identity !== identity || !roomName || !identity) {
        await room.disconnect();
        throw new Error('Group identity or room mismatch');
      }
      verified = true; reconnectingNow = false;
      cleanup = startGroupSync(room, doc, safeError);
      onStatus('Connected'); refresh();
    } catch {
      verified = false;
      cleanup?.(); cleanup = undefined;
      await room.disconnect().catch(() => {});
      throw new Error('Group connection failed');
    } finally { joining = false; }
  }
  function setVideo(track, stageId) {
    if (track && (track.kind !== 'video' || typeof stageId !== 'string' || !stageId || stageId.length > 160)) {
      return Promise.reject(new Error('Invalid screen share'));
    }
    const operation = operations.then(async () => {
      if (closed || !verified) throw new Error('Group is disconnected');
      if (localTrack) {
        await room.localParticipant.unpublishTrack(localTrack, false);
        localTrack = null;
      }
      if (track) {
        await room.localParticipant.publishTrack(track, {
          name: stageId, source: Track.Source.ScreenShare, videoCodec: 'vp8',
          simulcast: false, screenShareEncoding: { maxBitrate: 1000000, maxFramerate: 15 },
        });
        localTrack = track;
      }
    });
    operations = operation.catch(() => {});
    return operation;
  }
  function sendPresence(message) {
    if (!verified || closed || !validPresence(message)) return false;
    let data;
    try { data = encoder.encode(JSON.stringify(message)); } catch { return false; }
    if (data.length > 4096) return false;
    void room.localParticipant.publishData(data, { reliable: message.type !== 'stage-pointer' && message.type !== 'stage-pointer-out', topic: PRESENCE_TOPIC }).catch(safeError);
    return true;
  }
  function setAudio(track) {
    if (track && track.kind !== 'audio') return Promise.reject(new Error('Invalid microphone track'));
    const epoch = mediaEpoch;
    const operation = operations.then(async () => {
      if (closed || !verified || reconnectingNow || epoch !== mediaEpoch) throw new Error('Group is disconnected');
      if (localAudio === track) return;
      if (localAudio) {
        await room.localParticipant.unpublishTrack(localAudio, false);
        localAudio = null;
        localMicrophone.remove('local');
      }
      if (track) {
        await room.localParticipant.publishTrack(track, { source: Track.Source.Microphone });
        if (closed || !verified || reconnectingNow || epoch !== mediaEpoch) {
          await room.localParticipant.unpublishTrack(track, false);
          throw new Error('Group is disconnected');
        }
        localAudio = track;
        localMicrophone.bind('local', track);
      }
    });
    operations = operation.catch(() => {});
    return operation;
  }
  function sendVoice(message) {
    if (!verified || closed || reconnectingNow || !validVoice(message)) return false;
    let data;
    try { data = encoder.encode(JSON.stringify(message)); } catch { return false; }
    if (data.length > 4096) return false;
    void room.localParticipant.publishData(data, { reliable: true, topic: VOICE_TOPIC }).catch(safeError);
    return true;
  }
  function sendHandoff(transportId, message) {
    if (!verified || closed || reconnectingNow || typeof transportId !== 'string' ||
      !currentParticipant(room.remoteParticipants.get(transportId)) || !validHandoff(message)) return false;
    try {
      const data = encoder.encode(JSON.stringify(message));
      if (data.length > 4096) return false;
      void room.localParticipant.publishData(data, {
        reliable: true, topic: HANDOFF_TOPIC, destinationIdentities: [transportId],
      }).catch(safeError);
      return true;
    } catch { return false; }
  }
  function select(value) {
    if (closed || !verified || typeof value !== 'string') return;
    if (value && !room.remoteParticipants.has(value)) return;
    selected = value;
    refresh();
  }
  function close() {
    if (closed) return;
    mediaEpoch++; closed = true; verified = false;
    cleanup?.(); cleanup = undefined;
    streams.clear(); clearAudio(); microphones.clear(); localMicrophone.clear(); display(null); onRoster([], '');
    room.removeAllListeners();
    void room.disconnect().catch(() => {});
    onStatus('Disconnected');
  }
  return { join, close, setVideo, setAudio, sendPresence, sendVoice, sendHandoff, select };
}
