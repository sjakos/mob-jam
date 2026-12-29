import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startHost } from '../../src/host.js';

test('room navigation preserves drafts and fits narrow and wide screens', async t => {
  const bundled = (await import('@sparticuz/chromium')).default;
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || await bundled.executablePath(),
    args: [...bundled.args, '--no-sandbox'],
  });
  t.after(() => browser.close());
  const host = await startHost({live:{}});
  t.after(() => host.close());
  const page = await browser.newPage();
  await page.goto(host.url);
  await page.fill('[data-nb-text]', 'Unpublished draft');
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 390, 920, 1440]) {
    await page.setViewportSize({width, height: 820});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    const stage = await page.locator('.stage-screen').boundingBox();
    const notes = await page.locator('#notebook').boundingBox();
    assert.ok(width < 900 ? notes.y >= stage.y + stage.height : notes.x >= stage.x + stage.width);
  }
  await page.click('[data-connect]');
  await page.waitForSelector('nav a[href="#connections"][aria-current]');
  await page.click('.session-title a');
  await page.waitForSelector('nav a[href="#floor"][aria-current]');
  await page.click('nav a[href="#workspace"]');
  await page.waitForSelector('nav a[href="#workspace"][aria-current]');
  await page.evaluate(() => scrollTo(0, 0));
  await page.waitForSelector('nav a[href="#floor"][aria-current]');
  assert.equal(await page.inputValue('[data-nb-text]'), 'Unpublished draft');
});
