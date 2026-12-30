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

export async function roomOperation({req,url,origin,data,auth,access,rooms,store}) {
  const match = url.pathname.match(/^\/api\/workspaces\/([a-f0-9-]+)\/rooms(?:\/([a-f0-9-]+)\/(join|heartbeat|refresh|signal|leave))?$/);
  if (!match) return;
  const [,workspaceId,roomId,operation] = match;
  const credential = {headers:{cookie:req.headers.cookie}};
  const principalId = auth.principal(credential);
  const memberValid = () => auth.principal(credential) === principalId &&
    access.memberAllowed(workspaceId,principalId,auth.evidence(credential));
  if (!roomId) {
    if (!principalId || !memberValid()) throw new Error('Membership denied');
    return rooms.create(principalId,workspaceId,data);
  }
  if (principalId && !memberValid()) throw new Error('Membership denied');
  let actor;
  if (principalId) {
    actor = {kind:'member',subject:principalId,label:store.getPrincipal(principalId).name || 'Member',valid:memberValid};
  } else {
    const proof = guestProof(req,origin);
    const guest = access.guests.resume(proof,workspaceId,roomId);
    if (!guest.permissions.includes('participate')) throw new Error('Guest participation unavailable');
    actor = {kind:'guest',subject:guest.sessionId,label:guest.alias,
      valid:() => access.guests.authorize(proof,workspaceId,roomId,'participate')};
  }
  if (operation === 'join') return rooms.join(workspaceId,roomId,actor);
  if (operation === 'heartbeat') return rooms.heartbeat(workspaceId,roomId,data.leaseId,actor);
  if (operation === 'refresh') return rooms.refresh(workspaceId,roomId,data.leaseId,actor);
  if (operation === 'signal') return rooms.signal(workspaceId,roomId,data.leaseId,actor,data.message);
  await rooms.leave(workspaceId,roomId,data.leaseId,actor);
  return {ok:true};
}
