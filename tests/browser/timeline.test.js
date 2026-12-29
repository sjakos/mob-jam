import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startHost } from '../../src/host.js';

test('Catch-up timeline filters shared notes and stores a local marker', { timeout: 120000 }, async () => {
  const bundled = (await import('@sparticuz/chromium')).default;
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || await bundled.executablePath(),
    args: [...bundled.args, '--no-sandbox'],
  });
  let host;
  try {
    host = await startHost({ live: {} });
    const page = await browser.newPage();
    await page.goto(host.url);
    await page.fill('[data-nb-text]', 'Overview thought');
    await page.click('.nb-compose [type=submit]');
    await page.selectOption('[data-nb-topic]', 'questions');
    await page.fill('[data-nb-text]', 'Question for the room');
    await page.click('.nb-compose [type=submit]');
    await page.click('[data-nb-catchup]');
    await page.selectOption('[data-nb-range]', 'all');
    assert.equal(await page.locator('.nb-timeline-event').count(), 2);
    await page.click('[data-nb-caught-up]');
    assert.equal(await page.locator('.nb-timeline-event').count(), 0);
    await page.selectOption('[data-nb-range]', 'day');
    assert.equal(await page.locator('.nb-timeline-event').count(), 2);
    await page.locator('.nb-timeline-event').filter({ hasText: 'Overview thought' }).locator('[data-nb-jump]').click();
    assert.equal(await page.inputValue('[data-nb-topic]'), 'overview');
    await page.waitForSelector('.nb-note.nb-selected');
    await page.waitForSelector('#local-status:text-is("Saved locally")');
    await page.reload();
    await page.click('[data-nb-catchup]');
    assert.equal(await page.locator('.nb-timeline-event').count(), 0);
    assert.match(await page.locator('.nb-timeline-status').textContent(), /Last marked caught up/);
    await page.selectOption('[data-nb-range]', 'week');
    assert.equal(await page.locator('.nb-timeline-event').count(), 2);
    await page.close();
  } finally {
    if (host) await host.close();
    await browser.close();
  }
});

test('Branches preserve drafts and merge selected findings as linked decisions', { timeout: 120000 }, async () => {
  const bundled = (await import('@sparticuz/chromium')).default;
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || await bundled.executablePath(),
    args: [...bundled.args, '--no-sandbox'],
  });
  let host;
  try {
    host = await startHost({ live: {} });
    const page = await browser.newPage();
    await page.goto(host.url);
    await page.fill('[data-nb-author]', 'Taylor');
    await page.fill('[data-nb-text]', 'Original proposal');
    await page.click('.nb-compose [type=submit]');
    const source = page.locator('.nb-note').filter({ hasText: 'Original proposal' });
    await page.fill('[data-nb-text]', 'Unfinished overview draft');
    await source.locator('[data-nb-branch]').click();
    await page.fill('[data-nb-branch-title]', 'Alternative A');
    await page.click('.nb-branch-dialog [type=submit]');
    const branchA = await page.inputValue('[data-nb-topic]');
    assert.equal(await page.inputValue('[data-nb-text]'), '');
    await page.fill('[data-nb-text]', 'Finding A');
    await page.click('.nb-compose [type=submit]');
    await page.fill('[data-nb-text]', 'Unfinished A draft');
    await page.selectOption('[data-nb-topic]', 'overview');
    assert.equal(await page.inputValue('[data-nb-text]'), 'Unfinished overview draft');
    await source.locator('[data-nb-branch]').click();
    await page.fill('[data-nb-branch-title]', 'Alternative B');
    await page.click('.nb-branch-dialog [type=submit]');
    const branchB = await page.inputValue('[data-nb-topic]');
    assert.notEqual(branchA, branchB);
    await page.fill('[data-nb-text]', 'Finding B');
    await page.click('.nb-compose [type=submit]');
    await page.selectOption('[data-nb-topic]', branchA);
    assert.equal(await page.inputValue('[data-nb-text]'), 'Unfinished A draft');
    assert.equal(await page.inputValue('[data-nb-author]'), 'Taylor');
    await page.locator('.nb-note').filter({ hasText: 'Finding A' }).locator('[data-nb-finding]').check();
    await page.click('[data-nb-merge]');
    await page.selectOption('[data-nb-topic]', branchB);
    await page.locator('.nb-note').filter({ hasText: 'Finding B' }).locator('[data-nb-finding]').check();
    await page.click('[data-nb-merge]');
    await page.selectOption('[data-nb-topic]', 'overview');
    assert.equal(await page.locator('.nb-note').count(), 3);
    assert.equal(await page.locator('.nb-note').filter({ hasText: 'Finding A' }).count(), 1);
    assert.equal(await page.locator('.nb-note').filter({ hasText: 'Finding B' }).count(), 1);
    await page.locator('.nb-note').filter({ hasText: 'Finding A' }).locator('[data-nb-open]').last().click();
    assert.equal(await page.inputValue('[data-nb-topic]'), branchA);
    await page.waitForSelector('#local-status:text-is("Saved locally")');
    await page.reload();
    await page.selectOption('[data-nb-topic]', 'overview');
    assert.equal(await page.locator('.nb-note').count(), 3);
    await page.close();
  } finally {
    if (host) await host.close();
    await browser.close();
  }
});
