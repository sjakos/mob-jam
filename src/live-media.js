import { gatewayHeaders } from './gateway-headers.js';
// Browser media transport for a server-owned GPT-Live session.
export async function connectLive({ token, muted = true, onEvent = () => {}, onEnd = () => {}, signal }) {
  const pc = new RTCPeerConnection();
  const audio = new Audio();
  audio.muted = muted;
  audio.autoplay = true;
  const tracks = new Set();
  const controller = new AbortController();
  let channel, startup;
  let closed = false;

  function finish(reason, notify = true) {
    if (closed) return;
    closed = true;
    clearTimeout(startup);
    controller.abort();
    signal?.removeEventListener('abort', abort);
    for (const track of tracks) {
      track.onended = null;
      track.stop();
    }
    tracks.clear();
    if (channel) {
      channel.onclose = null;
      channel.close();
    }
    pc.onconnectionstatechange = null;
    pc.ontrack = null;
    pc.close();
    audio.pause();
    audio.srcObject = null;
    if (notify) onEnd(reason);
  }

  function abort() {
    finish(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
  }

  function check() {
    if (closed) throw controller.signal.reason ?? new DOMException('Closed', 'AbortError');
  }

  function adopt(stream) {
    if (closed) {
      stream.getTracks().forEach(track => track.stop());
      check();
    }
    for (const track of stream.getTracks()) {
      tracks.add(track);
      track.onended = () => finish(new Error('Media sharing ended'));
    }
    return stream;
  }

  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();

  try {
    check();
    // Screen capture must be requested while the user activation is still fresh.
    const screen = adopt(await navigator.mediaDevices.getDisplayMedia({
      video: true, audio: false, selfBrowserSurface: 'exclude', monitorTypeSurfaces: 'exclude',
    }));
    if (screen.getVideoTracks()[0].getSettings().displaySurface === 'monitor') {
      throw new Error('Choose a tab or window');
    }
    const mic = adopt(await navigator.mediaDevices.getUserMedia({ audio: true, video: false }));
    check();
    pc.addTrack(mic.getAudioTracks()[0], mic);
    const videoTransceiver = pc.addTransceiver(screen.getVideoTracks()[0], { direction: 'sendonly', streams: [screen] });
    const codecs = globalThis.RTCRtpSender?.getCapabilities?.('video')?.codecs;
    if (videoTransceiver?.setCodecPreferences && codecs?.some(c => c.mimeType.toLowerCase() === 'video/h264')) {
      videoTransceiver.setCodecPreferences([
        ...codecs.filter(c => c.mimeType.toLowerCase() === 'video/h264'),
        ...codecs.filter(c => c.mimeType.toLowerCase() !== 'video/h264'),
      ]);
    }
    pc.ontrack = ({ track, streams }) => {
      if (track.kind !== 'audio') return;
      audio.srcObject = streams[0] ?? new MediaStream([track]);
      void audio.play().catch(() => {});
    };
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) {
        finish(new Error('WebRTC connection ' + pc.connectionState));
      }
    };
    channel = pc.createDataChannel('oai-events');
    channel.onmessage = ({ data }) => {
      let event;
      try { event = JSON.parse(data); }
      catch { return; }
      if (event?.type === 'session.started') clearTimeout(startup);
      if (event?.type) onEvent(event);
    };
    channel.onclose = () => finish(new Error('Live event channel closed'));
    channel.onerror = () => finish(new Error('Live event channel failed'));

    const offer = await pc.createOffer();
    check();
    await pc.setLocalDescription(offer);
    check();
    if (pc.iceGatheringState !== 'complete') {
      await new Promise((resolve, reject) => {
        const done = () => {
          if (pc.iceGatheringState === 'complete') {
            cleanup();
            resolve();
          }
        };
        const cancelled = () => {
          cleanup();
          reject(controller.signal.reason);
        };
        const timer = setTimeout(() => {
          cleanup();
          reject(new Error('ICE gathering timed out'));
        }, 15000);
        function cleanup() {
          clearTimeout(timer);
          pc.removeEventListener('icegatheringstatechange', done);
          controller.signal.removeEventListener('abort', cancelled);
        }
        pc.addEventListener('icegatheringstatechange', done);
        controller.signal.addEventListener('abort', cancelled, { once: true });
        if (controller.signal.aborted) cancelled();
        else done();
      });
    }
    check();
    const response = await fetch('/live', {
      method: 'POST',
      headers: gatewayHeaders(token, 'application/sdp'),
      body: pc.localDescription.sdp,
      signal: controller.signal,
    });
    if (!response.ok) throw new Error('Live connection failed (' + response.status + ')');
    const sdp = await response.text();
    check();
    startup = setTimeout(() => finish(new Error('Live startup timed out')), 20000);
    await pc.setRemoteDescription({ type: 'answer', sdp });
    check();
    return {
      setMuted(value) { audio.muted = value; },
      send(event) {
        if (closed || channel.readyState !== 'open') throw new Error('Live event channel is not open');
        channel.send(JSON.stringify(event));
      },
      close() { finish(undefined, false); },
    };
  } catch (error) {
    finish(error, false);
    throw error;
  }
}
