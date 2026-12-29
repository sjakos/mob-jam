import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

test('prototype renderer escapes agent text and permits only fixed two-state markup', async () => {
  const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { normalizePrototype, prototypeDocument } = await vite.ssrLoadModule('/src/preview.js');
    const prototype = { title: '<script>alert(1)</script>', description: 'Initial', action: 'Continue', success: 'Done' };
    assert.equal(normalizePrototype({ title: 'Incomplete' }), null);
    const html = prototypeDocument(prototype);
    assert.match(html, /Content-Security-Policy/);
    assert.match(html, /default-src 'none'/);
    assert.match(html, /type="checkbox"/);
    assert.match(html, /&lt;script&gt;/);
    assert.doesNotMatch(html, /<script>/);
  } finally { await vite.close(); }
});
