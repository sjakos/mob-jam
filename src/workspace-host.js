import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { WorkspaceStore } from './workspace-store.js';
import { createWorkspaceAuth } from './workspace-auth.js';
import { createWorkspaceAccess } from './workspace-access.js';
import { WorkspaceAdmission } from './workspace-admission.js';
import { redeemGuest, roomOperation } from './workspace-room-api.js';
import { createWorkspaceDocumentApi, documentPath, claimPath, WorkspaceDocumentRouteError } from './workspace-document-api.js';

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

function page(account, memberships) {
  const contents = account
    ? `<p>Signed in as <strong>${escape(account.name || 'Workspace member')}</strong></p>
      <form method="post" action="/auth/logout"><button>Sign out</button></form>
      <h2>Your workspaces</h2>
      <ul>${memberships.map(member => `<li>${escape(member.name)} · ${escape(member.role)}</li>`).join('')}</ul>
      <form method="post" action="/workspaces"><label>Workspace name <input required name="name" maxlength="100"></label>
      <button>Create workspace</button></form>
      <form method="post" action="/invitations/accept"><label>Membership invitation <input required name="token" autocomplete="off"></label>
      <button>Accept invitation</button></form>`
    : `<form method="post" action="/auth/login"><button>Sign in with your identity provider</button></form>`;
  return `<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Mob Workspace</title><link rel="stylesheet" href="/workspace.css">
    <main><h1>Mob Workspace</h1>${contents}<p><a href="/media">Join a managed media room</a></p></main></html>`;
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
  input,button {font:inherit;padding:8px 12px;border:1px solid #606168;border-radius:5px}
  button {background:#191a1d;color:white;cursor:pointer}
  :focus-visible {outline:3px solid #2538e9;outline-offset:3px}
`;

function mediaPage(livekit) {
  return `<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Workspace media room</title><link rel="stylesheet" href="/workspace.css">
    ${livekit ? '<script defer src="/workspace-livekit.js"></script>' : ''}
    <script defer src="/workspace-documents-panel.js"></script>
    <script defer src="/workspace-media.js"></script>
    <main><a href="/">Workspace</a><h1>Media room</h1>
    <form id="managed-room">
      <label>Workspace ID <input name="workspaceId" autocomplete="off"></label>
      <label>Room ID <input name="roomId" autocomplete="off"></label>
      <label>Guest invitation <input name="invitation" type="password" autocomplete="off"></label>
      <button type="submit">Join room</button>
    </form>
    <p id="managed-status" role="status"></p>
    <div class="media-controls">
      <button type="button" id="managed-mic" disabled>Join microphone</button>
      <button type="button" id="managed-share" disabled>Share screen</button>
      <button type="button" id="managed-leave" disabled>Leave room</button>
    </div>
    <div id="managed-media"></div>
    <section id="managed-documents" hidden></section>
    </main></html>`;
}

function mutation(store, path, principalId, data, checkMember) {
  if (path === '/workspaces' || path === '/api/workspaces') {
    if (typeof data.name !== 'string' || !data.name.trim() || data.name.trim().length > 100)
      throw new Error('Invalid workspace name');
    return data.key === undefined ? store.createWorkspace(principalId,data.name.trim()) :
      store.bootstrapWorkspace(principalId,data.key,data.name.trim());
  }
  if (path === '/invitations/accept') return store.acceptInvitation(principalId,data.token);
  const match = path.match(/^\/api\/workspaces\/([a-zA-Z0-9_-]+)\/(invite|role|remove|transfer)$/);
  if (!match) return undefined;
  const [,workspaceId,operation] = match;
  if (!checkMember(workspaceId)) throw new Error('Membership denied');
  if (operation === 'invite')
    return store.invite(principalId,workspaceId,data.role,{targetId:data.targetId});
  if (operation === 'role') store.setRole(principalId,workspaceId,data.principalId,data.role);
  else if (operation === 'remove') store.removeMember(principalId,workspaceId,data.principalId);
  else store.transferOwnership(principalId,workspaceId,data.principalId);
  return {ok:true};
}

export async function startWorkspace({database, issuer, clientId, clientSecret,
  publicUrl, port = 5190, testLoopback = false, now = Date.now, sessionTtlMs, tenantClaim, livekit} = {}) {
  if (typeof database !== 'string' || !database.trim()) throw new Error('Provide a Workspace database path');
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
  const access = createWorkspaceAccess({store,issuer,testLoopback,roomExists:(w,r) => rooms.roomExists(w,r)});
  const documentApi = createWorkspaceDocumentApi({store,rooms,now});
  let auth, origin;
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','same-origin');
    res.setHeader('X-Content-Type-Options','nosniff');
    const authorizationOrigin = auth?.authorizationOrigin ?? '';
    res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self' ${livekitOrigin} ${livekitHttp}; form-action 'self' ${authorizationOrigin}; frame-ancestors 'none'; base-uri 'none'`);
    try {
      if (!origin || req.headers.host !== origin.host || !req.url?.startsWith('/') || req.url.startsWith('//'))
        return json(res,403,{error:'Host refused'});
      const url = new URL(req.url,origin);
      if (url.origin !== origin.origin) return json(res,403,{error:'Origin refused'});
      if (!auth) return json(res,503,{error:'Workspace starting'});
      if (req.method === 'POST' && claimPath.test(url.pathname)) {
        if (req.headers.origin || req.headers.cookie) return json(res,403,{error:'Use your local gateway'});
        return json(res,200,documentApi.claim(url.pathname,await readBody(req)));
      }
      if (req.method === 'POST' && req.headers.origin !== origin.origin)
        return json(res,403,{error:'Origin refused'});
      if (req.method === 'POST' && documentPath.test(url.pathname)) {
        const view = documentApi.document({req,url,origin,data:await readBody(req),auth,access});
        return json(res,200,view);
      }
      if (url.pathname.startsWith('/auth/')) {
        if (await auth.handle(req,res,url)) return;
        return json(res,404,{error:'Unknown sign-in operation'});
      }
      if (req.method === 'GET' && url.pathname === '/media') {
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
        return res.end(mediaPage(!!livekit));
      }
      if (req.method === 'GET' && (['/workspace-media.js','/workspace-documents-panel.js'].includes(url.pathname) || (livekit && url.pathname === '/workspace-livekit.js'))) {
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
      const principalId = auth.principal(req);
      const account = principalId && store.getPrincipal(principalId);
      const evidence = auth.evidence(req);
      const checkMember = id => access.memberAllowed(id,principalId,evidence);
      const memberships = () => store.memberships(principalId).filter(m => checkMember(m.workspaceId));
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
        return res.end(page(account,account ? memberships() : []));
      }
      if (req.method === 'POST' && url.pathname === '/api/guests/redeem') {
        return json(res,200,redeemGuest(access.guests,origin,res,(await readBody(req)).token,now));
      }
      const isRoomRequest = req.method === 'POST' && /^\/api\/workspaces\/[a-f0-9-]+\/rooms(?:\/|$)/.test(url.pathname);
      if (isRoomRequest) {
        const outcome = await roomOperation({req,url,origin,data:await readBody(req),auth,access,rooms,store});
        return outcome === undefined ? json(res,404,{error:'Unknown room operation'}) : json(res,200,outcome);
      }
      if (!account) return json(res,401,{error:'Sign in to continue'});
      if (req.method === 'GET' && url.pathname === '/api/session')
        return json(res,200,{account,memberships:memberships()});
      if (req.method !== 'POST') return json(res,404,{error:'Unknown Workspace operation'});
      const data = await readBody(req);
      if (url.pathname === '/api/guests/convert') return json(res,200,access.guests.convert(principalId,data.token));
      const memberRoute = url.pathname.match(/^\/api\/workspaces\/([a-f0-9-]+)\/membership$/);
      if (memberRoute) {
        if (!checkMember(memberRoute[1])) return json(res,403,{error:'Membership denied'});
        return json(res,200,memberships().find(m => m.workspaceId === memberRoute[1]));
      }
      const outcome = access.manage(url.pathname,principalId,evidence,data) ??
        mutation(store,url.pathname,principalId,data,checkMember);
      if (outcome === undefined) return json(res,404,{error:'Unknown Workspace operation'});
      if (url.pathname.startsWith('/api/')) return json(res,200,outcome);
      res.writeHead(303,{Location:'/'});
      res.end();
    } catch (error) {
      if (!res.headersSent && error instanceof WorkspaceDocumentRouteError) json(res,error.status,{error:error.message});
      else if (!res.headersSent) json(res,400,{error:'Workspace operation could not be completed'});
      else res.end();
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
      server.listen(port,'127.0.0.1',ok);
    });
    origin = new URL(publicUrl ?? `http://127.0.0.1:${server.address().port}`);
    if (origin.pathname !== '/' || origin.username || origin.password || origin.search || origin.hash)
      throw new Error('Provide a bare Workspace origin');
    auth = await createWorkspaceAuth({publicUrl:origin.origin,issuer,clientId,clientSecret,store,testLoopback,now,sessionTtlMs,tenantClaim});
    return {url:origin.origin,store,revoke:auth.revoke,async close() { await closeServer(); try { await rooms.close(); } finally { store.close(); } }};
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
      publicUrl:process.env.MOB_WORKSPACE_URL, port:Number(process.env.MOB_WORKSPACE_PORT || 5190),
      testLoopback:process.env.MOB_WORKSPACE_TEST_LOOPBACK === '1',
      tenantClaim:process.env.MOB_OIDC_TENANT_CLAIM,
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
