import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { PostHog } from 'posthog-node';
import { WorkspaceStore } from './workspace-store.js';
import { createWorkspaceAuth } from './workspace-auth.js';
import { createWorkspaceAccess } from './workspace-access.js';
import { WorkspaceAdmission } from './workspace-admission.js';
import { mobMark, signalArtwork } from './mob-artwork.js';
import { redeemGuest, roomOperation } from './workspace-room-api.js';
import { createWorkspaceDocumentApi, documentPath, claimPath, WorkspaceDocumentRouteError } from './workspace-document-api.js';
import { createWorkspaceMcp, hostedMcpGrantPath, hostedMcpPath } from './workspace-mcp.js';

const escape = text => String(text ?? '').replace(/[&<>"']/g, char => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
}[char]));

function json(res, status, value) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(value));
}

async function readBody(req) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 65_536) throw new Error('Request too large');
    chunks.push(chunk);
  }
  const data = Buffer.concat(chunks).toString('utf8');
  const type = req.headers['content-type']?.split(';')[0];
  if (type === 'application/json') return JSON.parse(data);
  if (type === 'application/x-www-form-urlencoded') return Object.fromEntries(new URLSearchParams(data));
  throw new Error('Unsupported request');
}

function roomLinks(workspaceId, rooms) {
  return `<ul class="room-list" data-rooms>${rooms.length ? rooms.map(room => {
    const query = new URLSearchParams({workspaceId, roomId:room.id});
    return `<li><a href="/media?${escape(query)}">${escape(room.name)}</a><span>${room.transport === 'direct' ? 'Two-person room' : 'Group room'}</span></li>`;
  }).join('') : '<li>No rooms yet.</li>'}</ul>`;
}

function workspaceAliasDestination(requestTarget, origin) {
  const destination = new URL('/',origin);
  if (!requestTarget?.startsWith('/') || requestTarget.startsWith('//')) return destination.href;
  const requested = new URL(requestTarget,origin);
  if (requested.origin !== origin.origin) return destination.href;
  const keys = requested.pathname === '/media' ? ['workspaceId','roomId'] : requested.pathname === '/' ? ['workspace'] : [];
  if (requested.pathname === '/media') destination.pathname = '/media';
  for (const key of keys) {
    const value = requested.searchParams.get(key);
    if (/^[a-f0-9-]{36}$/.test(value ?? '')) destination.searchParams.set(key,value);
  }
  return destination.href;
}

