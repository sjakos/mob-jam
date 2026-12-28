import * as Y from 'yjs';

// Manual signaling: only the explicitly chosen peer receives the SDP. No signaling service or STUN by default.
export function createPeer(doc, onStatus = () => {}) {
  const pc = new RTCPeerConnection({ iceServers: [] });
  let channel, closed = false, updating = false;
  const MAX = 12000;
  let sequence = 0;
  const pending = new Map();
  const send = (bytes) => {
    if (channel?.readyState !== 'open') return;
    const id = ++sequence;
    for (let start = 0; start < bytes.length; start += MAX) {
      const chunk = bytes.subarray(start, start + MAX);
      channel.send(JSON.stringify({ id, end: start + MAX >= bytes.length, bytes: Array.from(chunk) }));
    }
  };
  const handleUpdate = (update) => { if (!updating) send(update); };
  doc.on('update', handleUpdate);
  function setup(dc) {
    channel = dc;
    dc.onopen = () => { onStatus('Connected'); send(Y.encodeStateAsUpdate(doc)); };
    dc.onclose = () => onStatus('Disconnected');
    dc.onerror = () => onStatus('Connection error');
    dc.onmessage = ({ data }) => {
      try {
        const m = JSON.parse(data);
        if (!Array.isArray(m.bytes) || m.bytes.length > MAX || !Number.isSafeInteger(m.id) || typeof m.end !== 'boolean') throw new Error('Invalid chunk');
        const parts = pending.get(m.id) || [];
        if (pending.size > 4 || parts.length >= 512) throw new Error('Peer update too large');
        parts.push(Uint8Array.from(m.bytes)); pending.set(m.id, parts);
        if (m.end) {
          pending.delete(m.id);
          const merged = new Uint8Array(parts.reduce((s,p) => s+p.length,0));
          let offset = 0; for (const p of parts) { merged.set(p,offset); offset += p.length; }
          updating = true;
          try { Y.applyUpdate(doc,merged,'peer'); } finally { updating = false; }
        }
      } catch { updating = false; onStatus('Invalid peer update'); close(); }
    };
  }
  pc.ondatachannel = e => setup(e.channel);
  pc.onconnectionstatechange = () => {
    if (['failed','closed','disconnected'].includes(pc.connectionState)) onStatus('Disconnected');
  };
  async function gather() {
    if (pc.iceGatheringState === 'complete') return;
    await new Promise((resolve,reject) => {
      const end = () => { clearTimeout(timer); pc.removeEventListener('icegatheringstatechange', check); resolve(); };
      const check = () => { if (pc.iceGatheringState === 'complete') end(); };
      const timer = setTimeout(() => { pc.removeEventListener('icegatheringstatechange', check); reject(new Error('ICE gathering timed out')); }, 12000);
      pc.addEventListener('icegatheringstatechange',check);
    });
  }
  async function signal(local) { await pc.setLocalDescription(local); await gather(); return JSON.stringify(pc.localDescription); }
  function read(value,type) { const s = JSON.parse(value); if(s.type !== type || typeof s.sdp !== 'string') throw new Error('Invalid ' + type); return s; }
  function close() { if(closed) return; closed=true; doc.off('update',handleUpdate); pc.close(); pending.clear(); onStatus('Disconnected'); }
  return {
    async offer() { setup(pc.createDataChannel('mob-room', {ordered:true})); onStatus('Waiting for answer'); return signal(await pc.createOffer()); },
    async answer(offer) { await pc.setRemoteDescription(read(offer,'offer')); onStatus('Waiting for peer'); return signal(await pc.createAnswer()); },
    async accept(answer) { await pc.setRemoteDescription(read(answer,'answer')); },
    close
  };
}
