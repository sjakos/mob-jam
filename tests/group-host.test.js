import assert from 'node:assert/strict';
import test from 'node:test';
import { groupConfig, startHost } from '../src/host.js';
import { bindGateway, gatewayHeaders } from '../src/gateway-headers.js';

const group = {url:'wss://conference.example.org',room:'design',identity:'sam'};
test('group hosts accept secure endpoints and local test servers only', () => {
  assert.deepEqual(groupConfig({...group,token:'ignored'}),group);
  for (const url of ['ws://example.org','https://example.org','wss://user@host','wss://host/?token=foo','wss://host/foo']) {
    assert.throws(() => groupConfig({...group,url}));
  }
  assert.throws(() => groupConfig({...group,identity:'not valid'}));
  assert.throws(() => groupConfig({...group,room:''}));
  assert.equal(groupConfig({...group,url:'ws://127.0.0.1:7880/'}).url,'ws://127.0.0.1:7880');
});

test('a stale tab cannot attach a different room to a reused local host',async t => {
  const host = await startHost({group,live:{}});
  t.after(() => {bindGateway(); return host.close();});
  assert.equal(host.mcpUrl,undefined);
  const status = await (await fetch(host.url + '/live/status')).json();
  assert.deepEqual(status.group,group);
  const sync = async token => (await fetch(host.url + '/sync',{
    method:'POST',headers:gatewayHeaders(token),body:JSON.stringify({vector:'AA=='}),
  })).status;
  assert.equal(await sync(host.bridgeToken),403);
  for (const other of [{room:'another'}, {identity:'alex'}, {url:'wss://another.example.org'}]) {
    bindGateway({...group,...other});
    assert.equal(await sync(host.bridgeToken),403);
  }
  bindGateway(group);
  assert.equal(await sync('invalid'),401);
  assert.equal(await sync(host.bridgeToken),200);
});
