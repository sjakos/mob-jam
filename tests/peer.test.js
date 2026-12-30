import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { createPeer } from '../src/peer.js';

test('video transceiver and ephemeral presence share the manual connection', async () => {
  const connections = [];
  class Connection {
    constructor() { connections.push(this); this.iceGatheringState = 'complete'; this.transceivers = []; }
    addTransceiver(kind, options) {
      const t = { receiver: { track: { kind } }, direction: options.direction,
        sender: { track: null, async replaceTrack(track) { this.track = track; } } };
      this.transceivers.push(t); return t;
    }
    createDataChannel() { return this.dc = { readyState: 'open', sent: [], send(data) { this.sent.push(JSON.parse(data)); } }; }
    async setRemoteDescription() { this.addTransceiver('video', { direction: 'recvonly' }); this.addTransceiver('audio', { direction: 'recvonly' }); }
    getTransceivers() { return this.transceivers; }
    async createAnswer() { return { type: 'answer', sdp: 'answer' }; }
    async createOffer() { return { type: 'offer', sdp: 'offer' }; }
    async setLocalDescription(s) { this.localDescription = s; }
    close() {}
  }
  const original = globalThis.RTCPeerConnection;
  globalThis.RTCPeerConnection = Connection;
  const doc = new Y.Doc();
  const videos = [], presence = [], audio = [], voice = [], handoffs = [];
  const peer = createPeer(doc, () => {}, { onVideo: v => videos.push(v), onPresence: p => presence.push(p), onAudio: (...args) => audio.push(args), onVoice: (...args) => voice.push(args), onHandoff: (...args) => handoffs.push(args) });
  try {
    assert.equal(peer.sendPresence({ pointer: 1 }), false);
    assert.equal(peer.sendVoice({ type: 'offer' }), false);
    assert.equal(peer.sendHandoff('peer', { type: 'request' }), false);
    await peer.offer();
    const pc = connections[0];
    assert.equal(pc.transceivers[0].direction, 'sendrecv');
    assert.equal(pc.transceivers[1].direction, 'sendrecv');
    pc.dc.onopen();
    assert.equal(peer.sendHandoff('someone-else', { type: 'request' }), false);
    assert.equal(peer.sendHandoff('peer', { text: 'é'.repeat(4096) }), false);
    assert.equal(peer.sendHandoff('peer', { type: 'request' }), true);
    assert.deepEqual(pc.dc.sent.at(-1), { kind: 'handoff', message: { type: 'request' } });
    pc.dc.onmessage({ data: JSON.stringify({ kind: 'handoff', message: { author: 'forged' } }) });
    assert.deepEqual(handoffs, [['peer', { author: 'forged' }]]);
    const mic = { kind: 'audio' };
    await peer.setAudio(mic);
    assert.equal(pc.transceivers[1].sender.track, mic);
    await peer.setAudio(null);
    await peer.setAudio(mic);
    await assert.rejects(peer.setAudio({ kind: 'video' }));
    assert.equal(peer.sendVoice({ type: 'offer' }), true);
    assert.deepEqual(pc.dc.sent.at(-1), { kind: 'voice', message: { type: 'offer' } });
    assert.equal(peer.sendVoice({ text: 'x'.repeat(4096) }), false);
    pc.dc.onmessage({ data: JSON.stringify({ kind: 'voice', message: { type: 'answer' } }) });
    assert.deepEqual(voice, [['peer', { type: 'answer' }]]);
    const remoteMic = { kind: 'audio', addEventListener() {} };
    pc.ontrack({ track: remoteMic, streams: [] });
    for (const active of [true, false, true]) pc.dc.onmessage({ data: JSON.stringify({ kind: 'audio-state', active }) });
    assert.deepEqual(audio.map(([id, track]) => [id, track]), [['peer', remoteMic], ['peer', null], ['peer', remoteMic]]);
    assert.equal(audio[0][2], audio[1][2]);
    assert.ok(audio[2][2] > audio[0][2]);
    const track = { kind: 'video' };
    await peer.setVideo(track);
    assert.equal(pc.transceivers[0].sender.track, track);
    assert.deepEqual(pc.dc.sent.at(-1), { kind: 'video-state', active: true });
    await peer.setVideo(null);
    await peer.setVideo(track);
    assert.equal(pc.transceivers[0].sender.track, track);
    assert.equal(peer.sendPresence({ pointer: 1 }), true);
    assert.deepEqual(pc.dc.sent.at(-1), { kind: 'presence', message: { pointer: 1 } });
    pc.dc.onmessage({ data: JSON.stringify({ kind: 'presence', message: { stage: 'review' } }) });
    assert.deepEqual(presence, [{ stage: 'review' }]);
    const stream = {};
    pc.ontrack({ track: { kind: 'video', addEventListener() {} }, streams: [stream] });
    pc.dc.onmessage({ data: JSON.stringify({ kind: 'video-state', active: true }) });
    pc.dc.onmessage({ data: JSON.stringify({ kind: 'video-state', active: false }) });
    pc.dc.onmessage({ data: JSON.stringify({ kind: 'video-state', active: true }) });
    peer.close();
    assert.deepEqual(videos, [stream, null, stream, null]);
    assert.deepEqual(audio.at(-1).slice(0, 2), ['peer', null]);
    assert.equal(peer.sendVoice({ type: 'offer' }), false);
    assert.equal(peer.sendPresence({ pointer: 2 }), false);
    assert.equal(peer.sendHandoff('peer', { type: 'request' }), false);
    const answerer = createPeer(doc);
    try {
      await answerer.setVideo(track);
      await answerer.setAudio(mic);
      await answerer.answer(JSON.stringify({ type: 'offer', sdp: 'offer' }));
      const transceiver = connections[1].transceivers[0];
      assert.equal(transceiver.direction, 'sendrecv');
      assert.equal(transceiver.sender.track, track);
      assert.equal(connections[1].transceivers[1].direction, 'sendrecv');
      assert.equal(connections[1].transceivers[1].sender.track, mic);
    } finally { answerer.close(); }
  } finally {
    peer.close(); doc.destroy();
    if (original === undefined) delete globalThis.RTCPeerConnection;
    else globalThis.RTCPeerConnection = original;
  }
});
