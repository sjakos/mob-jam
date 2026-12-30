import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { WorkspaceStore } from './workspace-store.js';
import { createWorkspaceAuth } from './workspace-auth.js';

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
    if (bytes > 8192) throw new Error('Request too large');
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
    <main><h1>Mob Workspace</h1>${contents}</main></html>`;
}
const css = `
  :root {font:16px/1.5 system-ui,sans-serif;background:#f7f7f3;color:#191a1d}
  body {margin:0;padding:clamp(20px,5vw,70px)}
  main {max-width:620px;margin:auto}
  h1 {letter-spacing:-.05em;font-size:clamp(32px,5vw,54px)}
  form {display:flex;flex-wrap:wrap;align-items:end;gap:10px;margin-block:20px}
  label {display:grid;gap:4px}
  input,button {font:inherit;padding:8px 12px;border:1px solid #606168;border-radius:5px}
  button {background:#191a1d;color:white;cursor:pointer}
  :focus-visible {outline:3px solid #2538e9;outline-offset:3px}
`;

function mutation(store, path, principalId, data) {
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
  if (operation === 'invite')
    return store.invite(principalId,workspaceId,data.role,{targetId:data.targetId});
  if (operation === 'role') store.setRole(principalId,workspaceId,data.principalId,data.role);
  else if (operation === 'remove') store.removeMember(principalId,workspaceId,data.principalId);
  else store.transferOwnership(principalId,workspaceId,data.principalId);
  return {ok:true};
}

export async function startWorkspace({database, issuer, clientId, clientSecret,
  publicUrl, port = 5190, testLoopback = false, now, sessionTtlMs} = {}) {
  if (typeof database !== 'string' || !database.trim()) throw new Error('Provide a Workspace database path');
  const store = new WorkspaceStore(database);
  let auth, origin;
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','same-origin');
    res.setHeader('X-Content-Type-Options','nosniff');
    const authorizationOrigin = auth?.authorizationOrigin ?? '';
    res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'self'; form-action 'self' ${authorizationOrigin}; frame-ancestors 'none'; base-uri 'none'`);
    try {
      if (!origin || req.headers.host !== origin.host || !req.url?.startsWith('/') || req.url.startsWith('//'))
        return json(res,403,{error:'Host refused'});
      if (req.method === 'POST' && req.headers.origin !== origin.origin)
        return json(res,403,{error:'Origin refused'});
      const url = new URL(req.url,origin);
      if (url.origin !== origin.origin) return json(res,403,{error:'Origin refused'});
      if (!auth) return json(res,503,{error:'Workspace starting'});
      if (url.pathname.startsWith('/auth/')) {
        if (await auth.handle(req,res,url)) return;
        return json(res,404,{error:'Unknown sign-in operation'});
      }
      if (req.method === 'GET' && url.pathname === '/workspace.css') {
        res.writeHead(200,{'Content-Type':'text/css; charset=utf-8'});
        return res.end(css);
      }
      const principalId = auth.principal(req);
      const account = principalId && store.getPrincipal(principalId);
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
        return res.end(page(account,account ? store.memberships(principalId) : []));
      }
      if (!account) return json(res,401,{error:'Sign in to continue'});
      if (req.method === 'GET' && url.pathname === '/api/session')
        return json(res,200,{account,memberships:store.memberships(principalId)});
      if (req.method !== 'POST') return json(res,404,{error:'Unknown Workspace operation'});
      const outcome = mutation(store,url.pathname,principalId,await readBody(req));
      if (outcome === undefined) return json(res,404,{error:'Unknown Workspace operation'});
      if (url.pathname.startsWith('/api/')) return json(res,200,outcome);
      res.writeHead(303,{Location:'/'});
      res.end();
    } catch {
      if (!res.headersSent) json(res,400,{error:'Workspace operation could not be completed'});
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
    auth = await createWorkspaceAuth({publicUrl:origin.origin,issuer,clientId,clientSecret,store,testLoopback,now,sessionTtlMs});
    return {url:origin.origin,store,revoke:auth.revoke,async close() { await closeServer(); store.close(); }};
  } catch (error) {
    await closeServer();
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
    });
    console.log(workspace.url);
    for (const signal of ['SIGTERM','SIGINT']) process.once(signal, () => void workspace.close());
  } catch {
    console.error('Workspace startup failed. Check the database, public origin and identity provider settings.');
    process.exitCode = 1;
  }
}
