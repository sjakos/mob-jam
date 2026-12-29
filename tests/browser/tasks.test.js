import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startHost } from '../../src/host.js';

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
});
