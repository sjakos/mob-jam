import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startHost } from '../../src/host.js';
import { runWorkers } from '../../scripts/facilitator-workers.js';
import { researchPublic } from '../../scripts/public-research.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const real = process.env.TEST_MOB_WORKERS === '1';
const question = 'What is the minimum target size under WCAG 2.2 AA? Cite W3C.';
test('Participants independently dispatch selected notes and recover work after changing focus', { timeout: 190000 }, async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || await (await import('@sparticuz/chromium')).default.executablePath(),
    args: ['--no-sandbox', '--disable-features=WebRtcHideLocalIpsWithMdns'],
  });
  const hosts = [], pages = [], contexts = [], results = [];
  const release = Promise.withResolvers();
  const workersDone = Promise.withResolvers();
  let searched;
  try {
    for (const agent of ['agent-alpha','agent-beta']) {
      const host = await startHost({ live: {
        async execute(worker, agents, signal) {
          const client = new Client({ name: 'stage-check', version: '1' });
          try {
            await client.connect(new StreamableHTTPClientTransport(new URL(worker.mcpUrl),
              {requestInit:{headers:{authorization:'Bearer ' + worker.tokens[agent]}}}));
            const { content } = await client.callTool({name:'agent_context',arguments:{}});
            const context = JSON.parse(content[0].text);
            contexts.push({agent, agents, context, image: content[1]});
            await release.promise;
            if (real) {
              results.push(...await runWorkers(worker, agents, signal));
              if (results.length === 2) workersDone.resolve();
            }
            else {
              const invocationId = context.invocations[0].id;
              await client.callTool({name:'report_assignment',arguments:{invocationId,status:'completed',
                artifact:{kind:'review',summary:'Synthetic findings for ' + agent}}});
            }
          } finally { await client.close(); }
        },
        async research(query, signal) {
          searched = query;
          return real ? researchPublic(query, signal) : {summary:'Synthetic check',sources:['https://www.w3.org/']};
        },
      }});
      hosts.push(host);
      const page = await browser.newPage();
      pages.push(page);
      await page.goto(host.url);
      await page.fill('#bridge-token', host.bridgeToken);
      await page.click('#bridge-connect');
      await page.waitForSelector('#bridge-status:text-is("Bridge connected")');
    }
    const [a,b] = pages;
    for (const [from,to,button] of [[a,b,'#offer'],[b,a,'#answer']]) {
      await from.click(button);
      await from.waitForFunction(() => document.querySelector('#outgoing').value);
      await to.fill('#incoming', await from.inputValue('#outgoing'));
    }
    await a.click('#accept');
    await b.waitForSelector('#peer-status:text-is("Connected")');
    await a.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 800; canvas.height = 450;
      const ctx = canvas.getContext('2d');
      setInterval(() => {
        ctx.fillStyle = '#eef'; ctx.fillRect(0,0,800,450);
        ctx.fillStyle = '#242'; ctx.font = '36px sans-serif'; ctx.fillText('Invite teammate',260,225);
      },80);
      navigator.mediaDevices.getDisplayMedia = async () => canvas.captureStream(10);
    });
    await a.click('[data-share]');
    await b.waitForFunction(() => document.querySelector('[data-video]').videoWidth);
    await b.click('[data-pin]');
    await b.click('[data-screen]');
    await b.fill('[data-text]', 'Compare options for this invite control');
    await b.click('[data-compose] [type=submit]');
    await a.getByText('Preview frame',{exact:true}).click();
    await a.getByText('Approve attachment',{exact:true}).click();
    await b.waitForSelector('[data-nb-evidence]');
    await a.fill('[data-nb-text]', 'One invitation per email address');
    await a.click('.nb-compose [type=submit]');
    await b.waitForSelector('.nb-note:nth-child(2)');
    // Wait for both private host replicas to have the complete selection.
    await Promise.all(hosts.map(host => new Promise(resolve => {
      const ready = () => host.room.doc.getMap('notebookNotes').size === 2 &&
        [...host.room.doc.getMap('notebookNotes').values()].some(n => n.image);
      if (ready()) return resolve();
      const off = host.room.subscribe(() => { if (ready()) { off(); resolve(); } });
    })));
    for (const [page,agent,mode] of [[a,'agent-alpha','document'],[b,'agent-beta','options']]) {
      const row = page.locator('.nb-note').filter({hasText:page===a ? 'One invitation' : 'Compare options'});
      await row.locator('[data-nb-ask]').click();
      await page.selectOption('#ask-note [name=mode]', mode);
      await page.check('#ask-note [value=' + agent + ']');
      if (page === b) await page.check('#ask-note [name=frame]');
      await page.click('#ask-note [type=submit]');
      await page.waitForSelector('#ask-note', {state:'detached'});
    }
    await a.selectOption('[data-nb-topic]', 'decisions');
    await a.fill('[data-nb-text]', 'Keep the guest path separate');
    await a.click('.nb-compose [type=submit]');
    assert.equal(await b.inputValue('[data-nb-topic]'), 'overview');
    await b.locator('.nb-note').first().locator('[data-nb-ask]').click();
    await b.selectOption('#ask-note [name=mode]', 'research');
    await b.fill('#ask-note [name=query]', question);
    await b.click('#ask-note [type=submit]');
    await b.waitForSelector('#ask-note', {state:'detached'});
    release.resolve();
    await b.waitForFunction(() => document.querySelectorAll('.nb-result').length === 3 &&
      [...document.querySelectorAll('.nb-result span')].every(s => ['completed','failed'].includes(s.textContent)),
      undefined, {timeout:140000});
    assert.equal(searched, question);
    assert.equal(contexts.length, 2);
    for (const {agent,agents,context,image} of contexts) {
      assert.deepEqual(agents,[agent]);
      assert.equal(context.invocations.length,1);
      assert.equal(context.objects.length,1);
      assert.equal(context.objects[0].type,agent === 'agent-alpha' ? 'document' : 'options');
      assert.ok(!JSON.stringify(context).includes('guest path'));
      if (agent === 'agent-beta') assert.equal(image.mimeType,'image/jpeg');
      else assert.equal(image,undefined);
    }
    assert.deepEqual(await b.locator('.nb-result span').allTextContents(),Array(3).fill('completed'));
    if (real) {
      await workersDone.promise;
      assert.ok(results.every(result => result.ok));
    }
    await a.click('#agent-activity [data-inspect-id^="run:"]');
    await a.waitForSelector('#inspector:not([hidden])');
    assert.equal(await a.inputValue('[data-nb-topic]'), 'decisions');
    await a.click('#inspector [data-back]');
    await a.selectOption('[data-nb-topic]', 'overview');
    await a.waitForFunction(() => document.querySelectorAll('.nb-result').length === 3);
    await a.close();
    await b.click('#bridge-stop');
    await b.waitForSelector('#local-status:text-is("Saved locally")');
    await b.reload();
    await b.waitForSelector('.nb-result a');
    assert.equal(await b.locator('.nb-result').count(),3);
    await b.click('[data-nb-evidence]');
    assert.ok(await b.locator('.nb-dialog img').isVisible());
  } finally {
    release.resolve();
    await browser.close();
    await Promise.all(hosts.map(host => host.close()));
  }
});
