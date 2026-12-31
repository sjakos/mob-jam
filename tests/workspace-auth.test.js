import test from 'node:test';
import assert from 'node:assert/strict';
import { startWorkspace } from '../src/workspace-host.js';
import { startWorkspaceIdp } from './fixtures/workspace-idp.js';

const cookie = (res, name) => res.headers.getSetCookie().find(value =>
  value.startsWith(name + '=') && !value.startsWith(name + '=;'))?.split(';')[0];

test('Workspace rejects external binds without an explicit HTTPS deployment origin', async () => {
  const config = {database:':memory:',listenHost:'0.0.0.0'};
  for (const options of [{}, {publicUrl:'http://staging.example.test'}, {
    publicUrl:'https://staging.example.test',testLoopback:true,
  }]) {
    await assert.rejects(startWorkspace({...config,...options}),/require an explicit HTTPS origin/);
  }
});

test('Workspace validates OIDC, rotates sessions, and rejects invalid provider responses', async t => {
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const idp = await startWorkspaceIdp();
  t.after(() => idp.close());
  const host = await startWorkspace({...idp,database:':memory:',port:0,testLoopback:true,sessionTtlMs:60_000});
  t.after(() => host.close());
  const request = (path, options = {}) => fetch(host.url + path,{...options,redirect:'manual'});
  const post = (path, value, auth) => request(path,{
    method:'POST', headers:{origin:host.url,'content-type':'application/json',...(auth ? {cookie:auth} : {})},
    body:JSON.stringify(value),
  });
  async function login(auth) {
    const begin = await post('/auth/login',{},auth);
    assert.equal(begin.status,303);
    const flow = cookie(begin,'mob-test-login');
    const authorize = await fetch(begin.headers.get('location'),{redirect:'manual'});
    assert.equal(authorize.status,302);
    const callback = new URL(authorize.headers.get('location'));
    return {path:callback.pathname + callback.search,
      headers:{cookie:[flow,auth].filter(Boolean).join('; ')}};
  }
  const first = await login();
  assert.equal((await request(first.path)).status,400);
  const accepted = await request(first.path,{headers:first.headers});
  assert.equal(accepted.status,303,await accepted.text());
  let session = cookie(accepted,'mob-test-session');
  assert.ok(session);
  assert.ok(accepted.headers.getSetCookie().some(item => item.includes('HttpOnly') && item.includes('SameSite=Lax')));
  assert.equal((await request(first.path,{headers:first.headers})).status,400);
  const identity = await (await request('/api/session',{headers:{cookie:session}})).json();
  assert.equal(identity.account.name,'Alex Example');
  assert.equal((await post('/workspaces',{name:'Fixture room'},session)).status,303);
  const status = await (await request('/api/session',{headers:{cookie:session}})).json();
  assert.equal(status.memberships[0].name,'Fixture room');
  assert.equal((await request('/auth/logout',{method:'POST',headers:{cookie:session,origin:'http://other.test'}})).status,403);

  for (const fault of ['issuer','audience','nonce','outage']) {
    const candidate = await login();
    idp.setFault(fault);
    assert.equal((await request(candidate.path,{headers:candidate.headers})).status,400,fault);
    idp.setFault(null);
  }
  const invalidState = await login();
  const bad = new URL(invalidState.path,host.url);
  bad.searchParams.set('state','wrong');
  assert.equal((await request(bad.pathname + bad.search,{headers:invalidState.headers})).status,400);
  assert.equal((await request(invalidState.path,{headers:invalidState.headers})).status,400);
  idp.rotateKey();
  const unrecognized = await login();
  assert.equal((await request(unrecognized.path,{headers:unrecognized.headers})).status,400);
  t.mock.timers.tick(61_000);
  assert.equal((await request('/api/session',{headers:{cookie:session}})).status,401);
  const rotated = await login();
  const resumed = await request(rotated.path,{headers:rotated.headers});
  assert.equal(resumed.status,303,await resumed.text());
  session = cookie(resumed,'mob-test-session');
  const refreshed = await login(session);
  const recent = await request(refreshed.path,{headers:refreshed.headers});
  assert.equal(recent.status,303);
  assert.equal((await request('/api/session',{headers:{cookie:session}})).status,401);
  session = cookie(recent,'mob-test-session');
  assert.equal((await post('/auth/logout',{},session)).status,303);
  assert.equal((await request('/api/session',{headers:{cookie:session}})).status,401);
  const race = await login();
  const paused = idp.pauseTokenExchange();
  const pending = request(race.path,{headers:race.headers});
  try {
    await paused.entered;
    const duplicate = await request(race.path,{headers:race.headers});
    assert.equal(duplicate.status,400);
    assert.equal((await post('/auth/logout',{},race.headers.cookie)).status,303);
  } finally { paused.resume(); }
  const cancelled = await pending;
  assert.equal(cancelled.status,400);
  assert.equal(cookie(cancelled,'mob-test-session'),undefined);
  const another = await login();
  const answer = await request(another.path,{headers:another.headers});
  session = cookie(answer,'mob-test-session');
  host.revoke(identity.account.id);
  assert.equal((await request('/api/session',{headers:{cookie:session}})).status,401);
});
