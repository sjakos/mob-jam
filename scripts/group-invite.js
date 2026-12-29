import { AccessToken, TrackSource } from 'livekit-server-sdk';
import { pathToFileURL } from 'node:url';

const identifier = /^[a-zA-Z0-9_-]{1,64}$/;

export async function createGroupInvite({ room, identity, apiKey, apiSecret } = {}) {
  if (typeof room !== 'string' || !identifier.test(room)) {
    throw new Error('Invalid room identifier');
  }
  if (typeof identity !== 'string' || !identifier.test(identity)) {
    throw new Error('Invalid participant identity');
  }
  if (typeof apiKey !== 'string' || !apiKey.trim() ||
      typeof apiSecret !== 'string' || !apiSecret.trim()) {
    throw new Error('LiveKit credentials are required');
  }

  const token = new AccessToken(apiKey, apiSecret, { identity, ttl: '30m' });
  token.addGrant({
    roomJoin: true,
    room,
    canPublish: true,
    canPublishSources: [TrackSource.SCREEN_SHARE, TrackSource.MICROPHONE],
    canPublishData: true,
    canSubscribe: true,
    roomAdmin: false,
  });
  return token.toJwt();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [room, identity, ...extra] = process.argv.slice(2);
  try {
    if (extra.length || !room || !identity) throw new Error('Usage: node scripts/group-invite.js <room> <identity>');
    const token = await createGroupInvite({
      room, identity,
      apiKey: process.env.LIVEKIT_API_KEY,
      apiSecret: process.env.LIVEKIT_API_SECRET,
    });
    process.stdout.write(token + '\n');
  } catch (error) {
    process.stderr.write((error.message || 'Unable to create invite') + '\n');
    process.exitCode = 1;
  }
}
