import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startHost } from '../../src/host.js';

test('Two peers share a stage and explicitly approve pinned evidence', { timeout: 120000 }, async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || await (await import('@sparticuz/chromium')).default.executablePath(),
    args: ['--no-sandbox', '--disable-features=WebRtcHideLocalIpsWithMdns'],
  });
  const hosts = [];
  try {
    hosts.push(await startHost({ live: {} }));
    hosts.push(await startHost({ live: {} }));
    const presenterContext = await browser.newContext();
    const viewerContext = await browser.newContext();
    const presenter = await presenterContext.newPage();
    const viewer = await viewerContext.newPage();
    await Promise.all([presenter.goto(hosts[0].url), viewer.goto(hosts[1].url)]);
    // Supply a changing synthetic screen without opening the browser's capture picker.
    await presenter.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 960; canvas.height = 540;
      const ctx = canvas.getContext('2d');
      let frame = 0;
      function draw() {
        ctx.fillStyle = '#285b47'; ctx.fillRect(0, 0, 960, 540);
        ctx.fillStyle = '#fff'; ctx.font = '32px sans-serif';
        ctx.fillText('Synthetic screen ' + frame++, 60, 90);
      }
      draw(); window.stageTimer = setInterval(draw, 40);
      navigator.mediaDevices.getDisplayMedia = async () => {
        window.stageStream = canvas.captureStream(25);
        return window.stageStream;
      };
    });
    // Manual SDP exchange connects the two browser replicas directly. Neither
    // profile connects to its host bridge.
    await presenter.click('#offer');
    await presenter.waitForFunction(() => document.querySelector('#outgoing').value.includes('"offer"'));
    await viewer.fill('#incoming', await presenter.inputValue('#outgoing'));
    await viewer.click('#answer');
    await viewer.waitForFunction(() => document.querySelector('#outgoing').value.includes('"answer"'));
    await presenter.fill('#incoming', await viewer.inputValue('#outgoing'));
    await presenter.click('#accept');
    for (const page of [presenter, viewer]) {
      await page.waitForSelector('#peer-status:text-is("Connected")');
      await page.selectOption('[data-nb-topic]', 'questions');
    }
    await presenter.click('[data-share]');
    await viewer.waitForFunction(() => document.querySelector('[data-video]')?.videoWidth > 0);
    await viewer.waitForSelector('[data-badge]:text-is("Viewing live")');

    const screen = viewer.locator('[data-screen]');
    await screen.scrollIntoViewIfNeeded();
    const bounds = await screen.boundingBox();
    await viewer.mouse.move(bounds.x + bounds.width * 0.5, bounds.y + bounds.height * 0.5);
    await presenter.waitForSelector('.stage-marker.cursor');
    await viewer.click('[data-freeze]');
    await viewer.waitForSelector('[data-badge]:text-is("View frozen")');
    assert.equal(await presenter.locator('[data-badge]').textContent(), 'Presenting');
    await viewer.click('[data-freeze]');
    await viewer.waitForSelector('[data-badge]:text-is("Viewing live")');

    await viewer.click('[data-pin]');
    await screen.click({ position: { x: bounds.width * 0.5, y: bounds.height * 0.5 } });
    await viewer.fill('[data-text]', 'Check this heading on the shared screen');
    await viewer.click('[data-compose] [type=submit]');
    await presenter.waitForSelector('[data-review] button:text-is("Preview frame")');
    assert.equal(await viewer.locator('[data-review] button').count(), 0);
    await presenter.waitForFunction(() => document.querySelector('.nb-history')?.textContent.includes('Check this heading'));
    assert.equal(await viewer.locator('.nb-evidence').count(), 0);
    assert.equal(await presenter.locator('.nb-evidence').count(), 0);

    // Change the viewer's topic while the presenter reviews the pin.
    await viewer.selectOption('[data-nb-topic]', 'overview');
    await presenter.click('[data-review] button:text-is("Preview frame")');
    const preview = presenter.locator('[data-review] img');
    const data = await preview.getAttribute('src');
    assert.ok(data.startsWith('data:image/jpeg;base64,') && data.length <= 90000);
    assert.equal(await presenter.locator('.nb-evidence').count(), 0);
    await presenter.click('[data-review] button:text-is("Approve attachment")');
    await presenter.waitForSelector('.nb-evidence img');
    await viewer.selectOption('[data-nb-topic]', 'questions');
    await viewer.waitForSelector('.nb-evidence img');
    assert.equal(await viewer.locator('.nb-evidence img').getAttribute('src'), data);

    // A viewer can read evidence and keep a draft while the same stream advances.
    await viewer.waitForSelector('.people-chip:has-text("Presenting")');
    await viewer.fill('[data-nb-text]', 'Unpublished critique');
    await viewer.evaluate(() => {
      window.original = document.querySelector('[data-video]').srcObject;
    });
    for (const width of [1440, 920, 390, 320]) {
      await viewer.setViewportSize({width, height:820});
      await viewer.click('.mob-feed-entry');
      await viewer.waitForSelector('#inspector img');
      const frame = await viewer.evaluate(() => {
        const video = document.querySelector('[data-video]');
        const rect = video.getBoundingClientRect();
        return {time:video.currentTime, top:rect.top, bottom:rect.bottom, width:rect.width,
          overflow:document.documentElement.scrollWidth - innerWidth};
      });
      assert.equal(frame.overflow, 0, JSON.stringify({width, frame}));
      assert.ok(frame.top >= -1 && frame.bottom <= 821 && frame.width > 0, JSON.stringify({width, frame}));
      await viewer.waitForFunction(time => {
        const video = document.querySelector('[data-video]');
        return video.srcObject === window.original && video.currentTime > time;
      }, frame.time);
      await viewer.click('#inspector [data-back]');
      assert.equal(await viewer.inputValue('[data-nb-text]'), 'Unpublished critique');
    }
    await viewer.setViewportSize({width:1280,height:900});
    await viewer.click('.mob-feed-follow');
    assert.equal(await viewer.getAttribute('.mob-feed-follow', 'aria-pressed'), 'true');
    const before = await viewer.locator('.mob-feed-viewport').innerText();
    await viewer.evaluate(() => {
      const pending = document.querySelector('.mob-feed-jump');
      const observer = new MutationObserver(() => {
        if (!pending.textContent.includes('(20)')) return;
        observer.disconnect();
        window.lastBurst = performance.now();
      });
      observer.observe(pending, {subtree:true,childList:true});
      window.startBurst = performance.now();
    });
    await presenter.evaluate(() => {
      const field = document.querySelector('[data-nb-text]');
      for (let i = 1; i <= 20; i++) {
        field.value = 'Burst note ' + i;
        field.form.requestSubmit();
      }
    });
    await viewer.waitForFunction(() => window.lastBurst > 0);
    assert.equal(await viewer.locator('.mob-feed-viewport').innerText(), before);
    const metrics = await viewer.evaluate(async () => {
      const start = performance.now();
      document.querySelector('.mob-feed-jump').click();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return {burstToUnreadMs: window.lastBurst - window.startBurst,
        catchUpToFrameMs: performance.now() - start,
        pending: !document.querySelector('.mob-feed-jump').hidden,
        rendered: document.querySelectorAll('.mob-feed-entry').length};
    });
    console.log('Direct burst', metrics);
    assert.equal(metrics.pending, false);
    assert.equal(metrics.rendered, 21);
    assert.equal(await viewer.inputValue('[data-nb-text]'), 'Unpublished critique');
    await presenter.click('[data-stop]');
    assert.ok(await presenter.evaluate(() => window.stageStream.getTracks().every(t => t.readyState === 'ended')));
    await viewer.waitForSelector('[data-badge]:text-is("Idle")');
    await presenterContext.close();
    await viewer.click('#disconnect');
    await viewer.waitForSelector('#local-status:text-is("Saved locally")');
    // Reload the remaining local replica with the other peer gone.
    await viewer.reload();
    await viewer.selectOption('[data-nb-topic]', 'questions');
    await viewer.waitForSelector('.nb-evidence img');
    assert.equal(await viewer.locator('.nb-evidence img').getAttribute('src'), data);
    assert.match(await viewer.locator('.nb-history').textContent(), /Check this heading/);
    await viewerContext.close();
  } finally {
    await browser.close();
    await Promise.all(hosts.map(host => host.close()));
  }
});

