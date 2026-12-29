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
    async setRemoteDescription() { this.addTransceiver('video', { direction: 'recvonly' }); }
    getTransceivers() { return this.transceivers; }
    async createAnswer() { return { type: 'answer', sdp: 'answer' }; }
    async createOffer() { return { type: 'offer', sdp: 'offer' }; }
    async setLocalDescription(s) { this.localDescription = s; }
    close() {}
  }
  const original = globalThis.RTCPeerConnection;
  globalThis.RTCPeerConnection = Connection;
  const doc = new Y.Doc();
  const videos = [], presence = [];
  const peer = createPeer(doc, () => {}, { onVideo: v => videos.push(v), onPresence: p => presence.push(p) });
  try {
    assert.equal(peer.sendPresence({ pointer: 1 }), false);
    await peer.offer();
    const pc = connections[0];
    assert.equal(pc.transceivers[0].direction, 'sendrecv');
    pc.dc.onopen();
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
    assert.equal(peer.sendPresence({ pointer: 2 }), false);
    const answerer = createPeer(doc);
    try {
      await answerer.setVideo(track);
      await answerer.answer(JSON.stringify({ type: 'offer', sdp: 'offer' }));
      const transceiver = connections[1].transceivers[0];
      assert.equal(transceiver.direction, 'sendrecv');
      assert.equal(transceiver.sender.track, track);
    } finally { answerer.close(); }
  } finally {
    peer.close(); doc.destroy();
    if (original === undefined) delete globalThis.RTCPeerConnection;
    else globalThis.RTCPeerConnection = original;
  }
});
