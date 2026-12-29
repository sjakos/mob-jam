import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { AccessToken } from 'livekit-server-sdk';
import { mesh } from './mesh.js';

const secret = randomBytes(32).toString('hex');
const endpoint = '127.0.0.1:17880';
const sdk = fileURLToPath(new URL('./node_modules/livekit-client/dist/livekit-client.umd.js', import.meta.url));
const config = {
  logging: {level:'warn'}, port: 17880, bind_addresses: ['127.0.0.1'],
  rtc: { node_ip:'127.0.0.1', enable_loopback_candidate:true, tcp_port:17881, udp_port:17882 },
};
async function sfu(pages) {
  await Promise.all(pages.map(async (page, i) => {
    const token = new AccessToken('benchmark', secret, { identity: String(i), ttl: '5m' });
    token.addGrant({ roomJoin: true, room:'synthetic', canPublishData:false });
    await page.addScriptTag({ path:sdk });
    await page.evaluate(async ({url, jwt}) => {
      const room = window.room = new LivekitClient.Room({ adaptiveStream:false, dynacast:false });
      await room.connect(url, jwt, { autoSubscribe:false, rtcConfig:{iceServers:[]} });
      await room.localParticipant.publishTrack(window.sampleTrack, {
        videoCodec:'vp8', simulcast:false, screenShareEncoding:{maxBitrate:350000,maxFramerate:12}, source:LivekitClient.Track.Source.ScreenShare,
      });
    }, {url:'ws://' + endpoint, jwt:await token.toJwt()});
  }));
  await Promise.all(pages.map(page => page.waitForFunction(() =>
    window.room.remoteParticipants.size === 2 &&
    [...window.room.remoteParticipants.values()].every(p => p.videoTrackPublications.size === 1))));
  return {
    async select(single) {
      await Promise.all(pages.map((page, index) => page.evaluate(({single,index}) => {
        for (const remote of window.room.remoteParticipants.values()) {
          for (const pub of remote.videoTrackPublications.values()) {
            pub.setSubscribed(!single || Number(remote.identity) === (index + 1) % 3);
          }
        }
      }, {single,index})));
    },
    close: () => Promise.all(pages.map(page => page.evaluate(() => window.room.disconnect()))),
  };
}

async function seat(browser, index) {
  const page = await browser.newPage();
  await page.goto('http://' + endpoint + '/');
  await page.evaluate(index => {
    document.body.innerHTML = '<canvas width="640" height="360"></canvas>';
    const pcs = [];
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(...args) { super(...args); pcs.push(this); }
    };
    const canvas = document.querySelector('canvas'), ctx = canvas.getContext('2d');
    let frame = 0;
    setInterval(() => {
      ctx.fillStyle = '#163538'; ctx.fillRect(0,0,640,360);
      ctx.fillStyle = '#f2e9ba'; ctx.font = '32px sans-serif';
      ctx.fillText('Invite review · ' + index, 40, 80);
      ctx.fillRect((frame++ * 9) % 500, 180, 132, 64);
    }, 80);
    window.sampleTrack = canvas.captureStream(12).getVideoTracks()[0];
    window.sampleTrack.contentHint = 'detail';
    window.readStats = async () => {
      const stats = {};
      for (const [i,pc] of pcs.entries()) {
        if (pc.connectionState !== 'connected') continue;
        for (const r of (await pc.getStats()).values()) {
          if (r.kind !== 'video') continue;
          const key = i + ':' + r.id;
          if (r.type === 'outbound-rtp' && r.framesEncoded && r.framesPerSecond) {
            if (r.frameWidth !== 640 || r.frameHeight !== 360) throw Error('Unexpected video dimensions');
          }
          if (r.type === 'outbound-rtp') stats[key] = ['up',r.bytesSent,r.framesEncoded];
          if (r.type === 'inbound-rtp') stats[key] = ['down',r.bytesReceived,r.framesReceived];
        }
      }
      return {time:performance.now(),stats};
    };
  }, index);
  return page;
}

async function measure(browser, connect) {
  const pages = await Promise.all([0,1,2].map(i => seat(browser,i)));
  const group = await connect(pages);
  const sample = () => Promise.all(pages.map(p => p.evaluate(() => window.readStats())));
  try {
    for (const phase of ['all','one','restored']) {
      const single = phase === 'one';
      await group.select(single);
      await wait(2000);
      const begin = await sample();
      await wait(4000);
      const end = await sample();
      const results = end.map(({time,stats}, i) => {
        const values = {up:0, down:0, sent:0, received:0, frames:0};
        for (const [key,[direction,bytes,frames]] of Object.entries(stats)) {
          const old = begin[i].stats[key];
          if (!old || frames <= old[2]) continue;
          if (direction === 'up') values.frames += frames - old[2];
          values[direction] += (bytes-old[1])*8/(time-begin[i].time);
          values[direction === 'up' ? 'sent' : 'received']++;
        }
        return {...values, up:Math.round(values.up), down:Math.round(values.down)};
      });
      console.log(connect.name, phase, JSON.stringify(results));
      for (const r of results) {
        assert.equal(r.received, single ? 1 : 2);
        assert.equal(r.sent, single || connect === sfu ? 1 : 2);
        assert.ok(r.up > 0 && r.down > 0);
      }
    }
  } finally {
    await group.close();
    await Promise.all(pages.map(p => p.context().close()));
  }
}

const server = spawn(process.env.LIVEKIT_SERVER || 'livekit-server', [], {
  env:{PATH:process.env.PATH, LIVEKIT_KEYS:'benchmark: ' + secret, LIVEKIT_CONFIG:JSON.stringify(config)},
  stdio:['ignore','ignore','inherit'],
});
let startupError, browser;
server.on('error', e => { startupError = e; });
try {
  for (let i=0; i<50; i++) {
    if (startupError) throw startupError;
    if (server.exitCode !== null || i === 49) throw Error('Local LiveKit server unavailable');
    try { if ((await fetch('http://' + endpoint)).ok) break; } catch {}
    await wait(100);
  }
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || await (await import('@sparticuz/chromium')).default.executablePath(),
    args:['--no-sandbox','--disable-features=WebRtcHideLocalIpsWithMdns','--disable-background-timer-throttling'],
  });
  await measure(browser, sfu);
  await measure(browser, mesh);
} finally {
  server.kill('SIGTERM');
  await browser?.close();
}
