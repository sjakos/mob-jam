# Group media

## Scope

Compare direct WebRTC mesh and an optional self-hosted LiveKit selective forwarding unit (SFU) for three interactive participants. Unattended replicas are a separate concern. The topology counts below are derived from the stated assumptions, not measured performance.

## Direct mesh

With one peer connection per pair, three participants have three pairwise connections. Each participant can send one screen track to two peers and receive one from each of them. For a stream of rate R sent separately to each peer, each sender's media uplink is approximately 2R before protocol overhead. Actual encoder behavior, congestion control and bitrate can differ. WebRTC supplies peer connections and ICE APIs, while signaling is application-defined. Direct connectivity can fail across network boundaries, requiring TURN relay infrastructure. [WebRTC peer connections](https://webrtc.org/getting-started/peer-connections) · [TURN server](https://webrtc.org/getting-started/turn-server)

A mesh avoids a media-forwarding application server when peers connect directly. The application still needs signaling and a connectivity strategy. A relay can observe traffic metadata, and direct connections can expose network addresses to peers. The W3C specification provides an ICE transport policy for restricting candidates to relay candidates when required. [WebRTC specification](https://www.w3.org/TR/webrtc/#dom-rtcicetransportpolicy)

## Self-hosted LiveKit SFU

Each participant publishes to the SFU, which forwards tracks to subscribers. For one single-layer stream per participant at rate R and all three receiving both others, the idealized server ingress is 3R and egress is 6R. Each publisher sends R to the SFU in this model. Simulcast can add upstream layers, and actual rates and overhead vary. The server becomes a media-path dependency and incurs bandwidth and compute costs. [LiveKit SFU architecture](https://docs.livekit.io/reference/internals/livekit-sfu/) · [LiveKit benchmarking](https://docs.livekit.io/transport/self-hosting/benchmark/)

LiveKit automatically subscribes to permitted tracks by default. Disable auto-subscription to select tracks explicitly, or use adaptive stream for video based on rendered size and visibility. Unsubscribing or disabling a track stops its media delivery to that subscriber. Keep audio subscription policy separate from video visibility so hidden tiles do not silence speakers. [Track subscriptions](https://docs.livekit.io/transport/media/subscribe/)

## Privacy and operations

LiveKit offers optional end-to-end encryption for media and data. Its documentation states that signaling and API traffic remains readable by the server under TLS. The application must securely distribute keys and implement its desired key lifecycle. Without E2EE, treat the SFU as trusted for media content. With E2EE, the server still handles routing and sees metadata. Mesh likewise needs authenticated signaling and trustworthy peer identity handling. [LiveKit encryption overview](https://docs.livekit.io/transport/encryption/) · [LiveKit encryption setup](https://docs.livekit.io/transport/encryption/start/) · [WebRTC peer connections](https://webrtc.org/getting-started/peer-connections)

A self-hosted deployment needs a reachable server, DNS and trusted TLS for secure deployment, firewall configuration, and connectivity fallback planning. LiveKit documents UDP media ports or UDP multiplexing, ICE/TCP and optional TURN/TLS. Operators own updates, certificates, monitoring and capacity planning. LiveKit documents that each self-hosted room must fit on one node. A mesh still needs signaling and usually TURN for restrictive networks, with corresponding operating responsibilities. [LiveKit deployment](https://docs.livekit.io/transport/self-hosting/deployment/) · [Ports and firewall](https://docs.livekit.io/transport/self-hosting/ports-firewall/) · [LiveKit SFU architecture](https://docs.livekit.io/reference/internals/livekit-sfu/) · [WebRTC TURN](https://webrtc.org/getting-started/turn-server)

## Three-browser measurement · mob-39u.11

Keep direct mode for two people. For a larger room where everyone watches both other presenters, the SFU reduced sender duplication in this experiment. For a single visible subscription per viewer the two paths had similar client payload rates. A server deployment would add a trust boundary and operational cost. Keep it optional until a real multi-device walkthrough shows that upstream bandwidth is limiting collaboration.

Each row shows the mean across three Chromium profiles in one local test run. Rates are video RTP payload kilobits per second from browser stats, rounded to the nearest whole number. The server's network traffic was not measured directly.

| Transport | Remote feeds per person | Outgoing video tracks per person | Upload kb/s | Download kb/s |
| --- | ---: | ---: | ---: | ---: |
| LiveKit | 2 | 1 | 44 | 88 |
| LiveKit | 1 | 1 | 41 | 41 |
| LiveKit restored | 2 | 1 | 33 | 66 |
| Mesh | 2 | 2 | 91 | 91 |
| Mesh | 1 | 1 | 43 | 43 |
| Mesh restored | 2 | 2 | 74 | 75 |

All three participants published an animated 640 × 360 canvas at 12 fps using VP8 and a 350 kb/s ceiling per encoding. The harness waits two seconds for each phase, then samples four seconds. It checks active streams by advancing frame counters. Each active encoding produced 48 frames per window in this run. With one feed selected, A watches B, B watches C and C watches A. LiveKit changes subscriptions while the mesh explicitly detaches unused senders. Both restored two incoming tracks per viewer.

The simple moving rectangle compresses well. Actual application screens, packet loss, network latency, CPU usage, encryption overhead and TURN costs need separate measurement. A single machine and short windows cannot establish general bandwidth targets. The experiment keeps audio, notebook data, agent credentials and real screens out of the media path. It does not implement group admission, persistence or an unattended replica (mob-w8y).

### Reproduce

Use Node 24, the root project dependencies and the [LiveKit 1.14.1 server release](https://github.com/livekit/livekit/releases/tag/v1.14.1). Verify the downloaded archive against the release digest. Run from the project root with local TCP and UDP available. The test starts its own temporary server with random credentials. Keep ports 17880–17882 free.

```sh
npm ci
npm ci --prefix scripts/group-media --ignore-scripts
LIVEKIT_SERVER=/absolute/path/to/livekit-server npm test --prefix scripts/group-media
```

The isolated package pins both SDKs. The main app now also bundles a lazy-loaded LiveKit client for [optional group rooms](../livekit-rooms.md). Direct mode needs no hosted service. Each output line gives the per-seat upload, download, active outgoing and incoming streams, and encoded frame totals. Compare stream counts and repeat the run to see bitrate variation.