function page(account, memberships, selected, rooms, socialPilot, requireApproval, waitlistStatus) {
  if (!account) return `<!doctype html>
  <html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Mob Mode · Workspace</title><link rel="stylesheet" href="/workspace-landing.css">
    <body class="workspace-landing">
    <header class="landing-header"><a class="landing-brand" href="/">${mobMark}<span>Mob Mode</span></a></header>
    <main class="landing-layout">
      <div class="landing-intro">
      <h1>Work through it together.</h1>
      <p class="landing-summary">Share a screen, talk through decisions, and bring your own agents into the same room.</p>
      ${requireApproval ? `<section class="landing-waitlist" aria-labelledby="waitlist-title">
        <h2 id="waitlist-title">Request Workspace access</h2>
        <p id="waitlist-help">Accounts are approved individually. Use the email you plan to sign in with.</p>
        ${waitlistStatus === 'requested' ? '<p role="status">Your request has been received.</p>' : ''}
        ${waitlistStatus === 'approval-required' ? '<p role="status">This sign-in requires owner approval and a verified email.</p>' : ''}
        <form method="post" action="/waitlist">
          <label>Email <input type="email" name="email" autocomplete="email" aria-describedby="waitlist-help" required maxlength="254"></label>
          <button class="landing-primary">Request access</button>
        </form>
      </section>` : ''}
      <div class="landing-entry">
        <form method="post" action="/auth/login"><button>Sign in with your identity provider</button></form>
        <a href="/media">Join with a room invitation <span aria-hidden="true">↗</span></a>
      </div>
      </div>
      <figure class="landing-preview" aria-label="Example Mob room">
        <div class="landing-preview-stage">
          <span>Shared stage</span>
          <svg viewBox="0 0 800 450" aria-hidden="true" fill="none" stroke="currentColor">${signalArtwork()}</svg>
        </div>
        <div class="landing-preview-notes">
          <span>Shared notes</span>
          <strong>Review the checkout flow</strong>
          <span>Agent review</span>
          <p>Compare the two ways to recover from a failed payment.</p>
        </div>
        <figcaption>Example room</figcaption>
      </figure>
    </main></body></html>`;
  const contents = `
      <aside class="workspace-account" aria-label="Account">
      <h2>Your workspaces</h2>
      <nav aria-label="Your workspaces"><ul>${memberships.map(member => `<li>
        <a href="/?workspace=${escape(member.workspaceId)}"${member === selected ? ' aria-current="page"' : ''}>${escape(member.name)} · ${escape(member.role)}</a></li>`).join('')}</ul></nav>
      <p>Signed in as <strong>${escape(account.name || 'Workspace member')}</strong></p>
      <form method="post" action="/auth/logout"><button>Sign out</button></form></aside>
      <div class="workspace-rooms">
      ${selected ? `<section aria-labelledby="workspace-title"><h1 id="workspace-title">${escape(selected.name)}</h1>
        <h2>Rooms</h2>${roomLinks(selected.workspaceId, rooms)}
        ${selected.role === 'owner'
          ? `<details class="workspace-management"${rooms.length ? '' : ' open'}><summary>Manage Workspace</summary>
            <section id="workspace-admin" data-workspace-id="${escape(selected.workspaceId)}"${socialPilot ? ' data-social-pilot' : ''} aria-label="Workspace administration"></section></details>`
          : ''}
      </section>` : '<h1>Mob Workspace</h1><p>Rooms appear here when you join a Workspace.</p>'}
      ${socialPilot ? '' :
        '<form method="post" action="/workspaces"><label>Workspace name <input required name="name" maxlength="100"></label><button>Create workspace</button></form>'}
      <form method="post" action="/invitations/accept"><label>Membership invitation <input required name="token" type="password" autocomplete="off"></label>
      <button>Accept invitation</button></form>
      <p><a href="/media">Join with a room invitation</a></p></div>`;
  return `<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Mob Workspace</title><link rel="stylesheet" href="/workspace-ui.css">
    ${selected?.role === 'owner' ? '<script defer src="/workspace-admin.js"></script>' : ''}
    <body>${workspaceHeader('/')}<main class="workspace-home">${contents}</main></body></html>`;
}
const css = `
  :root {font:16px/1.5 system-ui,sans-serif;background:#f7f7f3;color:#191a1d}
  body {margin:0;padding:clamp(20px,5vw,70px)}
  main {max-width:620px;margin:auto}
  h1 {letter-spacing:-.05em;font-size:clamp(32px,5vw,54px)}
  form {display:flex;flex-wrap:wrap;align-items:end;gap:10px;margin-block:20px}
  label {display:grid;gap:4px}
  #managed-media video {display:block;max-width:100%;max-height:64vh;margin-block:12px}
  .media-controls {display:flex;flex-wrap:wrap;gap:8px}
  input,button,select {font:inherit;padding:8px 12px;border:1px solid #606168;border-radius:5px;max-width:100%;box-sizing:border-box}
  details {border-block-start:1px solid #ccc;padding-block:12px}
  summary {cursor:pointer;font-weight:600}
  button {background:#191a1d;color:white;cursor:pointer}
  :focus-visible {outline:3px solid #2538e9;outline-offset:3px}
`;

