import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startHost } from '../../src/host.js';
import { runWorkers } from '../../scripts/facilitator-workers.js';

import { launchServer, invite, room, url, apiSecret } from './server.js';
const real = process.env.TEST_MOB_WORKERS === '1';

test('three independent hosts share a stage and use their own scoped workers', {timeout:320000}, async t => {
  await launchServer(t);
  const browser = await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH || await (await import('@sparticuz/chromium')).default.executablePath(),
    args:['--no-sandbox','--disable-features=WebRtcHideLocalIpsWithMdns'],
  });
  t.after(() => browser.close());
  const identities = ['alpha','bravo','charlie'];
  const jobs = [], release = Promise.withResolvers(), completed = [];
  t.after(() => release.resolve());
  const hosts = await Promise.all(identities.map(async identity => {
    const host = await startHost({ group:{url,room,identity},live:{
      async execute(worker, agents, signal) {
        const client = new Client({name:'group-check',version:'1'});
        try {
          const agent = agents[0];
          await client.connect(new StreamableHTTPClientTransport(new URL(worker.mcpUrl),
            {requestInit:{headers:{authorization:'Bearer ' + worker.tokens[agent]}}}));
          const { content } = await client.callTool({name:'agent_context',arguments:{}});
          const context = JSON.parse(content[0].text);
          jobs.push({identity,agent,context});
          await release.promise;
          if (real) {
            const results = await runWorkers(worker,agents,signal);
            completed.push(...results);
            return results;
          }
          await client.callTool({name:'report_assignment',arguments:{invocationId:context.invocations[0].id,
            status:'completed',artifact:{kind:'review',summary:'Reviewed by ' + identity}}});
        } finally { await client.close(); }
      },
    }});
    t.after(() => host.close());
    return host;
  }));
  const pages = await Promise.all(hosts.map(async (host,i) => {
    const p = await browser.newPage();
    p.setDefaultTimeout(12000);
    p.on('pageerror', e => console.error('Page error',i,e.name,e.message.slice(0,100)));
    await p.goto(host.url);
    await p.fill('#bridge-token',host.bridgeToken);
    await p.click('#bridge-connect');
    await p.waitForSelector('#bridge-status:text-is("Bridge connected")');
    await p.evaluate(index => {
      navigator.mediaDevices.getDisplayMedia = async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 640; canvas.height = 360;
        const ctx = canvas.getContext('2d');
        setInterval(() => {
          ctx.fillStyle = index ? '#00ff00' : '#ff0000'; ctx.fillRect(0,0,640,360);
          ctx.fillStyle = '#fff'; ctx.fillRect(Date.now() % 500,100,80,30);
        }, 80);
        const stream = canvas.captureStream(12);
        window.capture = stream.getVideoTracks()[0];
        return stream;
      };
    },i);
    return p;
  }));
  const [a,b,c] = pages;
  async function join(i) {
    const p = pages[i];
    await p.fill('[data-join] input',await invite(identities[i]));
    await p.click('[data-join] button');
    await p.waitForSelector('#group-panel[data-state=Connected]');
    assert.equal(await p.inputValue('[data-join] input'),'');
  }
  async function add(p,text) {
    await p.fill('[data-nb-text]',text);
    await p.click('.nb-compose [type=submit]');
  }
  await a.fill('[data-join] input',await invite('other'));
  await a.click('[data-join] button');
  await a.waitForSelector('[data-group-error]:has-text("Unable")');
  await join(0);
  await join(1);
  await add(a,'Prevent duplicate invitations.');
  await b.waitForSelector('.nb-note:has-text("duplicate")');
  await a.click('[data-share]');
  await b.click('[data-share]');
  await join(2);
  await c.waitForSelector('.nb-note:has-text("duplicate")');
  await c.waitForFunction(() => document.querySelector('[data-watch]').options.length === 3);
  for (const p of pages) {
    await p.waitForFunction(() => document.querySelectorAll('.people-chip').length === 3 && [...document.querySelectorAll('.people-chip strong')].every(el => el.textContent !== 'Guest'));
    assert.deepEqual((await p.locator('.people-chip strong').allTextContents())
      .map(name => name.replace(' (you)', '')).sort(), [...identities].sort());
    await p.waitForFunction(() => document.querySelectorAll('.people-chip small').length === 3 &&
      [...document.querySelectorAll('.people-chip small')].filter(el => el.textContent.includes('Presenting')).length === 2);
  }
  async function watch(identity, channel) {
    await c.selectOption('[data-watch]',identity);
    await c.waitForFunction(index => {
      const video = document.querySelector('[data-video]');
      if (!video.videoWidth || !video.srcObject || video.readyState < 2) return false;
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.drawImage(video,0,0);
      return ctx.getImageData(10,10,1,1).data[index] > 200;
    },channel);
  }
  await watch('bravo',1);
  await watch('alpha',0);
  // Both viewers can point to the same presentation without replacing each other.
  if (await b.textContent('[data-badge]') === 'Presenting') await b.click('[data-swap]');
  await b.waitForFunction(() => document.querySelector('[data-video]').videoWidth > 0);
  for (const [page,fraction] of [[b,0.25],[c,0.75]]) {
    const box = await page.locator('[data-screen]').boundingBox();
    await page.mouse.move(box.x+box.width*fraction, box.y+box.height/2);
  }
  await a.waitForFunction(() => document.querySelectorAll('.stage-marker.cursor').length === 2);
  assert.deepEqual((await a.locator('.stage-marker.cursor').allTextContents()).sort(),['bravo','charlie']);
  await c.click('[data-pin]');
  await c.click('[data-screen]');
  await c.fill('[data-text]','Review the invite action.');
  await c.click('[data-compose] [type=submit]');
  await a.getByText('Preview frame',{exact:true}).click();
  assert.equal(await b.getByText('Preview frame',{exact:true}).count(),0);
  await a.getByText('Approve attachment',{exact:true}).click();
  await c.waitForSelector('[data-nb-evidence]');
  await c.selectOption('[data-watch]','');
  await c.waitForFunction(() => !document.querySelector('[data-video]').srcObject);
  const decisions = [
    'Show a recipient preview before sending invites.',
    'Retry only failed invites and preserve successful ones.',
    'Explain expired invitation links and offer a resend action.',
  ];
  await Promise.all(pages.map((p,i) => add(p,'Design note by ' + identities[i] + '. ' + decisions[i])));
  const until = async (fn, timeout=12000) => {
    const end = Date.now()+timeout;
    while (!fn()) { if (Date.now() > end) throw Error('Timed out waiting for ' + fn); await wait(100); }
  };
  await until(() => hosts.every(h => h.room.doc.getMap('notebookNotes').size === 5));
  await Promise.all(pages.map(async (p,i) => {
    await p.locator('.nb-note').filter({hasText:'Design note by ' + identities[i]}).locator('[data-nb-ask]').click();
    await p.check('#ask-note [value=' + (i===1?'agent-beta':'agent-alpha') + ']');
    await p.click('#ask-note [type=submit]');
    await p.waitForSelector('#ask-note',{state:'detached'});
  }));
  await until(() => jobs.length === 3);
  for (const [i,name] of identities.entries()) {
    const {agent,context} = jobs.find(j => j.identity === name);
    assert.equal(agent,i===1?'agent-beta':'agent-alpha');
    assert.equal(context.invocations.length,1);
    assert.equal(context.invocations[0].requestedBy,name);
    assert.equal(context.objects.length,1);
    assert.ok(context.objects[0].description.includes('Design note by ' + name));
    assert.doesNotMatch(JSON.stringify(context),/duplicate invitations/);
  }
  // Two owners use the same worker type. Their runs must remain
  // associated with the dispatching participant, even on a third viewer.
  await watch('alpha',0);
  await c.evaluate(() => {
    window.rehearsalVideo = document.querySelector('[data-video]');
    window.rehearsalStream = window.rehearsalVideo.srcObject;
  });
  async function sameStage() {
    assert.ok(await c.evaluate(() => {
      const video = document.querySelector('[data-video]');
      return video === window.rehearsalVideo && video.srcObject === window.rehearsalStream &&
        video.readyState >= 2 && video.srcObject?.getVideoTracks()[0]?.readyState === 'live';
    }));
  }
  for (const name of identities) {
    const chip = c.locator('.people-chip').filter({has: c.getByText(
      name + (name === 'charlie' ? ' (you)' : ''), {exact:true})});
    await chip.locator('small').filter({hasText:'1 active run'}).waitFor();
    await chip.click();
    const detail = c.locator('.people-detail');
    await detail.locator('.people-run').filter({hasText:name === 'bravo' ? 'Codex' : 'Hermes'}).waitFor();
    assert.equal(await detail.locator('.people-run').count(),1);
    await detail.getByRole('button',{name:'Inspect run'}).click();
    await c.locator('#inspector').waitFor();
    await sameStage();
    await c.locator('#inspector [data-back]').click();
    await sameStage();
  }
  await c.click('[data-focus-stage]');
  await sameStage();
  await c.click('[data-focus-stage]');
  await c.click('[data-theme-toggle]');
  await sameStage();
  assert.equal(await b.locator('html').getAttribute('data-theme'), 'light');
  await c.click('[data-theme-toggle]');
  await sameStage();
  release.resolve();
  await until(() => {
    const snapshots = hosts.map(h => h.room.snapshot());
    const failed = snapshots.flatMap(s => s.invocations).find(i => i.status === 'failed');
    if (failed) throw Error('Worker failed for ' + failed.requestedBy + ' / ' + failed.agentId);
    return snapshots.every(s => s.artifacts.length === 3);
  },real ? 130000 : 12000);
  if (real) {
    await until(() => completed.length === 3,30000);
    assert.ok(completed.every(r => r.ok));
  }
  for (const p of pages) {
    await p.waitForFunction(() => [...document.querySelectorAll('.nb-result span')].filter(el => el.textContent === 'completed').length === 3);
  }
  await c.click('.private-chat summary');
  await c.selectOption('.private-chat [name=agent]','agent-beta');
  await c.fill('.private-chat [name=question]', 'Private example zinnia. What is one accessibility test for an invite button?');
  await c.getByRole('button',{name:'Ask privately'}).click();
  await c.waitForFunction(() => /Reply ready|Request failed/.test(document.querySelector('.private-chat [role=status]').textContent),
    undefined, {timeout:real ? 125000 : 12000});
  assert.ok(await c.locator('.private-chat [data-publish]').isVisible());
  assert.equal(jobs.length,4);
  assert.equal(jobs[3].identity,'charlie');
  assert.match(jobs[3].context.objects[0].description,/zinnia/);
  assert.equal(await b.locator('.private-log').textContent(),'');
  await a.click('[data-leave]');
  assert.equal(await a.evaluate(() => window.capture.readyState),'ended');
  await c.waitForFunction(() => document.querySelector('[data-size]').textContent === '2 in room');
  await watch('bravo',1);
  await add(b,'Later finding');
  await c.waitForSelector('.nb-note:has-text("Later finding")');
  await join(0);
  await a.waitForSelector('.nb-note:has-text("Later finding")');
  // Shared tracking remains usable without a worker or a configured Beads destination.
  await a.selectOption('[data-nb-label]','Action');
  await add(a,'Track the invitation follow-up');
  for (const p of pages) {
    await p.click('#tasks > summary');
    await p.locator('[data-task-list] details').filter({hasText:'Track the invitation follow-up'}).locator('summary').click();
  }
  const task = p => p.locator('[data-task-list] details').filter({hasText:'Track the invitation follow-up'});
  await task(a).getByRole('button',{name:'Choose owner'}).click();
  const owner = task(a).locator('select');
  const options = await owner.locator('option').allTextContents();
  assert.ok(options.some(label => label.includes('bravo')));
  await owner.selectOption({label:options.find(label => label.includes('bravo'))});
  await task(a).getByRole('button',{name:'Apply'}).click();
  await task(b).getByRole('button',{name:'Accept',exact:true}).click();
  await task(b).getByRole('button',{name:'Start or resume'}).click();
  await task(b).getByRole('button',{name:'Ready for review'}).click();
  await task(c).getByRole('button',{name:'Resolve',exact:true}).click();
  await until(() => hosts.every(h => h.room.work.list().some(w => w.status === 'resolved')));
  assert.equal(jobs.length,4);
  await a.waitForSelector('.people-chip:has-text("bravo")');
  await b.waitForSelector('.people-chip:has-text("alpha")');
  await a.click('[data-ambient-inbox] summary');
  await a.fill('[data-ambient-manual] textarea', 'bravo, ask your Codex to explore alternatives.');
  await a.click('[data-ambient-detect]');
  await a.click('[data-ambient-approve]');
  await b.waitForSelector('#handoffs .handoff-card');
  assert.ok(await a.isHidden('#handoffs'));
  assert.ok(await c.isHidden('#handoffs'));
  await b.click('#handoffs [data-decline]');
  assert.equal(jobs.length,4);
  for (const p of pages) assert.equal(await task(p).getByRole('button',{name:'Promote to Beads'}).count(),0);
  for (const host of hosts) {
    const data = JSON.stringify(host.room.doc.toJSON());
    for (const local of hosts) assert.ok(!data.includes(local.bridgeToken));
    assert.ok(!data.includes(apiSecret));
    assert.ok(!data.includes('zinnia'));
    assert.equal(host.room.snapshot().invocations.length,3);
  }
});
