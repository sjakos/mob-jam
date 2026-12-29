import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { runWorkers } from '../../scripts/facilitator-workers.js';
import { startHost } from '../../src/host.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

test('ambient review links topics and scopes MCP only after explicit send', {timeout:180000}, async t => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || await (await import('@sparticuz/chromium')).default.executablePath(),
    args: ['--no-sandbox'],
  });
  t.after(() => browser.close());
  const real = process.env.TEST_MOB_WORKERS === '1';
  const calls = [];
  const finished = Promise.withResolvers();
  const host = await startHost({ live: {
    async execute(worker, agents, signal) {
      const client = new Client({ name:'ambient-test', version:'1' });
      try {
        await client.connect(new StreamableHTTPClientTransport(new URL(worker.mcpUrl),
          {requestInit:{headers:{authorization:'Bearer ' + worker.tokens[agents[0]]}}}));
        const result = await client.callTool({name:'agent_context',arguments:{}});
        const context = JSON.parse(result.content[0].text);
        calls.push({agents,context});
        if (real) {
          const results = await runWorkers(worker, agents, signal);
          finished.resolve(results);
          return results;
        }
        if (agents[0] === 'agent-beta' && calls.length === 2) {
          await client.callTool({name:'report_assignment',arguments:{
            invocationId:context.invocations[0].id,status:'failed',
          }});
          return;
        }
        await client.callTool({name:'report_assignment',arguments:{
          invocationId:context.invocations[0].id,status:'completed',artifact:{kind:'review',summary:'Documented retries'},
        }});
      } finally { await client.close(); }
    },
  }});
  t.after(() => host.close());
  const page = await browser.newPage();
  await page.goto(host.url);
  await page.fill('#bridge-token',host.bridgeToken);
  await page.click('#bridge-connect');
  await page.waitForSelector('#bridge-status:text-is("Bridge connected")');
  await page.fill('[data-nb-text]','Internal escalation for invitation retries');
  await page.click('.nb-compose [type=submit]');
  await page.selectOption('[data-nb-topic]', 'questions');
  await page.click('[data-ambient-inbox] summary');
  const manual = async text => {
    await page.fill('[data-ambient-manual] textarea',text);
    await page.click('[data-ambient-detect]');
  };
  await manual('Document the invitation retries for private client X.');
  await page.check('[data-ambient-select]');
  await page.click('[data-ambient-open]');
  assert.equal(await page.inputValue('[data-nb-topic]'),'overview');
  await page.fill('[data-ambient-text]','Describe retry behavior.');
  await page.click('[data-ambient-approve]');
  assert.equal(await page.inputValue('#ask-note [name=mode]'),'document');
  assert.ok(await page.isChecked('#ask-note [value=agent-alpha]'));
  assert.equal(await page.isChecked('#ask-note [value=agent-beta]'),false);
  const notes = host.room.doc.getMap('notebookNotes');
  if (notes.size !== 2) await new Promise(resolve => {
    const ready = () => { if (notes.size === 2) { notes.unobserve(ready); resolve(); } };
    notes.observe(ready);
  });
  const published = [...notes.values()].find(n => n.topic === 'questions');
  assert.equal(published.text,'Describe retry behavior.');
  assert.equal(notes.get(published.parentId).topic,'overview');
  assert.equal(calls.length,0);
  assert.doesNotMatch(JSON.stringify(host.room.snapshot()), /private client|Internal escalation/);
  await page.click('#ask-note [type=submit]');
  await page.selectOption('[data-nb-topic]','questions');
  await page.waitForSelector('.nb-result span:text-is("completed")', { timeout: real ? 125000 : 10000 });
  if (real) assert.ok((await finished.promise)[0].ok);
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].agents,['agent-alpha']);
  assert.doesNotMatch(JSON.stringify(calls),/Internal escalation|private client/);
  await page.click('#tasks > summary');
  const task = page.locator('#tasks details').filter({ hasText: 'Describe retry behavior.' });
  await task.locator('summary').click();
  await task.getByRole('button', { name: 'Inspect source and agent runs' }).click();
  await page.locator('#inspector [data-run-list] button').filter({ hasText: 'Hermes' }).click();
  if (!real) assert.match(await page.innerText('#inspector [data-result]'), /Documented retries/);
  await page.click('#inspector [data-return-action]');
  assert.match(await page.innerText('#inspector h3'), /Describe retry behavior/);
  await page.click('#inspector [data-back]');
  assert.equal(calls.length,1);
  await manual('The invitation retries need a private exception. Let’s park that.');
  assert.match(await page.innerText('[data-ambient-context]'), /private exception/);
  assert.equal(await page.inputValue('[data-ambient-text]'), "Let's park that.");
  assert.ok(await page.locator('[data-ambient-select]').count());
  await page.selectOption('[data-nb-topic]', 'decisions');
  assert.equal(await page.locator('[data-ambient-context]').count(), 0);
  await page.click('[data-ambient-approve]');
  await page.selectOption('[data-nb-topic]', 'questions');
  const history = await page.innerText('.nb-history');
  assert.match(history, /Let's park that/);
  assert.doesNotMatch(history, /private exception/);
  await manual('Research accessible invitations.');
  await page.click('[data-ambient-approve]');
  assert.equal(await page.inputValue('#ask-note [name=mode]'),'research');
  assert.equal(await page.inputValue('#ask-note [name=query]'),'');
  await page.click('#ask-note [data-close]');
  assert.equal(calls.length,1);
  if (!real) {
    await task.getByRole('button', { name:'Inspect source and agent runs' }).click();
    for (const state of ['failed','completed']) {
      await page.click('#inspector [data-ask-source]');
      await page.check('#ask-note [value=agent-beta]');
      await page.click('#ask-note [type=submit]');
      await page.locator('#inspector [data-run-list] button').filter({hasText:'Codex · ' + state}).waitFor();
    }
    assert.equal(await page.locator('#inspector [data-run-list] button').count(),3);
    await page.click('#inspector [data-back]');
    assert.match(await task.innerText(), /proposed/);
    assert.equal(calls.length,3);
  }
});
