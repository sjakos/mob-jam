# Bring your own agents to a LiveKit room

Use **direct WebRTC** for two people with `npm run facilitate`. The direct flow still uses Offer, Answer and Accept and needs no media server. For a larger group, choose LiveKit when starting each participant's local host. The browser loads the LiveKit SDK on Join. No running room switches transport automatically.

## Organizer

Use a trusted LiveKit deployment with a reachable `wss://` endpoint. Keep the API key and signing secret on the organizer's machine. Set `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` in the organizer shell using your secret manager. The invite command reads those environment variables. It does not load a project file.

Install Node.js 24 and run `npm ci` at the project root. Choose a fresh room name for each session and a different identity for each person. Both take 1–64 letters, digits, underscores or hyphens.

```sh
npm run --silent group:invite -- ux-review-01 alex
npm run --silent group:invite -- ux-review-01 blair
npm run --silent group:invite -- ux-review-01 cam
```

Each command prints a different bearer token. Send each participant their own token privately with the endpoint, exact room name and identity. Keep tokens out of shared notes, URLs, source control and screen captures. These 30-minute invitations grant room join, data publication, microphone and screen video publishing and subscription. They carry no room administration permission. Expiry limits admission. To reconnect with an expired invite, request a new one. Reusing an identity may displace an existing connection.

## Each participant

Use a separate checkout or machine and a separate Chromium profile. Log in to the local Hermes and/or Codex CLI you intend to use. Viewing, taking notes and presenting work without a model login. No GPT-Live key is needed for group transport.

```sh
npm ci
npm run build
npm run group -- wss://your-livekit-host.example ux-review-01 alex
```

Replace the server and identity with your own. Open the loopback URL printed by your local host.

1. Check the room and identity above the stage. Paste only your own LiveKit invitation into **Join room**. The notebook, board and previously saved evidence for this room will synchronize with participants.
2. Under **Connect**, paste the **bridgeToken** from your own terminal into **Local agent gateway**. Click **Connect** and wait for **Bridge connected**. Nobody else needs this token. Joining a room and connecting a gateway are separate actions.
3. Use **Share screen** to publish one tab or window. Multiple people can present simultaneously. **Watch** selects one remote video at a time or no remote video. Your choice is local. Swap between your own and the selected screen using the thumbnail. Choose **Join voice** to talk and hear all joined speakers regardless of which screen you watch. Generate fresh invites if older ones only allow screen publishing. The LiveKit operator relays microphone audio. See [room consent](facilitator.md#room-conversations) before enabling AI.
4. Add notes, point or draw. Pin a question on the screen being watched. Only that presenter gets the frame approval controls. Saved frames are visible to the whole room. Explicitly opt in again to include a frame in a worker request.
5. Use **Ask agent** on a shared note. Review the text and select your own Hermes, Codex or both. Other participants can send their own requests concurrently. The activity list shows the requester and worker. **Private investigation** stays off the shared replica until you publish an edited excerpt. Keep that window off screen share.
6. **Leave room** stops screen sharing and the LiveKit connection. Local work, the bridge and previously approved jobs can continue. Rejoining the same room can publish the pending shared changes. Stop the local host when finished. If using the separate GPT-Live facilitator, use its own **Stop & clear** control to end that capture.

## What the group can see

Treat members and the LiveKit operator as trusted. This integration does not enable end-to-end encryption. Members can read, change and save the entire shared document, including shared agent results. Watch is a bandwidth choice, not an access restriction. Names on shared records are collaborative attribution, not a tamper-proof audit log.

The host runs only on loopback. It binds its gateway to the configured endpoint, room and identity. No room-wide model token or agent login is required. The group host creates an isolated MCP endpoint for each approved local assignment. Receiving a peer's assignment does not launch a local process. Chosen providers receive the approved context. Public research sends the separately entered public question.

Browser storage is separate for each server, room and identity on a given browser origin. Reusing these values can reconnect old notes. Group sync uses reliable chunked Yjs updates with a 32 MiB limit per reconstructed message. Late joiners need a connected replica containing the data. LiveKit is not a persistent notebook host. If every member leaves, a previous participant should reconnect their saved browser profile before a newcomer expects history.

## Local checks

For a local rehearsal, run your LiveKit server on loopback, then use the same room and distinct identities. For a second and third host on one machine, prefix the group command with `PORT=5174` and `PORT=5175`. Plain `ws://` is allowed only on loopback. Use separate browser profiles, and remember that hosts launched by one OS account may share CLI logins.

The automated test starts its own temporary LiveKit server on ports 17890–17892 with ephemeral signing credentials. It uses three Chromium profiles and three local gateways. The default uses real MCP clients with fixture answers. The second command uses authenticated workers and may incur charges.

```sh
npm run build
LIVEKIT_SERVER=/absolute/path/to/livekit-server npm run test:group
TEST_MOB_WORKERS=1 LIVEKIT_SERVER=/absolute/path/to/livekit-server npm run test:group
```

Tested with LiveKit server 1.14.1 on one Linux machine. The [three-peer benchmark](spikes/group-media.md) describes the comparison with mesh. Real networks, larger participant counts and human feedback remain separate checks.
