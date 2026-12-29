import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startHost } from '../../src/host.js';
import { runWorkers } from '../../scripts/facilitator-workers.js';

test('Private turns stay isolated and only the edited excerpt becomes a versioned preview', {timeout:180000}, async () => {
  const real = process.env.TEST_MOB_WORKERS === '1';
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || await (await import('@sparticuz/chromium')).default.executablePath(),
    args: ['--no-sandbox'],
  });
  const previewDone = Promise.withResolvers();
  const host = await startHost({live:{async execute(worker, agents, signal) {
    if (real) {
      const results = await runWorkers(worker, agents, signal);
      if (worker.room.snapshot().invocations[0].noteId) previewDone.resolve(results);
      return results;
    }
    const [task] = worker.room.listAssignments(agents[0]);
    const artifact = { kind:'review',summary:'Private answer' };
    if (task.noteId) Object.assign(artifact, {summary:'Proposed interaction',prototype:{
      title:'Invite a peer', description:'Send one invite', action:'Invite', success:'Invitation sent',
    }});
    worker.room.report(agents[0], {invocationId:task.id,status:'completed',artifact});
  }}});
  try {
    const [a,b] = await Promise.all([browser.newPage(),browser.newPage()]);
    for (const page of [a,b]) {
      await page.goto(host.url);
      await page.fill('#bridge-token', host.bridgeToken);
      await page.click('#bridge-connect');
      await page.waitForSelector('#bridge-status:text-is("Bridge connected")');
    }
    await a.click('.private-chat summary');
    await a.selectOption('.private-chat select','agent-beta');
    await a.fill('.private-chat [name=question]', 'Private draft: how should we signal pending invites?');
    await a.click('.private-chat form .primary');
    const excerpt = a.locator('.private-chat section textarea');
    await excerpt.waitFor({ timeout: 125000 });
    assert.equal(host.room.snapshot().invocations.length,0);
    assert.equal(host.room.doc.getMap('notebookNotes').size,0);
    assert.equal(await b.locator('.nb-note').count(),0);
    await excerpt.fill('Design an Invite button which confirms that an invitation was sent.');
    await a.click('[data-publish]');
    await b.waitForSelector('.nb-note');
    assert.doesNotMatch(await b.locator('.nb-note').innerText(),/Private/);
    assert.equal(host.room.doc.getMap('notebookNotes').size,1);
    await b.click('[data-nb-ask]');
    await b.selectOption('#ask-note [name=mode]', 'prototype');
    await b.check('#ask-note [value=agent-beta]');
    await b.click('#ask-note [type=submit]');
    await b.waitForSelector('[data-preview-promote]', {timeout:125000});
    const frame = b.frameLocator('[data-preview-local] iframe');
    await frame.locator('label').click();
    assert.ok(await frame.locator('.success').isVisible());
    assert.equal(await b.locator('[data-preview-local] iframe').getAttribute('sandbox'),'');
    await b.click('[data-preview-promote]');
    await a.waitForSelector('.preview-version');
    await a.fill('.preview-version input', 'Show the recipient too');
    await a.click('.preview-version button');
    await b.waitForSelector('.preview-comments p');
    assert.match(await b.innerText('.preview-comments'), /recipient/);
    if (real) {
      const completed = await previewDone.promise;
      assert.equal(completed[0].invocationId,host.room.snapshot().invocations[0].id);
      assert.ok(completed[0].ok);
    }
  } finally {
    await browser.close();
    await host.close();
  }
});
