import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { startHost } from '../src/host.js';
import { connectBridge } from '../src/bridge-client.js';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await wait(50);
  }
  assert.fail('Bridge did not converge');
}

test('large fresh replica reconnects in bounded requests and idle sync stays small', async () => {
  const host = await startHost();
  const doc = new Y.Doc();
  const image = 'data:image/jpeg;base64,' + 'a'.repeat(3_000_000);
  doc.getMap('bridge-test').set('image', image);
  const remote = host.room.doc.getMap('bridge-test');
  remote.set('remote', 'server');
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ size: Buffer.byteLength(options.body), body: JSON.parse(options.body) });
    return originalFetch(url, options);
  };
  let disconnect;
  try {
    disconnect = connectBridge(doc, {url:host.url, token:host.bridgeToken});
    await until(() => remote.get('image') === image && doc.getMap('bridge-test').get('remote') === 'server');
    assert.ok(requests.filter(r => r.body.chunk).length >= 2);
    assert.ok(requests.every(r => r.size < 2_000_000));
    doc.getMap('bridge-test').set('local', 'client');
    remote.set('other', 'concurrent');
    await until(() => remote.get('local') === 'client' && doc.getMap('bridge-test').get('other') === 'concurrent');
    const idleStart = requests.length;
    await wait(1600);
    const idle = requests.slice(idleStart);
    assert.ok(idle.length >= 1);
    assert.ok(idle.every(r => r.size < 1000 && !r.body.update && !r.body.chunk));
    const unauthorized = await originalFetch(host.url + '/sync', {
      method:'POST', headers:{Authorization:'Bearer wrong'}, body:'{}'
    });
    assert.equal(unauthorized.status, 401);
    disconnect();
    disconnect = connectBridge(doc, {url:host.url, token:host.bridgeToken});
    await until(() => requests.length > idleStart + idle.length);
    await wait(100);
    assert.ok(requests.slice(idleStart + idle.length).every(r => r.size < 1000));
  } finally {
    disconnect?.();
    globalThis.fetch = originalFetch;
    doc.destroy();
    await host.close();
  }
});