const workspaceAssets = new Map([
  ['/workspace-landing.css', ['text/css; charset=utf-8',new URL('./workspace-landing.css',import.meta.url)]],
  ['/workspace-ui.css', ['text/css; charset=utf-8',new URL('./workspace-ui.css',import.meta.url)]],
  ['/workspace-design-tokens.css', ['text/css; charset=utf-8',new URL('./design-tokens.css',import.meta.url)]],
  ['/workspace-font.woff2', ['font/woff2',new URL('../node_modules/@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2',import.meta.url)]],
]);

function createLandingAnalytics(token, region) {
  if (!token) return () => {};
  if (!['us','eu'].includes(region) || !/^phc_[A-Za-z0-9_-]+$/.test(token))
    throw new Error('Invalid Workspace analytics configuration');
  let minute = 0;
  let count = 0;
  return (req, event) => {
    if (req.headers['sec-fetch-mode'] !== 'navigate' || req.headers['sec-gpc'] === '1' || req.headers.dnt === '1') return;
    const current = Math.floor(Date.now() / 60_000);
    if (current !== minute) {
      minute = current;
      count = 0;
    }
    if (count >= 30) return;
    count++;
    void fetch('https://' + region + '.i.posthog.com/i/v0/e/', {
      method:'POST', headers:{'Content-Type':'application/json'}, redirect:'error', signal:AbortSignal.timeout(2000),
      body:JSON.stringify({
        api_key:token, event, distinct_id:randomUUID(),
        properties:{$process_person_profile:false, $geoip_disable:true},
      }),
    }).then(response => response.body?.cancel()).catch(() => {});
  };
}

// SDK client for signed-in requests. The region is validated by createLandingAnalytics.
function createWorkspacePostHog(token, region) {
  if (!token) {
    if (process.env.NODE_ENV !== 'production')
      console.warn('MOB_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once MOB_POSTHOG_PROJECT_TOKEN is configured');
    return null;
  }
  return new PostHog(token, {host:'https://' + region + '.i.posthog.com', logs:{serviceName:'mob-workspace'}});
}

function workspaceHeader(href, links = '') {
  return `<header class="workspace-bar"><a class="workspace-brand" href="${escape(href)}">${mobMark}<span>Mob Mode</span></a>${links}</header>`;
}

function mediaPage(livekit, {workspaceId, roomId, roomName, stunUrl}) {
  const ids = workspaceId && roomId;
  const back = roomName ? '/?workspace=' + workspaceId : '/';
  return `<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escape(roomName || 'Join a room')} · Mob Mode</title><link rel="stylesheet" href="/workspace-ui.css">
    ${livekit ? '<script defer src="/workspace-livekit.js"></script>' : ''}
    <script defer src="/workspace-documents-panel.js"></script>
    <script defer src="/workspace-media.js"></script>
    <body>${workspaceHeader(back,'<nav aria-label="Room"><a href="#room-notebook">Notebook</a></nav>')}
    <main class="workspace-room">
      <div class="room-heading">
        <h1>${escape(roomName || 'Mob room')}</h1>
        <ul id="managed-people" aria-label="People in this room"></ul>
      </div>
      <section class="room-stage" aria-labelledby="stage-title">
        <div class="stage-bar"><h2 id="stage-title">Shared stage</h2><p id="managed-status" role="status">Ready to join</p>
          <label id="managed-source-label" hidden>Watch screen <select id="managed-source"></select></label>
          <button type="button" id="managed-focus" aria-pressed="false">Focus stage</button>
        </div>
        <div class="hosted-stage-screen">
          <div id="managed-empty">
            <svg viewBox="0 0 800 450" aria-hidden="true" fill="none" stroke="currentColor">${signalArtwork()}</svg>
            <p>No screen shared</p>
          </div>
          <div id="managed-media"></div>
          <video id="managed-preview" aria-label="Your shared screen" muted autoplay playsinline hidden></video>
        </div>
        <form id="managed-room"${stunUrl ? ` data-stun-url="${escape(stunUrl)}"` : ''}>
          ${ids ? `<input type="hidden" name="workspaceId" value="${escape(workspaceId)}"><input type="hidden" name="roomId" value="${escape(roomId)}">` :
            '<label>Workspace ID <input name="workspaceId" autocomplete="off"></label><label>Room ID <input name="roomId" autocomplete="off"></label>'}
          ${roomName ? '' : '<label>Guest invitation <input name="invitation" type="password" autocomplete="off"></label>'}
          <button type="submit" class="room-primary">Join room</button>
        </form>
        <div class="media-controls">
          <button type="button" id="managed-mic" disabled>Enable microphone</button>
          <button type="button" id="managed-share" disabled>Share screen</button>
          <button type="button" id="managed-leave" disabled>Leave room</button>
        </div>
      </section>
      <aside class="room-notebook" id="room-notebook" aria-label="Notebook" tabindex="-1">
        <p id="managed-notebook-hint">Join the room to open its shared notes and tasks.</p>
        <section id="managed-documents" hidden></section>
      </aside>
    </main></body></html>`;
}

