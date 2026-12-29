// Playwright serializes this function into each Chromium page.
async function signal({ key, offer }) {
  const pc = new RTCPeerConnection({ iceServers: [] });
  window.groupMediaPeers[key] = pc;
  pc.addTrack(window.sampleTrack);
  const codecs = RTCRtpSender.getCapabilities('video').codecs.filter(c => c.mimeType === 'video/VP8');
  pc.getTransceivers()[0].setCodecPreferences(codecs);
  if (offer) await pc.setRemoteDescription(offer);
  await pc.setLocalDescription(offer ? await pc.createAnswer() : await pc.createOffer());
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('ICE gathering timed out')), 12000);
    const check = () => {
      if (pc.iceGatheringState !== 'complete') return;
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    };
    pc.addEventListener('icegatheringstatechange', check);
    check();
  });
  return pc.localDescription.toJSON();
}

// Direct, bidirectional WebRTC connections between each pair of pages.
export async function mesh(pages) {
  if (pages.length !== 3) throw new Error('Expected three pages');
  const pairs = [];
  const close = async () => {
    await Promise.all(pages.map(page => page.evaluate(() => {
      for (const pc of Object.values(window.groupMediaPeers ?? {})) pc.close();
      delete window.groupMediaPeers;
    })));
  };
  try {
    await Promise.all(pages.map(page => page.evaluate(() => { window.groupMediaPeers = {}; })));
    for (let a = 0; a < 3; a++) {
      for (let b = a + 1; b < 3; b++) {
        const key = `${a}-${b}`;
        pairs.push({ a, b, key });
        const offer = await pages[a].evaluate(signal, { key });
        const answer = await pages[b].evaluate(signal, { key, offer });
        await pages[a].evaluate(async ({ key, answer }) => {
          await window.groupMediaPeers[key].setRemoteDescription(answer);
        }, { key, answer });
      }
    }
    await Promise.all(pairs.flatMap(({ a, b, key }) => [a, b].map(index => pages[index].waitForFunction(async key => {
      const pc = window.groupMediaPeers[key];
      if (pc.connectionState !== 'connected') return false;
      const stats = await pc.getStats();
      return [...stats.values()].some(s => s.type === 'inbound-rtp' && s.kind === 'video' && s.framesReceived > 0);
    }, key, { timeout: 30000 }))));
    return {
      select: async enabled => {
        await Promise.all(pairs.flatMap(({ a, b, key }) => [a, b].map(from => {
          const to = from === a ? b : a;
          // Keep B→A, C→B and A→C when selecting the ring.
          const active = !enabled || (from + 2) % 3 === to;
          return pages[from].evaluate(async ({ key, active }) => {
            const sender = window.groupMediaPeers[key].getTransceivers()[0]?.sender;
            if (!sender) throw new Error('Video sender missing');
            await sender.replaceTrack(active ? window.sampleTrack : null);
            if (active) {
              const parameters = sender.getParameters();
              parameters.encodings[0].maxBitrate = 350000;
              parameters.encodings[0].maxFramerate = 12;
              await sender.setParameters(parameters);
            }
          }, { key, active });
        })));
      },
      close
    };
  } catch (error) {
    await close();
    throw error;
  }
}
