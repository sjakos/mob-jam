import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startHost } from '../../src/host.js';

test('one browser origin keeps direct and different group notebooks separate', {timeout:40000}, async t => {
  const browser = await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH || await (await import('@sparticuz/chromium')).default.executablePath(),
    args:['--no-sandbox'],
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  let host, port = 0;
  t.after(async () => host?.close());
  async function open(group) {
    if (host) await host.close();
    host = await startHost({port,live:{},group});
    port = Number(new URL(host.url).port);
    await page.goto(host.url);
    await page.waitForSelector('[data-nb-text]');
    assert.equal(await page.locator('#offer').count(),group ? 0 : 1);
    assert.equal(await page.locator('#group-panel').count(),group ? 1 : 0);
    assert.equal(await page.evaluate(() => performance.getEntriesByType('resource')
      .some(e => e.name.includes('/group-peer-'))),false);
  }
  async function write(text) {
    await page.fill('[data-nb-text]',text);
    await page.click('.nb-compose [type=submit]');
    await page.waitForSelector('#local-status:text-is("Saved locally")');
  }
  const group = {url:'wss://video.example.org',room:'review',identity:'alex'};
  await open(null);
  await write('Direct only');
  await open(group);
  assert.equal(await page.locator('.nb-note').count(),0);
  assert.equal(await page.inputValue('[data-nb-author]'),'alex');
  await write('Review only');
  for (const change of [{room:'elsewhere'},{identity:'sam'},{url:'wss://other.example.org'}]) {
    await open({...group,...change});
    assert.equal(await page.locator('.nb-note').count(),0);
  }
  await open(group);
  assert.deepEqual(await page.locator('.nb-text').allTextContents(),['Review only']);
  await open(null);
  assert.deepEqual(await page.locator('.nb-text').allTextContents(),['Direct only']);
});