test('Both peers can share, swap locally and stop independently', { timeout: 120000 }, async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || await (await import('@sparticuz/chromium')).default.executablePath(),
    args: ['--no-sandbox', '--disable-features=WebRtcHideLocalIpsWithMdns'],
  });
  const hosts = [];
  try {
    hosts.push(await startHost({ live: {} }), await startHost({ live: {} }));
    const a = await browser.newPage(), b = await browser.newPage();
    await Promise.all([a.goto(hosts[0].url), b.goto(hosts[1].url)]);
    for (const [page, color] of [[a, '#d02020'], [b, '#2040d0']]) {
      await page.evaluate(color => {
        const canvas = document.createElement('canvas');
        canvas.width = 640; canvas.height = 360;
        const ctx = canvas.getContext('2d');
        const draw = () => { ctx.fillStyle = color; ctx.fillRect(0, 0, 640, 360); };
        draw(); setInterval(draw, 40);
        navigator.mediaDevices.getDisplayMedia = async () => {
          window.lastStageStream = canvas.captureStream(25);
          return window.lastStageStream;
        };
      }, color);
    }
    await a.click('#offer');
    await a.waitForFunction(() => document.querySelector('#outgoing').value.includes('"offer"'));
    await b.fill('#incoming', await a.inputValue('#outgoing'));
    await b.click('#answer');
    await b.waitForFunction(() => document.querySelector('#outgoing').value.includes('"answer"'));
    await a.fill('#incoming', await b.inputValue('#outgoing'));
    await a.click('#accept');
    for (const page of [a, b]) await page.waitForSelector('#peer-status:text-is("Connected")');
    await a.click('[data-share]');
    await b.waitForSelector('[data-badge]:text-is("Viewing live")');
    await b.click('[data-share]');
    for (const page of [a, b]) {
      await page.waitForSelector('[data-swap]:visible');
      await page.waitForFunction(() => document.querySelector('[data-secondary-video]').videoWidth > 0);
    }
    assert.equal(await a.locator('[data-badge]').textContent(), 'Presenting');
    assert.equal(await b.locator('[data-badge]').textContent(), 'Viewing live');
    // Swap independently, including a peer that switches after the other.
    await a.click('[data-swap]');
    await a.waitForSelector('[data-badge]:text-is("Viewing live")');
    assert.equal(await b.locator('[data-badge]').textContent(), 'Viewing live');
    await b.click('[data-swap]');
    await b.waitForSelector('[data-badge]:text-is("Presenting")');
    await b.click('[data-swap]');
    await b.waitForSelector('[data-badge]:text-is("Viewing live")');
    // Draw and react on the blue screen; ephemeral marks reach its viewer.
    await a.click('[data-draw]');
    const drawingArea = await a.locator('[data-screen]').boundingBox();
    await a.mouse.move(drawingArea.x + drawingArea.width * 0.4, drawingArea.y + drawingArea.height * 0.4);
    await a.mouse.down();
    await a.mouse.move(drawingArea.x + drawingArea.width * 0.6, drawingArea.y + drawingArea.height * 0.6, { steps: 8 });
    await a.mouse.up();
    await b.waitForFunction(() => {
      return [...document.querySelectorAll('.gesture-overlay')].some(canvas =>
        canvas.width && canvas.height && canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some((v, i) => i % 4 === 3 && v > 0));
    });
    await a.click('[data-draw]');
    await b.evaluate(() => {
      const original = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
        if (text === '👍' && this.canvas.classList.contains('gesture-overlay')) window.sawReaction = true;
        return original.call(this, text, ...args);
      };
    });
    await a.click('[data-react]');
    await b.waitForFunction(() => window.sawReaction === true);
    // Both feeds remain live while the peers use the drawing controls.
    // A pin on B's screen must be approved by B even when B has another primary.
    const screen = a.locator('[data-screen]');
    await a.click('[data-pin]');
    await screen.click({ position: { x: 100, y: 100 } });
    await a.fill('[data-text]', 'Pin on the blue screen');
    await a.click('[data-compose] [type=submit]');
    await b.waitForSelector('[data-review] button:text-is("Preview frame")');
    assert.equal(await a.locator('[data-review] button').count(), 0);
    await b.click('[data-review] button:text-is("Preview frame")');
    const image = await b.locator('[data-review] img').getAttribute('src');
    const pixel = await b.evaluate(async data => {
      const image = new Image(); image.src = data; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
      return [...ctx.getImageData(10, 10, 1, 1).data];
    }, image);
    assert.ok(pixel[2] > pixel[0] + 100, 'Preview must show B’s own screen');
    await b.click('[data-review] button:text-is("Approve attachment")');
    for (const page of [a, b]) await page.waitForSelector('.nb-evidence img');
    // Simulate the browser ending B's capture. A's feed must keep running.
    await b.evaluate(() => window.lastStageStream.getVideoTracks()[0].dispatchEvent(new Event('ended')));
    await b.locator('[data-swap]').waitFor({ state: 'hidden' });
    await a.waitForSelector('[data-badge]:text-is("Presenting")');
    assert.ok(await a.evaluate(() => window.lastStageStream.getVideoTracks()[0].readyState === 'live'));
    assert.ok(await b.evaluate(() => window.lastStageStream.getVideoTracks()[0].readyState === 'ended'));
    // Re-share and disconnect while capturing.
    await b.click('[data-share]');
    await a.waitForSelector('[data-swap]:visible');
    await b.click('#disconnect');
    assert.ok(await b.evaluate(() => window.lastStageStream.getVideoTracks()[0].readyState === 'ended'));
    await a.waitForSelector('[data-badge]:text-is("Idle")');
    assert.ok(await a.evaluate(() => window.lastStageStream.getVideoTracks()[0].readyState === 'ended'));
  } finally {
    await browser.close();
    await Promise.all(hosts.map(host => host.close()));
  }
});
