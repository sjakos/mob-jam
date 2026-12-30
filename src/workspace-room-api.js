const cookieName = origin => origin.protocol === 'https:' ? '__Host-mob-guest' : 'mob-test-guest';

function guestProof(req, origin) {
  const key = cookieName(origin) + '=';
  const values = (req.headers.cookie || '').split(';').map(value => value.trim()).filter(value => value.startsWith(key));
  const proof = values.length === 1 ? values[0].slice(key.length) : '';
  return /^[a-zA-Z0-9_-]{43}$/.test(proof) ? proof : undefined;
}

export function redeemGuest(guests, origin, res, token, now) {
  const {proof, ...guest} = guests.redeem(token);
  const seconds = Math.max(0, Math.floor((guest.expiresAt - now()) / 1000));
  res.setHeader('Set-Cookie', cookieName(origin) + '=' + proof +
    '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + seconds + (origin.protocol === 'https:' ? '; Secure' : ''));
  return guest;
}

export function workspaceRoomActor({req,origin,auth,access,store}, workspaceId, roomId) {
  const credential = {headers:{cookie:req.headers.cookie}};
  const principalId = auth.principal(credential);
  const memberValid = () => !!principalId && auth.principal(credential) === principalId &&
    access.memberAllowed(workspaceId,principalId,auth.evidence(credential));
  if (principalId) {
    if (!memberValid()) throw new Error('Membership denied');
    return {kind:'member',subject:principalId,label:store.getPrincipal(principalId).name || 'Member',
      workspaceId,roomId,valid:memberValid,canWrite:() => store.authorize(principalId,workspaceId,'write')};
  }
  if (!roomId) throw new Error('Membership required');
  const proof = guestProof(req,origin);
  const guest = access.guests.resume(proof,workspaceId,roomId);
  if (!guest.permissions.includes('participate')) throw new Error('Guest participation unavailable');
  return {kind:'guest',subject:guest.sessionId,label:guest.alias,workspaceId,roomId,
    valid:() => access.guests.authorize(proof,workspaceId,roomId,'participate'),
    canWrite:() => access.guests.authorize(proof,workspaceId,roomId,'edit')};
}

export async function roomOperation({url,data,rooms,...context}) {
  const match = url.pathname.match(/^\/api\/workspaces\/([a-f0-9-]+)\/rooms(?:\/([a-f0-9-]+)\/(join|heartbeat|refresh|signal|leave))?$/);
  if (!match) return;
  const [,workspaceId,roomId,operation] = match;
  const actor = workspaceRoomActor(context,workspaceId,roomId);
  if (!roomId) return rooms.create(actor.subject,workspaceId,data);
  if (operation === 'join') return rooms.join(workspaceId,roomId,actor);
  if (operation === 'heartbeat') return rooms.heartbeat(workspaceId,roomId,data.leaseId,actor);
  if (operation === 'refresh') return rooms.refresh(workspaceId,roomId,data.leaseId,actor);
  if (operation === 'signal') return rooms.signal(workspaceId,roomId,data.leaseId,actor,data.message);
  await rooms.leave(workspaceId,roomId,data.leaseId,actor);
  return {ok:true};
}
