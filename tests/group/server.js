import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { createGroupInvite } from '../../scripts/group-invite.js';

const apiSecret = randomBytes(32).toString('hex');
const apiKey = 'rehearsal', room = 'design', url = 'ws://127.0.0.1:17890';
const invite = identity => createGroupInvite({room,identity,apiKey,apiSecret});

async function launchServer(t) {
  const server = spawn(process.env.LIVEKIT_SERVER || 'livekit-server', [], {
    env:{PATH:process.env.PATH, LIVEKIT_KEYS:apiKey + ': ' + apiSecret, LIVEKIT_CONFIG:JSON.stringify({
      port:17890, bind_addresses:['127.0.0.1'], logging:{level:'warn'},
      rtc:{node_ip:'127.0.0.1',enable_loopback_candidate:true,tcp_port:17891,udp_port:17892},
    })}, stdio:['ignore','ignore','inherit'],
  });
  let error;
  server.on('error', e => { error = e; });
  t.after(async () => {
    if (server.exitCode !== null || !server.pid) return;
    const exited = new Promise(resolve => server.once('exit',resolve));
    server.kill('SIGTERM');
    const timer = setTimeout(() => server.kill('SIGKILL'), 2500);
    await exited;
    clearTimeout(timer);
  });
  for (let i=0;i<50;i++) {
    if (error) throw error;
    if (server.exitCode !== null) break;
    try { if ((await fetch('http://127.0.0.1:17890')).ok) return; } catch {}
    await wait(100);
  }
  throw Error('Start with LIVEKIT_SERVER pointing to a LiveKit executable and ports 17890–17892 free');
}

export { launchServer, invite, room, url, apiSecret };