function mutation(store, path, principalId, data, checkMember) {
  if (path === '/workspaces' || path === '/api/workspaces') {
    if (typeof data.name !== 'string' || !data.name.trim() || data.name.trim().length > 100)
      throw new Error('Invalid workspace name');
    return data.key === undefined ? store.createWorkspace(principalId,data.name.trim()) :
      store.bootstrapWorkspace(principalId,data.key,data.name.trim());
  }
  if (path === '/invitations/accept') return store.acceptInvitation(principalId,data.token);
  const match = path.match(/^\/api\/workspaces\/([a-zA-Z0-9_-]+)\/(invite|revoke-invite|role|remove|transfer)$/);
  if (!match) return undefined;
  const [,workspaceId,operation] = match;
  if (!checkMember(workspaceId)) throw new Error('Membership denied');
  if (operation === 'invite')
    return store.invite(principalId,workspaceId,data.role,{targetId:data.targetId});
  if (operation === 'revoke-invite') store.revokeInvitation(principalId,workspaceId,data.token);
  else if (operation === 'role') store.setRole(principalId,workspaceId,data.principalId,data.role);
  else if (operation === 'remove') store.removeMember(principalId,workspaceId,data.principalId);
  else store.transferOwnership(principalId,workspaceId,data.principalId);
  return {ok:true};
}

