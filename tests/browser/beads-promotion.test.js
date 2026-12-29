import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { startHost } from '../../src/host.js';

const run = promisify(execFile);
test('reviewed promotion writes only approved fields to an isolated Beads project', {
  skip: process.env.TEST_BEADS !== '1', timeout:120000,
}, async t => {
  const root = await mkdtemp(join(tmpdir(),'mob-beads-browser-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const env = {PATH:process.env.PATH, HOME:root, GIT_CONFIG_NOSYSTEM:'1',
    GIT_CONFIG_GLOBAL:'/dev/null', GIT_DEFAULT_HASH:'sha256'};
  const bd = async (...args) => (await run('bd', ['--sandbox', ...args], {cwd:root, env})).stdout;
  await bd('init','--prefix','demo','--skip-hooks','--skip-agents','--quiet');
  const host = await startHost({beadsProject:{root,prefix:'demo',name:'Demo',visibility:'private'}});
  t.after(() => host.close());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || await (await import('@sparticuz/chromium')).default.executablePath(),
    args:['--no-sandbox'],
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(host.url);
  const unauthorized = await page.evaluate(() => fetch('/beads/promote',{
    method:'POST', body:'{}',
  }).then(response => response.status));
  assert.equal(unauthorized,401);
  await page.fill('#bridge-token',host.bridgeToken);
  await page.click('#bridge-connect');
  await page.waitForSelector('#bridge-status:text-is("Bridge connected")');
  await page.selectOption('[data-nb-label]','Action');
  await page.fill('[data-nb-text]','Internal-only draft context');
  await page.click('.nb-compose [type=submit]');
  if (!host.room.work.list().length) await new Promise(resolve => {
    const stop = host.room.subscribe(() => {
      if (host.room.work.list().length) { stop(); resolve(); }
    });
  });
  await page.click('#tasks > summary');
  await page.click('[data-task-list] summary');
  async function preview() {
    await page.getByRole('button',{name:'Promote to Beads'}).click();
    assert.equal(await page.inputValue('.beads-promotion [name=title]'),'');
    await page.fill('.beads-promotion [name=title]','Review invitations');
    await page.fill('.beads-promotion [name=description]','Evaluate the flow.');
    await page.fill('.beads-promotion [name=acceptance]','Record feedback.');
    const reply = page.waitForResponse(response => response.url().endsWith('/beads/preview'));
    await page.getByRole('button',{name:'Preview',exact:true}).click();
    const response = await reply;
    assert.equal(response.status(),200, await response.text());
    await page.waitForSelector('.beads-promotion [data-payload]');
    const payload = await page.innerText('.beads-promotion [data-payload]');
    assert.doesNotMatch(payload,/Internal-only/);
    return JSON.parse(payload);
  }
  await preview();
  await page.click('[data-review-cancel]');
  assert.equal(JSON.parse(await bd('list','--json')).length,0);
  const reviewed = await preview();
  await page.click('.beads-promotion [data-create]');
  await page.waitForFunction(() => /demo-/.test(document.querySelector('.beads-promotion [data-message]')?.textContent));
  const items = JSON.parse(await bd('list','--json'));
  assert.equal(items.length,1);
  assert.equal(items[0].id,reviewed.issueId);
  assert.deepEqual(items[0].metadata,reviewed.metadata);
  assert.equal(items[0].title,'Review invitations');
  assert.equal(items[0].description,'Evaluate the flow.');
  assert.equal(items[0].acceptance_criteria,'Record feedback.');
  assert.doesNotMatch(JSON.stringify(items),/Internal-only/);
  await page.getByRole('button',{name:'Done',exact:true}).click();
  const retry = await preview();
  assert.deepEqual(retry,reviewed);
  await page.click('.beads-promotion [data-create]');
  await page.waitForSelector('.beads-promotion [data-message]:has-text("already exists")');
  assert.equal(JSON.parse(await bd('list','--json')).length,1);
});
