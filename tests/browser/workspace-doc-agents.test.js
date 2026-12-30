import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { startHost } from '../../src/host.js';
import { startWorkspace } from '../../src/workspace-host.js';
import { startWorkspaceIdp } from '../fixtures/workspace-idp.js';

test('protected Workspace documents and participant-owned approvals stay bound to the live room', {timeout:90000}, async t => {
  const idp = await startWorkspaceIdp();
  t.after(() => idp.close());
  const workspace = await startWorkspace({...idp,database:':memory:',port:0,testLoopback:true});
  t.after(() => workspace.close());
  const browser = await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH || await (await import('@sparticuz/chromium')).default.executablePath(),
    args:['--no-sandbox','--disable-features=WebRtcHideLocalIpsWithMdns'],
  });
  t.after(() => browser.close());
  const owner = await browser.newPage(), guest = await browser.newPage();
  for (const page of [owner,guest]) page.setDefaultTimeout(8000);
  const post = (page,path,data) => page.request.post(workspace.url + path,{
    data, headers:{origin:workspace.url}, maxRedirects:0,
  });
  const json = async (page,path,data) => {
    const reply = await post(page,path,data);
    assert.equal(reply.status(),200,await reply.text());
    return reply.json();
  };
  await owner.goto(workspace.url);
  await owner.getByRole('button',{name:'Sign in with your identity provider'}).click();
  await owner.getByText('Alex Example',{exact:true}).waitFor();
  const {id} = await json(owner,'/api/workspaces',{name:'Design'});
  const base = '/api/workspaces/' + id;
  await json(owner,base+'/sso/stage',{issuer:idp.issuer,tenant:'tenant-a',allowGuests:true});
  await json(owner,base+'/sso/enforce',{});
  const room = await json(owner,base+'/rooms',{name:'Design review',transport:'direct'});
  const other = await json(owner,base+'/rooms',{name:'Other room',transport:'direct'});
  const endpoint = base+'/rooms/'+room.id;
  const invite = await json(owner,base+'/guests/invite',{roomId:room.id,alias:'Guest',permissions:['participate','edit']});

  async function join(page, token) {
    await page.goto(workspace.url+'/media');
    await page.locator('[name=workspaceId]').fill(id);
    await page.locator('[name=roomId]').fill(room.id);
    if (token) await page.locator('[name=invitation]').fill(token);
    const response = page.waitForResponse(r => r.url() === workspace.url+endpoint+'/join');
    await page.getByRole('button',{name:'Join room'}).click();
    const {leaseId} = await (await response).json();
    await page.getByRole('heading',{name:'Shared notes and tasks'}).waitFor();
    return leaseId;
  }
  let ownerLease = await join(owner);
  await owner.getByText('Shared documents connected.',{exact:true}).waitFor();
  await owner.getByRole('textbox',{name:'Note',exact:true}).fill('Private draft during the outage');
  const heartbeat = workspace.url + endpoint + '/heartbeat';
  await owner.route(heartbeat,route => route.abort());
  await owner.getByText('Connection ended. Join again to continue.',{exact:true}).waitFor();
  await owner.unroute(heartbeat);
  const rejoined = owner.waitForResponse(r => r.url() === workspace.url+endpoint+'/join');
  await owner.getByRole('button',{name:'Join room'}).click();
  ownerLease = (await (await rejoined).json()).leaseId;
  await owner.getByText('Draft restored. Review the latest room before saving.',{exact:true}).waitFor();
  assert.equal(await owner.getByRole('textbox',{name:'Note',exact:true}).inputValue(),'Private draft during the outage');
  const guestLease = await join(guest,invite.token);
  const read = (page,leaseId) => json(page,endpoint+'/document/read',{leaseId});
  const apply = (page,leaseId,operation) => post(page,endpoint+'/document/apply',{leaseId,operation});
  const readResult = await read(guest,guestLease);
  assert.equal(readResult.notes.length,0);
  const ownerActor = (await read(owner,ownerLease)).actor;
  const guestActor = readResult.actor;
  assert.equal(guestActor.kind,'guest');
  assert.equal((await guest.request.get(workspace.url+'/api/session')).status(),401);
  const wrong = await post(guest,base+'/rooms/'+other.id+'/document/read',{leaseId:guestLease});
  assert.equal(wrong.status(),403);
  const mixed = await post(guest,endpoint+'/document/read',{leaseId:ownerLease});
  assert.equal(mixed.status(),403);

  async function mutate(page,leaseId,type,fields) {
    const {revision} = await read(page,leaseId);
    const reply = await apply(page,leaseId,{id:randomUUID(),revision,type,...fields});
    assert.equal(reply.status(),200,await reply.text());
    return reply.json();
  }
  await owner.getByRole('textbox',{name:'Note',exact:true}).fill('Keep this source within the authorized room.');
  await owner.getByRole('button',{name:'Create note'}).click();
  await owner.locator('[data-notes] li').filter({hasText:'Keep this source within'}).waitFor();
  const document = await read(guest,guestLease);
  assert.equal(document.notes[0].author.subject,ownerActor.subject);
  const stale = await apply(guest,guestLease,{id:randomUUID(),revision:0,type:'note.create',text:'Old draft'});
  assert.equal(stale.status(),409);
  assert.equal((await apply(guest,guestLease,{id:randomUUID(),revision:document.revision,
    type:'note.create',text:'Forged author',author:ownerActor})).status(),400);
  assert.equal((await apply(guest,guestLease,{id:randomUUID(),revision:document.revision,
    type:'yjs.update',bytes:'AQID'})).status(),400);
  const updated = await mutate(guest,guestLease,'note.create',{text:'Reconciled guest draft'});
  assert.equal(updated.notes.at(-1).author.subject,guestActor.subject);

  async function prepare(title, participant, actor, lease) {
    const created = await mutate(owner,ownerLease,'task.create',{title,noteId:document.notes[0].id});
    const taskId = created.tasks.at(-1).id;
    await mutate(owner,ownerLease,'task.assign',{taskId,assignee:actor});
    const otherPage = participant === guest ? owner : guest;
    const otherLease = participant === guest ? ownerLease : guestLease;
    const before = await read(otherPage,otherLease);
    assert.equal((await apply(otherPage,otherLease,{id:randomUUID(),revision:before.revision,type:'task.accept',taskId})).status(),400);
    const {revision} = await mutate(participant,lease,'task.accept',{taskId});
    assert.equal((await post(otherPage,endpoint+'/document/proposal',{leaseId:otherLease,revision,taskId})).status(),400);
    return json(participant,endpoint+'/document/proposal',{leaseId:lease,revision,taskId});
  }
  const guestProposal = await prepare('Guest review',guest,guestActor,guestLease);
  const ownerProposal = await prepare('Owner review',owner,ownerActor,ownerLease);
  const started = Promise.withResolvers(), aborted = Promise.withResolvers();
  const runs = [];
  const locals = await Promise.all(['guest','owner'].map(name => startHost({
    workspaceUrl:workspace.url,enableWorkspaceAgent:true,workspaceTestLoopback:true,
    live:{execute:async (host,agents,signal) => {
      runs.push([name,agents]);
      const task = host.room.listAssignments(agents[0])[0];
      assert.match(host.room.agentContext(agents[0]).objects[0].description,/Keep this source within/);
      if (name === 'owner') {
        started.resolve();
        await new Promise(resolve => {
          if (signal.aborted) resolve();
          else signal.addEventListener('abort',resolve,{once:true});
        });
        aborted.resolve();
        return;
      }
      host.room.report(agents[0],{invocationId:task.id,status:'completed',artifact:{kind:'review',summary:'Private fixture result'}});
    }},
  })));
  t.after(() => Promise.all(locals.map(host => host.close())));
  const panels = [];
  for (let index = 0; index < locals.length; index++) {
    const local = locals[index];
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(local.url.replace('127.0.0.1','localhost'));
    const denied = await page.request.post(new URL('/api/workspace-agent/claim',page.url()).href,{data:{}});
    assert.equal(denied.status(),401);
    await page.fill('#bridge-token',local.bridgeToken);
    await page.click('#bridge-connect');
    await page.waitForSelector('#bridge-status:text-is("Bridge connected")');
    await page.locator('[data-claim] input').fill([guestProposal,ownerProposal][index].code);
    await page.getByRole('button',{name:'Review action'}).click();
    await page.getByText('Select a local worker to approve this action.',{exact:true}).waitFor();
    await page.locator('[data-worker]').selectOption('hermes');
    panels.push(page);
  }
  assert.deepEqual(runs,[]);
  await panels[0].getByRole('button',{name:'Approve and run'}).click();
  await panels[0].getByText(/Private fixture result/).waitFor();
  await panels[1].getByRole('button',{name:'Approve and run'}).click();
  const deadline = AbortSignal.timeout(8000);
  await Promise.race([started.promise,new Promise((_,reject) => deadline.addEventListener('abort',() => reject(new Error('Owner fixture did not start')), {once:true}))]);
  const signout = await post(owner,'/auth/logout',{});
  assert.equal(signout.status(),303);
  await aborted.promise;
  await panels[1].getByText('Run stopped or approval unavailable.').waitFor();
  assert.deepEqual(runs,[['guest',['agent-alpha']],['owner',['agent-alpha']]]);
  for (const local of locals) {
    assert.equal(local.room.snapshot().invocations.length,0);
    assert.equal(local.room.doc.getMap('notebookNotes').size,0);
  }
  assert.equal((await post(owner,endpoint+'/document/read',{leaseId:ownerLease})).status(),403);
  await owner.getByRole('heading',{name:'Shared notes and tasks'}).waitFor({state:'hidden'});
});
