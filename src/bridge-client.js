import * as Y from 'yjs';

// Optional localhost bridge to a participant's own MCP gateway. Full room access is for a trusted human replica only.
export function connectBridge(doc, {url, token, onStatus = () => {}}) {
  const target = new URL('/sync',url);
  if (!['127.0.0.1','localhost','[::1]'].includes(target.hostname) || target.protocol !== 'http:') throw Error('Only a localhost HTTP bridge is supported');
  let stopped = false, timer;
  const controller = new AbortController();
  function base64(bytes) { let str = ''; for(let i=0;i<bytes.length;i+=8192) str+=String.fromCharCode(...bytes.subarray(i,i+8192)); return btoa(str); }
  async function poll() {
    if(stopped) return;
    try {
      const result=await fetch(target,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({update:base64(Y.encodeStateAsUpdate(doc)),vector:base64(Y.encodeStateVector(doc))}),signal:controller.signal});
      if(!result.ok) throw Error('Bridge refused connection ('+result.status+')');
      const {update}=await result.json();
      Y.applyUpdate(doc, Uint8Array.from(atob(update),c=>c.charCodeAt(0)),'bridge');
      onStatus('Bridge connected');
    } catch(e) { if(!stopped) onStatus(e.message); }
    finally { if(!stopped) timer=setTimeout(poll,700); }
  }
  poll();
  return () => { stopped=true; clearTimeout(timer); controller.abort(); onStatus('Bridge disconnected'); };
}
