// Opt-in two-profile dress rehearsal. Both CLIs use real inference.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startRehearsal } from './rehearse.js';

const sessions = [], pages = [];
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || await (await import('@sparticuz/chromium')).default.executablePath(),
  args: ['--no-sandbox', '--disable-features=WebRtcHideLocalIpsWithMdns'],
});
try {
  for (const role of ['hermes', 'codex']) {
    const session = await startRehearsal(role);
    sessions.push(session);
    const page = await browser.newPage();
    pages.push(page);
    await page.goto(session.url);
    await page.fill('#bridge-token', session.bridgeToken);
    await page.click('#bridge-connect');
  }
  const [a,b] = pages;
  const signal = async (from, to, button) => {
    await from.click(button);
    await from.waitForFunction(() => document.querySelector('#outgoing').value);
    await to.fill('#incoming', await from.inputValue('#outgoing'));
  };
  async function pair() {
    await signal(a,b,'#offer');
    await signal(b,a,'#answer');
    await a.click('#accept');
    for (const page of pages) await page.locator('#peer-status:text-is("Connected")').waitFor();
  }
  await pair();
  async function edit(text) {
    await a.fill('.description', text);
    await a.press('.description','Tab');
  }
  await edit('R1 Queue offline incident notes and send when reconnected.');
  for (const [page, agent, objective] of [[a,'agent-alpha','Design pending and sent feedback and a test.'],[b,'agent-beta','Design safe retries and a test.']]) {
    await page.selectOption('#assign-agent',agent);
    await page.selectOption('#assign-object','object-brief');
    await page.fill('#objective',objective);
    await page.click('#assign');
  }
  for (const page of pages) await page.waitForFunction(() =>
    [...document.querySelectorAll('#runs .pill')].filter(el => el.textContent === 'running').length === 2,
    undefined, {timeout:60000});
  await edit('R2 Queue offline incident notes. If the server saves a note but its acknowledgement is lost, retry without duplicates.');
  assert.deepEqual(await Promise.all(sessions.map(s => s.done)), [true,true]);
  for (const page of pages) {
    await page.waitForFunction(() => document.querySelectorAll('#generated .panel').length === 2 &&
      document.querySelectorAll('.artifact-summary').length === 2);
    await page.click('#bridge-stop');
    await page.click('#disconnect');
  }
  const title = '#generated [data-field="title"]';
  await a.locator(title).first().fill('Offline incident notes · reviewed');
  await a.locator(title).first().press('Tab');
  await b.selectOption('.card select', 'done');
  assert.notEqual(await a.inputValue('.card select'), 'done');
  assert.notEqual(await b.inputValue('.card input'), 'Offline incident notes · reviewed');
  for (const page of pages) {
    await page.getByText('Saved locally', {exact:true}).waitFor();
    await page.reload();
    await page.locator('#generated .panel').nth(1).waitFor();
    assert.equal(await page.locator('.artifact-summary').count(), 2);
  }
  await pair();
  for (const page of pages) {
    await page.waitForFunction(() => document.querySelector('.card input').value === 'Offline incident notes · reviewed'
      && document.querySelector('.card select').value === 'done');
    await page.click('#disconnect');
    await page.getByText('Saved locally', {exact:true}).waitFor();
    await page.reload();
    assert.equal(await page.locator(title).first().inputValue(), 'Offline incident notes · reviewed');
    assert.equal(await page.inputValue('.card select'), 'done');
  }
  console.log('Both profiles retained reviews and usable views. Offline edits converged over WebRTC.');
} finally {
  await browser.close();
  await Promise.all(sessions.map(session => session.close()));
}
