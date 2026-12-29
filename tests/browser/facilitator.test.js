import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { runWorkers } from '../../scripts/facilitator-workers.js';
import { startHost } from '../../src/host.js';

test('Live WebRTC drafts stay private until corrected and approved', { timeout: 180000 }, async () => {
  const real = process.env.TEST_LIVE_WORKERS === '1';
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || await (await import('@sparticuz/chromium')).default.executablePath(),
    args: ['--no-sandbox', '--disable-features=WebRtcHideLocalIpsWithMdns'],
  });
  const page = await browser.newPage();
  const reviews = Promise.withResolvers();
  const host = await startHost({ live: {
    apiKey: 'test-only',
    execute: async (...args) => {
      if (!real) throw new Error('Unexpected inference');
      const results = await runWorkers(...args);
      reviews.resolve(results);
      return results;
    },
    connect: offer => page.evaluate(async sdp => {
      const peer = window.peer = new RTCPeerConnection();
      peer.ondatachannel = e => {
        const dc = window.dc = e.channel;
        dc.onopen = () => dc.send(JSON.stringify({type:'session.started'}));
      };
      await peer.setRemoteDescription({type:'offer', sdp});
      await peer.setLocalDescription(await peer.createAnswer());
      if (peer.iceGatheringState !== 'complete') await new Promise(resolve => {
        peer.onicegatheringstatechange = () => { if (peer.iceGatheringState === 'complete') resolve(); };
      });
      return peer.localDescription.sdp;
    }, offer),
  }});
  try {
    await page.goto(host.url);
    await page.evaluate(() => {
      window.captured = [];
      const stream = media => {
        window.captured.push(...media.getTracks());
        return media;
      };
      navigator.mediaDevices.getDisplayMedia = async () => {
        const video = stream(document.createElement('canvas').captureStream());
        video.getVideoTracks()[0].getSettings = () => ({displaySurface:'browser'});
        return video;
      };
      navigator.mediaDevices.getUserMedia = async () => stream(new AudioContext().createMediaStreamDestination().stream);
    });
    await page.fill('#bridge-token', host.bridgeToken);
    await page.click('#bridge-connect');
    await page.waitForSelector('#bridge-status:text-is("Bridge connected")');
    assert.ok(await page.isDisabled('#live-start'));
    async function start() {
      await page.check('#consented');
      await page.click('#live-start');
      await page.waitForSelector('#capture-state:text-is("Sharing mic + screen")');
    }
    await start();
    await page.evaluate(() => {
      const send = event => window.dc.send(JSON.stringify(event));
      send({type:'session.input_transcript.delta', delta:'Private mistake'});
      for (let i=0; i<2; i++) send({type:'session.delegation.created', delegation:{target:'client',id:'test'}});
    });
    const draft = page.locator('.draft textarea');
    assert.equal(await draft.inputValue(), 'Private mistake');
    await page.click('#live-pause');
    assert.ok(await page.evaluate(() => captured.every(track => track.readyState === 'ended')));
    assert.equal(await draft.count(), 1);
    assert.equal(host.room.snapshot().objects.length, 2);
    assert.equal(host.room.snapshot().invocations.length, 0);
    await draft.fill('Prevent duplicate invitations when the first acknowledgement is lost.');
    await page.selectOption('.draft [name=kind]', 'requirement');
    if (real) {
      await page.check('.draft [value=agent-alpha]');
      await page.check('.draft [value=agent-beta]');
    }
    await page.click('.draft [type=submit]');
    await page.waitForSelector('.card:has-text("requirement")');
    const snapshot = host.room.snapshot();
    assert.equal(snapshot.objects.length, 3);
    assert.equal(snapshot.relations.at(-1).toId, 'object-brief');
    assert.ok(!JSON.stringify(snapshot).includes('Private mistake'));
    if (real) {
      await page.waitForFunction(() => document.querySelectorAll('.artifact-summary').length === 2, undefined, {timeout:125000});
      const completed = await reviews.promise;
      assert.equal(completed.length, 2);
      assert.ok(completed.every(r => r.ok));
      assert.deepEqual(host.room.snapshot().artifacts.map(a => a.agentId).sort(), ['agent-alpha','agent-beta']);
    }
    await start();
    assert.ok(await page.isChecked('#live-quiet'));
    await page.focus('[data-nb-text]');
    await page.evaluate(() => {
      for (const [type, delta] of [
        ['output', 'Research unrelated details.'],
        ['input', 'Please docu'], ['input', 'ment the invitation retries.'],
      ]) window.dc.send(JSON.stringify({type:'session.' + type + '_transcript.delta', delta}));
    });
    await page.waitForSelector('[data-ambient-count]:text-is("1")');
    assert.ok(await page.evaluate(() => document.activeElement.matches('[data-nb-text]')));
    assert.equal(await page.locator('[data-ambient-inbox]').getAttribute('open'), null);
    assert.equal(host.room.doc.getMap('notebookNotes').size, 0);
    await page.evaluate(() => window.dc.send(JSON.stringify({
      type:'session.input_transcript.delta', delta:'The contractor roster is outdated. Let’s park that.',
    })));
    await page.waitForSelector('[data-ambient-context]', { state:'attached' });
    assert.match(await page.textContent('[data-ambient-context]'), /contractor roster/);
    await page.click('#live-pause');
    assert.equal(await page.locator('[data-ambient-context]').count(), 0);
    assert.equal(await page.locator('[data-ambient-cue]').count(), 2);
    await page.click('#new-draft');
    await page.click('#live-stop');
    assert.equal(await draft.count(), 0);
    assert.equal(await page.locator('[data-ambient-cue]').count(), 0);
    assert.ok(await page.evaluate(() => captured.length === 4 && captured.every(track => track.readyState === 'ended')));
  } finally {
    await browser.close();
    await host.close();
  }
});
