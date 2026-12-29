import { gatewayHeaders } from './gateway-headers.js';
import * as Y from 'yjs';

// Optional localhost bridge to a participant's own MCP gateway. Full room access is for a trusted human replica only.
export function connectBridge(doc, {url, token, onStatus = () => {}}) {
  const target = new URL('/sync',url);
  if (!['127.0.0.1','localhost','[::1]'].includes(target.hostname) || target.protocol !== 'http:') throw Error('Only a localhost HTTP bridge is supported');
  let stopped = false, timer;
  const controller = new AbortController();
  function base64(bytes) { let str = ''; for(let i=0;i<bytes.length;i+=8192) str+=String.fromCharCode(...bytes.subarray(i,i+8192)); return btoa(str); }
  const decode = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
  const pending = [];
  let initialized = false, revision;
  const record = (update, origin) => { if (origin !== 'bridge') pending.push(update); };
  doc.on('update', record);
  async function post(data) {
    const result = await fetch(target, {method:'POST', headers: gatewayHeaders(token), body:JSON.stringify(data), signal:controller.signal});
    if (!result.ok) throw Error('Bridge refused connection ('+result.status+')');
    return result.json();
  }
  async function upload(update) {
    // Base64 and JSON must fit the host's 2 MB request limit.
    const size = 750_000;
    if (update.length <= size) return post({update:base64(update), push:true});
    const id = crypto.randomUUID();
    for (let offset = 0, index = 0; offset < update.length; offset += size, index++) {
      await post({chunk:base64(update.subarray(offset, offset+size)), id, index, final:offset+size >= update.length});
    }
  }
  async function poll() {
    if(stopped) return;
    try {
      if (!initialized) {
        const hello = await post({vector:base64(Y.encodeStateVector(doc))});
        const missing = Y.encodeStateAsUpdate(doc, decode(hello.vector));
        await upload(missing);
        Y.applyUpdate(doc, decode(hello.update), 'bridge');
        revision = hello.revision;
        initialized = true;
      }
      const count = pending.length;
      if (count) {
        await upload(Y.mergeUpdates(pending.slice(0, count)));
        pending.splice(0, count);
      }
      const reply = await post({vector:base64(Y.encodeStateVector(doc)), revision});
      if (reply.update !== null) Y.applyUpdate(doc, decode(reply.update), 'bridge');
      revision = reply.revision;
      onStatus('Bridge connected');
    } catch(e) { initialized = false; if(!stopped) onStatus(e.message); }
    finally { if(!stopped) timer=setTimeout(poll,700); }
  }
  poll();
  return () => { stopped=true; doc.off('update', record); clearTimeout(timer); controller.abort(); onStatus('Bridge disconnected'); };
}
