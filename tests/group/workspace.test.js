import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { startWorkspace } from '../../src/workspace-host.js';
import { startWorkspaceIdp } from '../fixtures/workspace-idp.js';
import { launchServer, url, apiSecret } from './server.js';

test('Workspace issues scoped LiveKit grants and evicts a revoked guest', {timeout:90000}, async t => {
  await launchServer(t);
  const idp = await startWorkspaceIdp();
  t.after(() => idp.close());
  const host = await startWorkspace({...idp,database:':memory:',port:0,testLoopback:true,
    livekit:{url,apiKey:'rehearsal',apiSecret}});
  t.after(() => host.close());
  const browser = await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH || await (await import('@sparticuz/chromium')).default.executablePath(),
    args:['--no-sandbox','--disable-features=WebRtcHideLocalIpsWithMdns',
      '--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream'],
  });
  t.after(() => browser.close());
  const owner = await browser.newPage();
  const guest = await browser.newPage();
  const post = (page, path, data) => page.request.post(host.url + path,{data,headers:{origin:host.url}});
  const json = async (page,path,data) => {
    const reply = await post(page,path,data);
    assert.equal(reply.status(),200,await reply.text());
    return reply.json();
  };
  await owner.goto(host.url);
  await owner.getByRole('button',{name:'Sign in with your identity provider'}).click();
  await owner.getByText('Alex Example',{exact:true}).waitFor();
  const {id} = await json(owner,'/api/workspaces',{name:'Design'});
  const base = '/api/workspaces/' + id;
  await json(owner,base+'/sso/stage',{issuer:idp.issuer,tenant:'tenant-a',allowGuests:true});
  await json(owner,base+'/sso/enforce',{});
  const room = await json(owner,base+'/rooms',{name:'Media',transport:'livekit'});
  const endpoint = base+'/rooms/'+room.id;
  const invite = await json(owner,base+'/guests/invite',{roomId:room.id,alias:'Visitor'});
  const grant = await json(guest,'/api/guests/redeem',{token:invite.token});
  assert.equal(grant.proof,undefined);
  assert.equal((await guest.request.get(host.url+'/api/session')).status(),401);
  const admitted = await json(guest,endpoint+'/join',{});
  const ownerLease = await json(owner,endpoint+'/join',{});
  const document = await json(owner,endpoint+'/document/apply',{leaseId:ownerLease.leaseId,
    operation:{id:randomUUID(),revision:0,type:'note.create',text:'Scoped room note'}});
  assert.equal(document.notes.length,1);
  const guestDocument = await json(guest,endpoint+'/document/read',{leaseId:admitted.leaseId});
  assert.equal(guestDocument.notes[0].text,'Scoped room note');
  assert.equal(guestDocument.canWrite,false);
  assert.equal((await post(guest,endpoint+'/document/apply',{leaseId:admitted.leaseId,
    operation:{id:randomUUID(),revision:1,type:'note.create',text:'Read-only guest write'}})).status(),400);
  const refreshed = await json(guest,endpoint+'/refresh',{leaseId:admitted.leaseId});
  await owner.goto(host.url+'/media');
  await owner.waitForFunction(() => !!globalThis.LivekitClient);
  await owner.evaluate(async ({token,livekitUrl}) => {
    const connection = new LivekitClient.Room();
    window.managedFixtureSubscribed = false;
    connection.on(LivekitClient.RoomEvent.TrackSubscribed, track => {
      if (track.kind === 'audio') window.managedFixtureSubscribed = true;
    });
    await connection.connect(livekitUrl,token);
  },{token:ownerLease.livekitToken,livekitUrl:ownerLease.livekitUrl});
  await guest.goto(host.url+'/media');
  await guest.waitForFunction(() => !!globalThis.LivekitClient);
  await guest.evaluate(async ({token,livekitUrl}) => {
    const connection = new LivekitClient.Room();
    window.managedFixtureDisconnected = false;
    connection.on(LivekitClient.RoomEvent.Disconnected,() => { window.managedFixtureDisconnected = true; });
    await connection.connect(livekitUrl,token);
    await connection.localParticipant.setMicrophoneEnabled(true);
  },{token:refreshed.livekitToken,livekitUrl:refreshed.livekitUrl});
  await owner.waitForFunction(() => window.managedFixtureSubscribed);
  await json(owner,base+'/guests/revoke',{sessionId:grant.sessionId});
  await guest.waitForFunction(() => window.managedFixtureDisconnected);
  assert.equal((await post(guest,endpoint+'/heartbeat',{leaseId:admitted.leaseId})).status(),400);
  assert.equal((await post(guest,endpoint+'/refresh',{leaseId:admitted.leaseId})).status(),400);
  assert.equal((await post(guest,endpoint+'/join',{})).status(),400);
  assert.equal((await post(guest,endpoint+'/document/read',{leaseId:admitted.leaseId})).status(),403);
});
