import * as Y from 'yjs';
import { createMicrophoneBindings } from './microphone-bindings.js';

// Manual signaling: only the explicitly chosen peer receives the SDP. No signaling service or STUN by default.
export function createPeer(doc, onStatus = () => {}, { onVideo = () => {}, onPresence = () => {}, onAudio = () => {}, onLocalAudio = () => {}, onVoice = () => {}, onHandoff = () => {} } = {}) {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const validHandoff = message => !!message && typeof message === 'object' && !Array.isArray(message);
  const handoffConnected = () => !closed && channel?.readyState === 'open' &&
    (!pc.connectionState || pc.connectionState === 'connected');
  let channel, closed = false, updating = false;
  let videoTransceiver, localVideo = null, remoteVideo = null, remoteActive = false, displayedVideo = null;
  let videoOperations = Promise.resolve();
  let audioTransceiver, localAudio = null, remoteAudio = null, displayedAudio = null, remoteAudioActive = false;
  let audioOperations = Promise.resolve();
  const microphones = createMicrophoneBindings(onAudio);
  const localMicrophone = createMicrophoneBindings((_id, track, generation) => onLocalAudio(track, generation));
  function displayAudio() {
    const track = remoteAudioActive && !closed ? remoteAudio : null;
    if (track !== displayedAudio) {
      displayedAudio = track;
      if (track) microphones.bind('peer', track);
      else microphones.remove('peer');
    }
  }
  function sendAudioState() { control({ kind: 'audio-state', active: !!localAudio }); }
  function setAudio(track) {
    if (closed) return Promise.reject(new Error('Peer is closed'));
    if (track && track.kind !== 'audio') return Promise.reject(new Error('Expected an audio track'));
    const operation = audioOperations.then(async () => {
      if (closed) throw new Error('Peer is closed');
      if (audioTransceiver) await audioTransceiver.sender.replaceTrack(track || null);
      if (closed) throw new Error('Peer is closed');
      localAudio = track || null;
      if (track) localMicrophone.bind('local', track);
      else localMicrophone.remove('local');
      sendAudioState();
    });
    audioOperations = operation.catch(() => {});
    return operation;
  }
  async function attachAudio() {
    if (audioTransceiver) await audioTransceiver.sender.replaceTrack(localAudio);
  }
  const control = (message) => {
    if (channel?.readyState !== 'open') return false;
    channel.send(JSON.stringify(message));
    return true;
  };
  function displayVideo() {
    const stream = remoteActive && !closed ? remoteVideo : null;
    if (stream !== displayedVideo) { displayedVideo = stream; onVideo(stream); }
  }
  function sendVideoState() { control({ kind: 'video-state', active: !!localVideo }); }
  async function attachVideo() {
    if (videoTransceiver) await videoTransceiver.sender.replaceTrack(localVideo);
  }
  function setVideo(track) {
    if (closed) return Promise.reject(new Error('Peer is closed'));
    if (track && track.kind !== 'video') return Promise.reject(new Error('Expected a video track'));
    const operation = videoOperations.then(async () => {
      if (closed) throw new Error('Peer is closed');
      if (videoTransceiver) await videoTransceiver.sender.replaceTrack(track || null);
      localVideo = track || null;
      sendVideoState();
    });
    videoOperations = operation.catch(() => {});
    return operation;
  }
  pc.ontrack = ({ track, streams }) => {
    if (closed) return;
    if (track.kind === 'audio') {
      remoteAudio = track;
      track.addEventListener('ended', () => {
        if (remoteAudio === track) { remoteAudio = null; displayAudio(); }
      }, { once: true });
      displayAudio(); return;
    }
    if (track.kind !== 'video') return;
    remoteVideo = streams[0] || new MediaStream([track]);
    track.addEventListener('ended', () => { remoteVideo = null; displayVideo(); }, { once: true });
    displayVideo();
  };
  const MAX = 12000;
  let sequence = 0;
  const pending = new Map();
  const send = (bytes) => {
    if (channel?.readyState !== 'open') return;
    const id = ++sequence;
    for (let start = 0; start < bytes.length; start += MAX) {
      const chunk = bytes.subarray(start, start + MAX);
      channel.send(JSON.stringify({ id, end: start + MAX >= bytes.length, bytes: Array.from(chunk) }));
    }
  };
  const handleUpdate = (update) => { if (!updating) send(update); };
  doc.on('update', handleUpdate);
  function setup(dc) {
    channel = dc;
    dc.onopen = () => { onStatus('Connected'); sendVideoState(); sendAudioState(); send(Y.encodeStateAsUpdate(doc)); };
    dc.onclose = () => {
      if (closed || channel !== dc) return;
      remoteActive = false; remoteAudioActive = false; displayAudio(); displayVideo();
      microphones.clear(); localMicrophone.clear(); onStatus('Disconnected');
    };
    dc.onerror = () => onStatus('Connection error');
    dc.onmessage = ({ data }) => {
      if (closed || channel !== dc) return;
      try {
        const m = JSON.parse(data);
        if (m.kind === 'video-state') {
          if (typeof m.active !== 'boolean') throw new Error('Invalid video state');
          remoteActive = m.active; displayVideo(); return;
        }
        if (m.kind === 'audio-state') {
          if (typeof m.active !== 'boolean') throw new Error('Invalid audio state');
          remoteAudioActive = m.active; displayAudio(); return;
        }
        if (m.kind === 'handoff') {
          if (handoffConnected() && new TextEncoder().encode(data).length <= 4096 && validHandoff(m.message)) onHandoff('peer', m.message);
          return;
        }
        if (m.kind === 'voice') {
          if (data.length > 4096 || !m.message || typeof m.message !== 'object' || Array.isArray(m.message)) throw new Error('Invalid voice message');
          onVoice('peer', m.message); return;
        }
        if (m.kind === 'presence') {
          if (data.length > 4096 || !m.message || typeof m.message !== 'object' || Array.isArray(m.message)) throw new Error('Invalid presence');
          onPresence(m.message); return;
        }
        if (!Array.isArray(m.bytes) || m.bytes.length > MAX || !Number.isSafeInteger(m.id) || typeof m.end !== 'boolean') throw new Error('Invalid chunk');
        const parts = pending.get(m.id) || [];
        if (pending.size > 4 || parts.length >= 512) throw new Error('Peer update too large');
        parts.push(Uint8Array.from(m.bytes)); pending.set(m.id, parts);
        if (m.end) {
          pending.delete(m.id);
          const merged = new Uint8Array(parts.reduce((s,p) => s+p.length,0));
          let offset = 0; for (const p of parts) { merged.set(p,offset); offset += p.length; }
          updating = true;
          try { Y.applyUpdate(doc,merged,'peer'); } finally { updating = false; }
        }
      } catch { updating = false; onStatus('Invalid peer update'); close(); }
    };
  }
  pc.ondatachannel = e => setup(e.channel);
  pc.onconnectionstatechange = () => {
    if (['failed','closed','disconnected'].includes(pc.connectionState)) {
      remoteActive = false; remoteAudioActive = false; displayAudio(); displayVideo();
      microphones.clear(); localMicrophone.clear(); onStatus('Disconnected');
    }
  };
  async function gather() {
    if (pc.iceGatheringState === 'complete') return;
    await new Promise((resolve,reject) => {
      const end = () => { clearTimeout(timer); pc.removeEventListener('icegatheringstatechange', check); resolve(); };
      const check = () => { if (pc.iceGatheringState === 'complete') end(); };
      const timer = setTimeout(() => { pc.removeEventListener('icegatheringstatechange', check); reject(new Error('ICE gathering timed out')); }, 12000);
      pc.addEventListener('icegatheringstatechange',check);
    });
  }
  async function signal(local) { await pc.setLocalDescription(local); await gather(); return JSON.stringify(pc.localDescription); }
  function read(value,type) { const s = JSON.parse(value); if(s.type !== type || typeof s.sdp !== 'string') throw new Error('Invalid ' + type); return s; }
  function close() { if(closed) return; closed=true; remoteActive = false; remoteAudioActive = false; displayAudio(); displayVideo(); microphones.clear(); localMicrophone.clear(); doc.off('update',handleUpdate); pc.close(); pending.clear(); onStatus('Disconnected'); }
  return {
    async offer() { videoTransceiver = pc.addTransceiver('video', { direction: 'sendrecv' }); await attachVideo(); audioTransceiver = pc.addTransceiver('audio', { direction: 'sendrecv' }); await attachAudio(); setup(pc.createDataChannel('mob-room', {ordered:true})); onStatus('Waiting for answer'); return signal(await pc.createOffer()); },
    async answer(offer) { await pc.setRemoteDescription(read(offer,'offer'));
      audioTransceiver = pc.getTransceivers().find(t => t.receiver.track.kind === 'audio');
      if (audioTransceiver) { audioTransceiver.direction = 'sendrecv'; await attachAudio(); }
      videoTransceiver = pc.getTransceivers().find(t => t.receiver.track.kind === 'video');
      if (videoTransceiver) { videoTransceiver.direction = 'sendrecv'; await attachVideo(); }
      onStatus('Waiting for peer'); return signal(await pc.createAnswer()); },
    async accept(answer) { await pc.setRemoteDescription(read(answer,'answer')); },
    setVideo,
    setAudio,
    sendHandoff(transportId, message) {
      if (transportId !== 'peer' || !handoffConnected() || !validHandoff(message)) return false;
      try {
        const data = JSON.stringify({ kind: 'handoff', message });
        if (new TextEncoder().encode(data).length > 4096) return false;
        channel.send(data);
        return true;
      } catch { return false; }
    },
    sendVoice(message) {
      if (closed || !message || typeof message !== 'object' || Array.isArray(message)) return false;
      let encoded;
      try { encoded = JSON.stringify({ kind: 'voice', message }); } catch { return false; }
      if (encoded.length > 4096 || channel?.readyState !== 'open') return false;
      try { channel.send(encoded); return true; } catch { return false; }
    },
    sendPresence(message) {
      if (closed || !message || typeof message !== 'object' || Array.isArray(message)) return false;
      const encoded = JSON.stringify({ kind: 'presence', message });
      if (encoded.length > 4096 || channel?.readyState !== 'open') return false;
      channel.send(encoded); return true;
    },
    close
  };
}
