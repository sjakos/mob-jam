import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startHost } from '../src/host.js';

// Test the actual outgoing mixed track at a local WebRTC receiver, without an API key.
async function accept(sdp) {
  const pc = window.receiver = new RTCPeerConnection({iceServers:[]});
  pc.ondatachannel = ({channel}) => {
    window.events = channel;
    channel.onopen = () => channel.send(JSON.stringify({type:'session.started'}));
  };
  pc.ontrack = ({track}) => {
    if (track.kind !== 'audio') throw Error('Unexpected screen');
    const ctx = window.toneContext;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 4096;
    analyser.smoothingTimeConstant = 0;
    const stream = new MediaStream([track]);
    window.sink = new Audio();
    window.sink.muted = true;
    window.sink.srcObject = stream;
    window.sink.play().catch(() => {});
    window.source = ctx.createMediaStreamSource(stream);
    window.source.connect(analyser);
    analyser.connect(ctx.destination);
    window.level = hz => {
      const bins = new Float32Array(analyser.frequencyBinCount);
      analyser.getFloatFrequencyData(bins);
      const i = Math.round(hz*analyser.fftSize/ctx.sampleRate);
      return Math.max(...bins.slice(i-2,i+3));
    };
  };
  await pc.setRemoteDescription({type:'offer',sdp});
  await pc.setLocalDescription(await pc.createAnswer());
  if (pc.iceGatheringState !== 'complete') await new Promise(resolve => {
    pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') resolve(); };
  });
  return pc.localDescription.sdp;
}

export async function rehearseVoice(t, group) {
  const browser = await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH || await (await import('@sparticuz/chromium')).default.executablePath(),
    args:['--no-sandbox','--disable-features=WebRtcHideLocalIpsWithMdns'],
  });
  t.after(() => browser.close());
  const names = group ? ['alex','blair','cam'] : ['alex','blair'];
  const hz = [440,730,1130];
  let sessions = 0;
  const pages = await Promise.all(names.map(async (identity,i) => {
    const p = await browser.newPage();
    p.setDefaultTimeout(12000);
    const host = await startHost({
      group: group && {room:group.room,url:group.url,identity},
      live:{apiKey:i===0?'local-test':'',connect:offer => {
        sessions++;
        assert.ok(!offer.includes('m=video'));
        return p.evaluate(accept,offer);
      }},
    });
    t.after(() => host.close());
    await p.goto(host.url);
    await p.evaluate(freq => {
      const original = AudioContext.prototype.createMediaStreamSource;
      AudioContext.prototype.createMediaStreamSource = function(stream) {
        const source = original.call(this,stream);
        if (stream.getAudioTracks()[0] !== window.mic && this !== window.toneContext) {
          const meter = this.createAnalyser();
          source.connect(meter);
          window.hearing = () => {
            const levels = new Float32Array(meter.frequencyBinCount);
            meter.getFloatFrequencyData(levels);
            return Math.max(...levels)>-50;
          };
        }
        return source;
      };
      navigator.mediaDevices.getUserMedia = async () => {
        const ctx = window.toneContext = new AudioContext();
        await ctx.resume();
        const oscillator = ctx.createOscillator(), gain = ctx.createGain();
        oscillator.frequency.value = freq;
        gain.gain.value = 0.15;
        const dest = ctx.createMediaStreamDestination();
        oscillator.connect(gain).connect(dest);
        oscillator.start();
        window.mic = dest.stream.getAudioTracks()[0];
        return dest.stream;
      };
    },hz[i]);
    if (!i) {
      await p.fill('#bridge-token',host.bridgeToken);
      await p.click('#bridge-connect');
      await p.waitForSelector('#bridge-status:text-is("Bridge connected")');
    }
    return p;
  }));
  const [a,b,c] = pages;
  async function join(i) {
    const p=pages[i];
    await p.fill('[data-join] input',await group.invite(names[i]));
    await p.click('[data-join] button');
    await p.waitForSelector('#group-panel[data-state=Connected]');
  }
  if (group) {
    await join(0); await join(1);
  } else {
    for (const [from,to,button] of [[a,b,'#offer'],[b,a,'#answer']]) {
      await from.click(button);
      await from.waitForFunction(() => document.querySelector('#outgoing').value);
      await to.fill('#incoming',await from.inputValue('#outgoing'));
    }
    await a.click('#accept');
  }
  async function voice(p) {
    await p.waitForSelector('[data-join-voice]');
    assert.ok(!await p.evaluate(() => !!window.mic));
    await p.click('[data-join-voice]');
    await p.waitForSelector('[data-mic-state]:text-is("Mic live")');
  }
  await voice(a); await voice(b);
  for (const p of [a,b]) await p.waitForSelector('[data-audio-info]:has-text("connected with")');
  await Promise.all([a,b].map(p => p.waitForFunction(() => window.hearing?.())));
  await a.click('[data-request]');
  await b.click('[data-end]');
  await a.waitForSelector('[data-request]');
  assert.equal(sessions,0);
  async function start(participants) {
    await a.click('[data-request]');
    for (const p of participants) {
      assert.ok(!await a.isVisible('[data-begin]'));
      await p.click('[data-allow]');
    }
    await a.click('[data-begin]');
    await a.waitForSelector('#capture-state:text-is("Room audio")');
    await a.waitForFunction(freqs => freqs.every(f => window.level?.(f)>-46),hz.slice(0,participants.length+1));
  }
  await start([b]);
  await b.click('[data-mute]');
  await a.waitForFunction(() => window.level(440)>-46 && window.level(730)<-55);
  await b.click('[data-mute]');
  await a.waitForFunction(() => window.level(730)>-46);
  if (group) {
    await join(2);
    await a.waitForSelector('#capture-state:text-is("Room facilitation stopped")');
    await voice(c);
    await start([b,c]);
  }
  await a.evaluate(() => window.events.send(JSON.stringify({type:'session.input_transcript.delta',delta:'Document the invitation policy.'})));
  await a.waitForSelector('[data-ambient-count]:text-is("1")');
  assert.equal(await b.textContent('[data-ambient-count]'),'0');
  await b.click('[data-end]');
  await a.waitForSelector('#capture-state:text-is("Room facilitation stopped")');
  await a.waitForFunction(() => window.events.readyState === 'closed');
  assert.equal(await a.evaluate(() => window.mic.readyState),'live');
  assert.equal(sessions,group ? 2 : 1);
  // A revoked request must stay closed even if the picker returns later.
  await a.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = () => new Promise(resolve => {
      window.choose = () => {
        const stream = document.createElement('canvas').captureStream(10);
        window.late = stream.getVideoTracks()[0];
        window.late.getSettings = () => ({displaySurface:'browser'});
        resolve(stream);
      };
    });
  });
  await a.check('[data-ai-screen]');
  await a.click('[data-request]');
  await b.waitForSelector('[data-explain]:has-text("selected window")');
  await b.click('[data-allow]');
  if (group) await c.click('[data-allow]');
  await a.click('[data-begin]');
  await a.waitForFunction(() => !!window.choose);
  await b.click('[data-end]');
  await a.waitForSelector('#capture-state:text-is("Room facilitation stopped")');
  await a.evaluate(() => window.choose());
  await a.waitForFunction(() => window.late?.readyState === 'ended');
  assert.equal(sessions, group ? 2 : 1);
  await a.click('[data-leave-voice]');
  assert.equal(await a.evaluate(() => window.mic.readyState),'ended');
  await b.click(group ? '[data-leave]' : '#disconnect');
  assert.equal(await b.evaluate(() => window.mic.readyState),'ended');
}
