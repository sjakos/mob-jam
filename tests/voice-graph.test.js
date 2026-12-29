import test from 'node:test';
import assert from 'node:assert/strict';
import { createVoiceGraph } from '../src/voice-graph.js';

function setup(t, permission) {
  const nodes = [];
  function track() {
    return { enabled: true, stopped: false, stop() { this.stopped = true; }, clone: track };
  }
  class Stream {
    constructor(tracks) { this.tracks = tracks; }
    getTracks() { return this.tracks; }
    getAudioTracks() { return this.tracks; }
  }
  function node() {
    const n = { connections: [], gain: { value: 1 }, connect(other) { this.connections.push(other); }, disconnect() { this.connections = []; } };
    nodes.push(n);
    return n;
  }
  let resumes = 0;
  class Context {
    state = 'running';
    destination = node();
    resume() { resumes++; return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
    createGain() { return node(); }
    createMediaStreamSource(stream) { const n = node(); n.stream = stream; return n; }
    createMediaStreamDestination() { const n = node(); n.stream = new Stream([track()]); return n; }
  }
  const mic = track();
  for (const [key, value] of Object.entries({
    Audio: class { async play() {} pause() {} },
    AudioContext: Context, MediaStream: Stream,
    navigator: { mediaDevices: { getUserMedia: () => permission ?? Promise.resolve(new Stream([mic])) } }
  })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  return { nodes, mic, track, Stream, resumes: () => resumes };
}

test('joins, plays remotes, mutes and produces independent mixed tracks', async t => {
  const env = setup(t);
  const graph = createVoiceGraph();
  const remote = env.track();
  graph.remote('other', remote);
  assert.throws(() => graph.mix());
  assert.equal(await graph.join(), env.mic);
  assert.equal(env.resumes(), 1);
  const sources = env.nodes.filter(n => n.stream);
  assert.ok(sources.length >= 3);
  graph.mute(true);
  assert.equal(env.mic.enabled, false);
  assert.ok(env.nodes.some(n => n.gain.value === 0));
  const first = graph.mix().getAudioTracks()[0];
  const second = graph.mix().getAudioTracks()[0];
  assert.notEqual(first, second);
  first.stop();
  assert.equal(second.stopped, false);
  graph.remote('other', null);
  graph.close();
  assert.equal(remote.stopped, false);
  assert.equal(env.mic.stopped, true);
  assert.throws(() => graph.mix());
});

test('closing during permission stops the late microphone', async t => {
  let resolve;
  const permission = new Promise(r => { resolve = r; });
  const env = setup(t, permission);
  const graph = createVoiceGraph();
  const pending = graph.join();
  graph.close();
  resolve(new env.Stream([env.mic]));
  await assert.rejects(pending, /closed/);
  assert.equal(env.mic.stopped, true);
});
