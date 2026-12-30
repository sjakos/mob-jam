import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startHost } from '../../src/host.js';

test('only the intended recipient can send a reviewed proposal to their local gateway', {timeout:60000}, async t => {
  const invoked = [];
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || await (await import('@sparticuz/chromium')).default.executablePath(),
    args:['--no-sandbox','--disable-features=WebRtcHideLocalIpsWithMdns'],
  });
  t.after(() => browser.close());
  const names = ['Alex','Sam'];
  const hosts = await Promise.all(names.map(name => startHost({live:{
    execute:async (worker,agents) => {
      invoked.push([name,agents]);
      const task = worker.room.listAssignments(agents[0])[0];
      worker.room.report(agents[0],{ invocationId:task.id,status:'completed',artifact:{kind:'review',summary:'Fixture result'} });
    },
  }})));
  t.after(() => Promise.all(hosts.map(host => host.close())));
  const [a,b] = await Promise.all(hosts.map(async (host,i) => {
    const page = await browser.newPage();
    await page.goto(host.url);
    await page.fill('[data-nb-author]',names[i]);
    await page.fill('#bridge-token',host.bridgeToken);
    await page.click('#bridge-connect');
    await page.waitForSelector('#bridge-status:text-is("Bridge connected")');
    return page;
  }));
  for (const [from,to,button] of [[a,b,'#offer'],[b,a,'#answer']]) {
    await from.click(button);
    await from.waitForFunction(() => !!document.querySelector('#outgoing').value);
    await to.fill('#incoming',await from.inputValue('#outgoing'));
  }
  await a.click('#accept');
  await a.waitForSelector('.people-chip:has-text("Sam")');
  await b.waitForSelector('.people-chip:has-text("Alex")');
  await a.click('[data-ambient-inbox] summary');
  async function send() {
    await a.fill('[data-ambient-manual] textarea','Sam, please have Codex compare designs.');
    await a.click('[data-ambient-detect]');
    assert.notEqual(await a.inputValue('[data-ambient-recipient]'),'');
    await a.click('[data-ambient-approve]');
    await b.waitForSelector('#handoffs .handoff-card');
    assert.ok(await a.isHidden('#handoffs'));
    assert.equal(hosts[0].room.work.list().length,0);
    assert.deepEqual(invoked,[]);
  }
  await send();
  await b.click('#handoffs [data-decline]');
  await send();
  await b.fill('#handoffs textarea','Compare the two approved design options.');
  await b.click('#handoffs [type=submit]');
  assert.equal(await b.locator('#ask-note [name=agents]:checked').count(),0);
  assert.deepEqual(invoked,[]);
  await b.check('#ask-note [value=agent-beta]');
  await b.click('#ask-note [type=submit]');
  await b.waitForSelector('#ask-note',{state:'detached'});
  await a.waitForSelector('.nb-result span:text-is("completed")');
  assert.deepEqual(invoked,[['Sam',['agent-beta']]]);
  assert.equal(hosts[1].room.work.list().length,1);
});
