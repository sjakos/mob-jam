import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startHost } from '../../src/host.js';
import * as Y from 'yjs';
import { createWork } from '../../src/work.js';

test('two peers share task state and keep drafts during inspection', {timeout:60000}, async t => {
  const host = await startHost({live:{}});
  t.after(() => host.close());
  const browser = await chromium.launch({
    executablePath: await (await import('@sparticuz/chromium')).default.executablePath(),
    args:['--no-sandbox','--disable-features=WebRtcHideLocalIpsWithMdns'],
  });
  t.after(() => browser.close());
  const [a,b] = await Promise.all([browser.newPage(),browser.newPage()]);
  for (const [page,name] of [[a,'Alex'],[b,'Sam']]) {
    await page.goto(host.url);
    await page.fill('[data-nb-author]',name);
  }
  for (const [from,to,button] of [[a,b,'#offer'],[b,a,'#answer']]) {
    await from.click(button);
    await from.waitForFunction(() => !!document.querySelector('#outgoing').value);
    await to.fill('#incoming',await from.inputValue('#outgoing'));
  }
  await a.click('#accept');
  await a.waitForSelector('.people-chip:has-text("Sam")');
  await b.waitForSelector('.people-chip:has-text("Alex")');
  await a.selectOption('[data-nb-label]','Action');
  await a.fill('[data-nb-text]','Review invitations');
  await a.click('.nb-compose [type=submit]');
  for (const page of [a,b]) {
    await page.click('#tasks > summary');
    await page.click('[data-task-list] summary');
    assert.equal(await page.locator('[data-task-list] details').count(),1);
  }
  await b.click('#tasks button:text-is("Accept")');
  await a.waitForSelector('#tasks small:text-is("accepted · Sam")');
  assert.equal(await a.locator('#tasks button:text-is("Start or resume")').count(),0);
  await b.click('#tasks button:text-is("Start or resume")');
  await b.click('#tasks button:text-is("Ready for review")');
  await a.waitForSelector('#tasks small:text-is("review · Sam")');
  await a.fill('[data-nb-text]','Draft for later');
  await a.click('#tasks button:text-is("Inspect source and agent runs")');
  await a.waitForSelector('#inspector h3:text-is("Review invitations")');
  assert.equal(await a.inputValue('[data-nb-text]'),'Draft for later');
  await a.click('#inspector [data-back]');
  await a.click('#tasks button:text-is("Resolve")');
  await b.selectOption('[data-task-filter]','all');
  await b.waitForSelector('#tasks small:text-is("resolved · Sam")');
  assert.equal(await a.inputValue('[data-nb-text]'),'Draft for later');
  assert.equal(await a.getByRole('button',{name:'Promote to Beads'}).count(),0);
  assert.equal(await b.locator('.nb-note:has-text("Draft for later")').count(),0);
});

test('three seats retain identity through concurrent edits and a fresh join', () => {
  const docs = Array.from({length:3}, () => new Y.Doc());
  const works = docs.map(createWork);
  const sync = () => {
    const updates = docs.map(doc => Y.encodeStateAsUpdate(doc));
    for (const doc of docs) for (const update of updates) Y.applyUpdate(doc, update);
  };
  const notes = docs[0].getMap('notebookNotes');
  for (const id of ['request','follow-up']) notes.set(id,{id,label:'Action',text:id,createdAt:1});
  let task = works[0].start('request','seat-a');
  let follow = works[0].start('follow-up','seat-c');
  const change = (seat, item, patch) => works[seat].update(item.id,item.revision,patch);
  task = change(0,task,{ownerId:'seat-b',ownerLabel:'Alex'});
  follow = change(0,follow,{dependsOn:[task.id]});
  sync();
  // Two people with the same display label make independent offline changes.
  const observed = works[1].list().find(w => w.id === task.id);
  change(1,observed,{status:'accepted',ownerId:'seat-b',approverId:'seat-b'});
  change(2,observed,{status:'proposed',ownerId:'seat-c',ownerLabel:'Alex'});
  sync();
  const conflict = works[0].list().find(w => w.id === task.id);
  assert.deepEqual(conflict.conflicts,['Concurrent changes']);
  for (const work of works) assert.deepEqual(work.list().find(w => w.id === task.id),conflict);
  assert.throws(() => change(0,conflict,{status:'active'}),/Resolve conflicts/);
  task = works[0].resolve(task.id,conflict.revision,{status:'proposed',ownerId:'seat-d',ownerLabel:'Alex'});
  assert.equal(task.approverId,undefined);
  task = change(0,task,{status:'accepted',approverId:'seat-d'});
  task = change(0,task,{status:'active'});
  follow = works[0].list().find(w => w.id === follow.id);
  follow = change(0,follow,{status:'accepted',ownerId:'seat-c',approverId:'seat-c'});
  assert.throws(() => change(0,follow,{status:'active'}),/Unresolved dependency/);
  task = change(0,task,{status:'review'});
  task = change(0,task,{status:'resolved',approverId:'seat-a'});
  change(0,follow,{status:'active'});
  sync();
  for (const work of works) assert.deepEqual(work.list(),works[0].list());
  for (const doc of docs) doc.destroy();
});
