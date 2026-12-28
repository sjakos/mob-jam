# Direct peer transport evidence

`src/peer.js` exchanges an offer and answer manually, uses a WebRTC data channel, and transfers Yjs state and updates. The prototype uses no STUN/TURN or central signaling; it assumes a network where host candidates can reach each other and that the human explicitly trusts the peer. It is not a production admission or remote access policy.

The browser executable initially supplied by the executor was missing. Playwright CDN downloads returned HTTP 403. A pinned Chromium npm distribution is usable (via @sparticuz/chromium); browser tests pass when using the explicit localhost bridge. Its ICE gathering did not produce candidates in this environment. Node's `os.networkInterfaces()` independently fails with `uv_interface_addresses ... Unknown system error 1`, consistent with sandboxed network-interface enumeration. A second ICE probe using loopback flags completed gathering with no candidates. This distinguishes the executed bridge/browser test from the direct WebRTC test.

Run `TEST_WEBRTC=1 npm run test:browser` on a machine allowing interface discovery and UDP. It explicitly exercises offer/answer, disconnect, independent edits and reconnect before the agent gateway stage. Agent access is through scoped MCP; never hand it a human bridge token.

## WSL2 verification

The direct command passed in Chromium on WSL2 with interface discovery and UDP available. Two isolated browser contexts exchanged manual SDP, disconnected and merged different fields. For concurrent title edits, Yjs selected one complete value and both replicas retained that value and the edited description after independent reloads. The test accepts either title. There is no wall-clock ordering guarantee or conflict dialog.

The app waits for queued IndexedDB writes before displaying “Saved locally”. Wait for that indicator before reloading. The direct test connects only the first browser to the agent gateway after peer verification. The second browser receives live edits, both reports and both generated views through the data channel. This covers same-host connectivity. Separate devices, NAT traversal and relay behavior remain untested.