export async function startWorkspace({database, issuer, clientId, clientSecret, clientAuthMethod,
  publicUrl, port = 5190, testLoopback = false, now = Date.now, sessionTtlMs, tenantClaim, livekit,
  identityMode = 'oidc', listenHost = '127.0.0.1', redirectHosts = [], posthogToken, posthogRegion,
  requireApproval = false, pilotRoomGuests = false, stunUrl} = {}) {
  if (typeof database !== 'string' || !database.trim()) throw new Error('Provide a Workspace database path');
  if (!['127.0.0.1','0.0.0.0'].includes(listenHost) ||
    (listenHost === '0.0.0.0' && (!publicUrl || new URL(publicUrl).protocol !== 'https:' || testLoopback)))
    throw new Error('External Workspace listeners require an explicit HTTPS origin');
  if (!['oidc','social-pilot'].includes(identityMode)) throw new Error('Invalid Workspace identity mode');
  if (stunUrl && !/^stuns?:[a-z0-9.-]+(?::[0-9]{1,5})?$/i.test(stunUrl))
    throw new Error('Invalid Workspace STUN server');
  if (redirectHosts.length && (!publicUrl || new URL(publicUrl).protocol !== 'https:' ||
      redirectHosts.some(host => !/^[a-z0-9.-]+$/.test(host) || host === new URL(publicUrl).host)))
    throw new Error('Workspace redirect hosts require a separate canonical HTTPS origin');
  const captureLanding = createLandingAnalytics(posthogToken, posthogRegion);
  const posthog = createWorkspacePostHog(posthogToken, posthogRegion);
  const socialPilot = identityMode === 'social-pilot';
  if (socialPilot && !clientSecret) throw new Error('Social pilot requires a confidential OIDC client');
  let livekitOrigin = '', livekitHttp = '';
  if (livekit) {
    const endpoint = new URL(livekit.url);
    const loopback = ['127.0.0.1','[::1]','localhost'].includes(endpoint.hostname);
    if ((endpoint.protocol !== 'wss:' && !(testLoopback && loopback && endpoint.protocol === 'ws:')) ||
        endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== '/' ||
        !livekit.apiKey || !livekit.apiSecret) throw new Error('Invalid Workspace LiveKit configuration');
    livekitOrigin = endpoint.origin;
    livekitHttp = livekitOrigin.replace(/^ws/,'http');
  }
  const store = new WorkspaceStore(database,{now});
  const rooms = new WorkspaceAdmission(store,{livekit,now});
  const access = createWorkspaceAccess({store,issuer,testLoopback,socialPilot,pilotRoomGuests,
    roomExists:(w,r) => rooms.roomExists(w,r)});
  const documentApi = createWorkspaceDocumentApi({store,rooms,now});
  const roomMcp = createWorkspaceMcp({store,rooms,now});
  let auth, origin;
  const optedOut = req => req.headers['sec-gpc'] === '1' || req.headers.dnt === '1';
  const report = (req, event, properties) => {
    if (!optedOut(req)) posthog?.capture({
      event, distinctId:randomUUID(), properties,
      options:{process_person_profile:false,geoip_disable:true},
    });
  };
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','same-origin');
    res.setHeader('X-Content-Type-Options','nosniff');
    const authorizationOrigin = auth?.authorizationOrigin ?? '';
    res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'self'; font-src 'self'; script-src 'self'; connect-src 'self' ${livekitOrigin} ${livekitHttp}; form-action 'self' ${authorizationOrigin}; frame-ancestors 'none'; base-uri 'none'`);
    try {
      if (origin && redirectHosts.includes(req.headers.host) && ['GET','HEAD'].includes(req.method)) {
        res.writeHead(302,{Location:workspaceAliasDestination(req.url,origin),'Referrer-Policy':'no-referrer'});
        return res.end();
      }
      if (!origin || req.headers.host !== origin.host || !req.url?.startsWith('/') || req.url.startsWith('//'))
        return json(res,403,{error:'Host refused'});
      const url = new URL(req.url,origin);
      if (url.origin !== origin.origin) return json(res,403,{error:'Origin refused'});
      if (!auth) return json(res,503,{error:'Workspace starting'});
      if (hostedMcpPath.test(url.pathname)) return await roomMcp.handle(req,res,origin);
      if (req.method === 'POST' && claimPath.test(url.pathname)) {
        if (req.headers.origin || req.headers.cookie) return json(res,403,{error:'Use your local gateway'});
        return json(res,200,documentApi.claim(url.pathname,await readBody(req)));
      }
      if (req.method === 'POST' && req.headers.origin !== origin.origin)
        return json(res,403,{error:'Origin refused'});
      if (requireApproval && req.method === 'POST' && url.pathname === '/waitlist') {
        if (!store.requestWorkspaceAccess((await readBody(req)).email))
          return json(res,400,{error:'Unable to receive this request. Check your email address or try again later.'});
        res.writeHead(303,{Location:'/?waitlist=requested'});
        return res.end();
      }
      if (req.method === 'POST' && documentPath.test(url.pathname)) {
        const view = documentApi.document({req,url,origin,data:await readBody(req),auth,access});
        const [,workspaceId,roomId,operation] = url.pathname.match(documentPath);
        if (operation === 'read') view.mcpAgents = roomMcp.activity(workspaceId,roomId);
        return json(res,200,view);
      }
      if (req.method === 'POST' && hostedMcpGrantPath.test(url.pathname)) {
        const data = await readBody(req);
        try {
          return json(res,200,roomMcp.manage({url,data,req,origin,auth,access}));
        } catch {
          return json(res,403,{error:'Agent access unavailable. Join the room and accept the task before connecting.'});
        }
      }
      if (url.pathname.startsWith('/auth/')) {
        if (await auth.handle(req,res,url)) {
          if (req.method === 'POST' && url.pathname === '/auth/login' && res.statusCode === 303)
            captureLanding(req,'mob_workspace_sign_in_started');
          return;
        }
        return json(res,404,{error:'Unknown sign-in operation'});
      }
      if (req.method === 'GET' && url.pathname === '/media') {
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
        const id = key => /^[a-f0-9-]{36}$/.test(url.searchParams.get(key)) ? url.searchParams.get(key) : '';
        const workspaceId = id('workspaceId'), roomId = id('roomId');
        const principalId = auth.principal(req);
        const roomName = workspaceId && roomId && principalId &&
          access.memberAllowed(workspaceId,principalId,auth.evidence(req)) &&
          rooms.list(workspaceId).find(room => room.id === roomId)?.name;
        return res.end(mediaPage(!!livekit,{workspaceId,roomId,roomName,stunUrl}));
      }
      if (req.method === 'GET' && (['/workspace-media.js','/workspace-documents-panel.js','/workspace-admin.js'].includes(url.pathname) || (livekit && url.pathname === '/workspace-livekit.js'))) {
        const file = url.pathname === '/workspace-livekit.js'
          ? new URL('../node_modules/livekit-client/dist/livekit-client.umd.js',import.meta.url)
          : new URL('.' + url.pathname,import.meta.url);
        const bytes = await readFile(file);
        res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});
        return res.end(bytes);
      }
      if (req.method === 'GET' && url.pathname === '/workspace.css') {
        res.writeHead(200,{'Content-Type':'text/css; charset=utf-8'});
        return res.end(css);
      }
      if (req.method === 'GET' && workspaceAssets.has(url.pathname)) {
        const [type,file] = workspaceAssets.get(url.pathname);
        const bytes = await readFile(file);
        res.writeHead(200,{'Content-Type':type,'Cache-Control':'public, max-age=300'});
        return res.end(bytes);
      }
      const principalId = auth.principal(req);
      const account = principalId && store.getPrincipal(principalId);
      const evidence = auth.evidence(req);
      const checkMember = id => access.memberAllowed(id,principalId,evidence);
      const memberships = () => store.memberships(principalId).filter(m => checkMember(m.workspaceId));
      if (req.method === 'GET' && url.pathname === '/') {
        const items = account ? memberships() : [];
        const requested = url.searchParams.get('workspace');
        const selected = requested ? items.find(m => m.workspaceId === requested) : items[0];
        if (requested && !selected) {
          res.writeHead(account ? 403 : 401,{'Content-Type':'text/html; charset=utf-8'});
          return res.end('<!doctype html><html lang="en"><meta charset="utf-8"><title>Workspace access required</title><main><h1>Workspace access required</h1><p>Your current session cannot open this workspace.</p><a href="/">Return to Workspace</a></main></html>');
        }
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
        if (!account) captureLanding(req,'mob_landing_opened');
        return res.end(page(account,items,selected,selected ? rooms.list(selected.workspaceId) : [],socialPilot,
          requireApproval,url.searchParams.get('waitlist')));
      }
      if (req.method === 'POST' && url.pathname === '/api/guests/redeem') {
        const guest = redeemGuest(access.guests,origin,res,(await readBody(req)).token,now);
        report(req,'mob_workspace_guest_joined');
        return json(res,200,guest);
      }
      const isRoomRequest = req.method === 'POST' && /^\/api\/workspaces\/[a-f0-9-]+\/rooms(?:\/|$)/.test(url.pathname);
      if (isRoomRequest) {
        const outcome = await roomOperation({req,url,origin,data:await readBody(req),auth,access,rooms,store});
        if (url.pathname.endsWith('/rooms')) report(req,'mob_workspace_room_created');
        else if (url.pathname.endsWith('/join'))
          report(req,'mob_workspace_room_joined',{actor_kind:auth.principal(req) ? 'member' : 'guest'});
        return outcome === undefined ? json(res,404,{error:'Unknown room operation'}) : json(res,200,outcome);
      }
      if (!account) return json(res,401,{error:'Sign in to continue'});
      if (req.method === 'GET' && url.pathname === '/api/session')
        return json(res,200,{account,memberships:memberships()});
      if (req.method !== 'POST') return json(res,404,{error:'Unknown Workspace operation'});
      if (socialPilot) {
        if (url.pathname === '/workspaces' || url.pathname === '/api/workspaces')
          return json(res,403,{error:'Pilot workspaces are provisioned by the operator'});
        if (/^\/api\/workspaces\/[a-f0-9-]+\/sso\/(stage|enforce|rollback)$/.test(url.pathname))
          return json(res,403,{error:'Team SSO is disabled during the social sign-in pilot'});
      }
      const data = await readBody(req);
      const adminRoute = url.pathname.match(/^\/api\/workspaces\/([a-f0-9-]+)\/admin\/overview$/);
      if (adminRoute) {
        const [,id] = adminRoute;
        if (!checkMember(id) || !store.authorize(principalId,id,'manage'))
          return json(res,403,{error:'Workspace owner access required'});
        const disabled = access.sso.disabledMembers(principalId,id);
        return json(res,200,{
          issuer, principalId, livekit:!!livekit, roomGuestsAllowed:access.roomGuestsAllowed(id),
          members:store.listMembers(principalId,id).map(member => ({...member,disabled:disabled.has(member.principalId)})),
          guests:access.guests.list(principalId,id),
          policy:access.sso.getPolicy(principalId,id), audit:access.sso.audit(principalId,id),
          activity:store.recentOperations(principalId,id),
          rooms:rooms.list(id),
        });
      }
      if (url.pathname === '/api/guests/convert') return json(res,200,access.guests.convert(principalId,data.token));
      const memberRoute = url.pathname.match(/^\/api\/workspaces\/([a-f0-9-]+)\/membership$/);
      if (memberRoute) {
        if (!checkMember(memberRoute[1])) return json(res,403,{error:'Membership denied'});
        return json(res,200,memberships().find(m => m.workspaceId === memberRoute[1]));
      }
      const outcome = access.manage(url.pathname,principalId,evidence,data) ??
        mutation(store,url.pathname,principalId,data,checkMember);
      if (outcome === undefined) return json(res,404,{error:'Unknown Workspace operation'});
      if (url.pathname === '/workspaces' || url.pathname === '/api/workspaces') report(req,'mob_workspace_created');
      else if (url.pathname === '/invitations/accept') report(req,'mob_workspace_invitation_accepted');
      else if (/^\/api\/workspaces\/[a-zA-Z0-9_-]+\/invite$/.test(url.pathname))
        report(req,'mob_workspace_member_invited',{role:data.role});
      if (url.pathname.startsWith('/api/')) return json(res,200,outcome);
      res.writeHead(303,{Location:'/'});
      res.end();
    } catch (error) {
      if (!res.headersSent && error instanceof WorkspaceDocumentRouteError) json(res,error.status,{error:error.message});
      else if (!res.headersSent && req.method === 'POST' && req.url === '/invitations/accept') {
        res.writeHead(400,{'Content-Type':'text/html; charset=utf-8'});
        res.end('<!doctype html><html lang="en"><meta charset="utf-8"><title>Invitation unavailable</title><main><h1>Invitation unavailable</h1><p>Check the invitation or ask the workspace owner for a new one.</p><a href="/">Return to Workspace</a></main></html>');
      }
      else if (!res.headersSent) json(res,400,{error:'Workspace operation could not be completed'});
      else res.end();
      // No error message or URL: either can carry user input or invitation tokens.
      if (!optedOut(req)) posthog?.logger.warn('workspace request failed',{method:req.method,status:res.statusCode});
    }
  });
  const closeServer = () => new Promise((ok,fail) => {
    if (!server.listening) return ok();
    server.closeAllConnections();
    server.close(error => error ? fail(error) : ok());
  });
  try {
    await new Promise((ok,fail) => {
      server.once('error',fail);
      server.listen(port,listenHost,ok);
    });
    origin = new URL(publicUrl ?? `http://127.0.0.1:${server.address().port}`);
    if (origin.pathname !== '/' || origin.username || origin.password || origin.search || origin.hash)
      throw new Error('Provide a bare Workspace origin');
    const workspaceAuth = await createWorkspaceAuth({
      publicUrl:origin.origin,issuer,clientId,clientSecret,clientAuthMethod,store,testLoopback,now,sessionTtlMs,tenantClaim,socialPilot,
      requireApproval,
    });
    store.configureIdentityMode({socialPilot,issuer,clientId});
    auth = workspaceAuth;
    posthog?.logger.info('workspace server started',{identity_mode:identityMode,livekit_enabled:!!livekit});
    return {url:origin.origin,store,revoke:auth.revoke,async close() { await closeServer(); try { await rooms.close(); } finally { store.close(); await posthog?.shutdown(2000).catch(() => {}); } }};
  } catch (error) {
    await closeServer();
    await rooms.close();
    store.close();
    throw error;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const workspace = await startWorkspace({
      database:process.env.MOB_WORKSPACE_DB, issuer:process.env.MOB_OIDC_ISSUER,
      clientId:process.env.MOB_OIDC_CLIENT_ID, clientSecret:process.env.MOB_OIDC_CLIENT_SECRET,
      clientAuthMethod:process.env.MOB_OIDC_CLIENT_AUTH_METHOD,
      publicUrl:process.env.MOB_WORKSPACE_URL, port:Number(process.env.MOB_WORKSPACE_PORT || 5190),
      listenHost:process.env.MOB_WORKSPACE_LISTEN_HOST,
      testLoopback:process.env.MOB_WORKSPACE_TEST_LOOPBACK === '1',
      tenantClaim:process.env.MOB_OIDC_TENANT_CLAIM,
      identityMode:process.env.MOB_WORKSPACE_IDENTITY_MODE,
      requireApproval:process.env.MOB_WORKSPACE_REQUIRE_APPROVAL === '1',
      pilotRoomGuests:process.env.MOB_WORKSPACE_PILOT_ROOM_GUESTS === '1',
      stunUrl:process.env.MOB_WORKSPACE_STUN_URL,
      redirectHosts:process.env.MOB_WORKSPACE_REDIRECT_HOSTS?.split(','),
      posthogToken:process.env.MOB_POSTHOG_PROJECT_TOKEN,
      posthogRegion:process.env.MOB_POSTHOG_REGION,
      livekit:process.env.MOB_WORKSPACE_LIVEKIT_URL ? {
        url:process.env.MOB_WORKSPACE_LIVEKIT_URL,
        apiKey:process.env.LIVEKIT_API_KEY, apiSecret:process.env.LIVEKIT_API_SECRET,
      } : undefined,
    });
    console.log(workspace.url);
    for (const signal of ['SIGTERM','SIGINT']) process.once(signal, () => void workspace.close());
  } catch {
    console.error('Workspace startup failed. Check the database, public origin and identity provider settings.');
    process.exitCode = 1;
  }
}
