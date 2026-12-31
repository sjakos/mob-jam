# Mob programming workspace

A local-first room where engineers and product teams design together while their own agents work in parallel. “Mob” is a working name and the Beads issue prefix.

The first experiment follows one requirement through a design session, two independent agent assignments, and a shared review. The team should be able to reopen a generated view after its authoring agent leaves. The runnable prototype and its verification steps are below.

See the [Mob design system](docs/design-system.md) for room layout, visual tokens and interaction standards.

## Start a session

Install Git and download the archive for your operating system and CPU from the [Beads 1.4.2 release](https://github.com/gastownhall/beads/releases/tag/v1.4.2). Verify the archive against the release checksums, extract it and put the `bd` executable on your PATH. On Linux or macOS, if `~/.local/bin` is on your PATH, run `mkdir -p ~/.local/bin && install -m 755 bd ~/.local/bin/bd` in the extracted directory. The embedded Dolt engine runs locally without a database server.

On a fresh clone, run these commands from the project root in a POSIX shell.

```sh
bd version  # native remote tested with 1.3.0
chmod 700 .beads
GIT_DEFAULT_HASH=sha256 bd bootstrap --yes
git config --local core.hooksPath .beads/hooks
```

Each session starts with the project context and available work.

```sh
bd prime
bd show mob-nco
bd ready --parent mob-nco --exclude-type epic
```

The [research notes](docs/research.md) explain the candidate technologies. Use [AGENTS.md](AGENTS.md) for claims, dependencies, project memory and handoff.

For optional team sign-in and membership administration, see [Workspace sign-in](docs/workspace-sign-in.md). The Local session above needs no Workspace service.

For hosting Workspace, see [deployment and recovery](docs/workspace-deployment.md), [release verification](docs/workspace-release-verification.md), and the [identity provider pilot](docs/workspace-identity-providers.md).

## Sync the project and Beads

[Mob Jam](https://github.com/sjakos/mob-jam) uses SHA-256 Git objects. Set `GIT_DEFAULT_HASH=sha256` on the first Beads operation that initializes a Git remote cache. This lets the embedded Dolt client create a compatible repository. The source lives on `main`. Beads uses the same repository's separate `refs/dolt/data` ref. Leave the Dolt-managed `__dolt_remote_info__` branch intact.

Pull the plan before claiming work. Coordinate one writer per checkout. Review changes before publishing to the public repository.

```sh
GIT_DEFAULT_HASH=sha256 bd dolt pull
bd ready --exclude-type epic

# After updating and verifying issues
bd lint --status all
bd dep cycles
GIT_DEFAULT_HASH=sha256 bd dolt push
git push origin main
```

Keep credentials, private transcripts and personal notes out of issues, memories and source history. A fresh clone restores the native database with `bd bootstrap`. No JSONL export or import is required. If bootstrap cannot find remote history, check `git ls-remote origin refs/dolt/data` and access before creating any issues.

## Share a stage and work in parallel

Follow the [two-engineer stage rehearsal](docs/multiplexed-room.md) to share two windows, pin feedback, branch the discussion and send selected evidence to your own Hermes and Codex workers. Direct screen sharing and local worker dispatch work without a GPT-Live key.

For two people, `npm run facilitate` uses direct WebRTC with manual signaling. For larger mobs, [set up an optional LiveKit room](docs/livekit-rooms.md). Each participant uses a separate invitation, a local host and their own authenticated workers. The organizer alone needs the LiveKit signing credentials.

```sh
npm run group -- wss://your-livekit-host.example ux-review-01 alex
```

The [three-peer transport comparison](docs/spikes/group-media.md) covers selective subscriptions and hosting tradeoffs.

## Follow a presentation

Select a person to see their shared agent runs. On your own entry, opt in to sharing your current notebook topic. The activity rail separates ongoing work and failures from recent notes. Use **Pause following** to hold your place, **Jump to latest** to catch up, or open a result to inspect it without switching notebook topics. **Focus** hides the rail locally. Press **Escape** to return.

Use **Find** or **Ctrl+K** / **⌘K** outside editors to search shared activity and jump to people, topics and the notebook. Arrow keys move through results and Enter opens one. Dark theme is a local browser preference.

Run ownership is reported by the participant whose local gateway accepted a shared request. Reports are temporary and unverified. A name alone never establishes ownership. Older runs without a current report can appear under **Unassigned runs**. Private investigations stay outside the feed. See the [stage-first rehearsal](docs/stage-first-rehearsal.md) for a guided check.

## Track shared work

Label a notebook note **Action** to create a shared task. Open **Tasks** beside the stage to accept the action, choose an owner, track blockers, link findings or review the outcome. Use **Track action** to convert a legacy Action note. An away owner stays recorded by their session ID. Choose a current participant explicitly when handing off work.

Task details link to the source note and its agent attempts. **Ask agent** opens the local review dialog. Send the selected context there to start a run. An agent result leaves task resolution to the room. Parked tasks can return to the queue. For follow-up to resolved work, add a linked Action note. Concurrent edits may require reconciliation before work can continue.

### Optional Beads promotion

Point your local host at a trusted, existing project with a native embedded Dolt Beads database. Set `MOB_BEADS_PROJECT` to its absolute project directory and `MOB_BEADS_PREFIX` to its issue prefix before starting Mob. Optionally set `MOB_BEADS_NAME` for the destination label and `MOB_BEADS_VISIBILITY` to `public`, `private` or `unknown`. The visibility label comes from the host operator. If uncertain, review the text as public.

Connect your local gateway and choose **Promote to Beads** on a shared task. Enter a title, description and acceptance criteria cleared for that project. Add existing destination issue IDs only if you want those dependencies. **Preview** shows the exact fields. **Create issue** writes to the configured local database and displays the issue ID. Task text and private material stay out of the form unless you explicitly enter them. Remote publication is handled through your project's normal Beads workflow.

An expired or consumed preview requires a fresh review. If a response is interrupted, preview the same fields again. The connector checks for the original issue before attempting creation. The browser rehearsal uses a disposable database and can be run with `TEST_BEADS=1 node --test tests/browser/beads-promotion.test.js` after building.

## Room voice

Connect a pair over direct WebRTC or join a [LiveKit room](docs/livekit-rooms.md). On **Stage**, choose **Join voice** and allow microphone access. Use headphones. **Mute** keeps you listening and **Leave voice** releases the microphone. The call works without an API key.

To [invite the ambient facilitator](docs/facilitator.md#room-conversations), one host requests consent. Everyone in the room must agree before the host can start. Anyone can stop facilitation while keeping the call open.

## Ambient facilitation

Open the **Suggestion inbox** below the stage in `npm run facilitate`. Try “Document the invitation retry policy” or “What if we tried a second confirmation?” The inbox works with typed cues and optional live human captions. [Review the privacy and assignment flow](docs/facilitator.md#ambient-suggestions).

### Hand off an agent proposal

In a connected room, use **Check text** in the Suggestion inbox with a request such as “Sam, ask your Codex to explore alternatives.” Review the text and choose the intended recipient before sending. A unique explicit name can suggest a recipient. Mixed captions and first-person language leave the speaker unknown.

Only the selected participant receives the private proposal. They can edit, decline or add the request as a shared Action and review their own agents. **Send selection** runs the chosen worker through their own local gateway. Requests expire after two minutes and pending approvals end when the session is interrupted.

## Facilitate a walkthrough

Run `npm run build` and `npm run facilitate` for the [opt-in GPT-Live facilitator](docs/facilitator.md). Review private drafts before publishing or requesting Hermes and Codex reviews. Set `OPENAI_API_KEY` on the host to send microphone and screen context to GPT-Live. Manual drafts work without it.

## Rehearse with two engineers

Use the [30-minute rehearsal guide](docs/rehearsal.md) and [blank scorecard](docs/rehearsal-record.md) for mob-nco.9. After building, A runs `npm run rehearse -- hermes` and B runs `npm run rehearse -- codex`. These commands connect real model-backed workers to the browser assignments. The standalone demo below uses fixture clients.

## Run the first engineering room

Requires Node.js 24 and Git. The prototype uses native DOM cards and Yjs with IndexedDB. BlockSuite is still a candidate; the first spike found package/version and license tradeoffs (see `docs/spikes/blocksuite.md`).

```sh
npm ci
npm run build
npm start
```

The host prints the browser URL, local MCP URL, a human bridge token, two agent tokens and the synthetic Git repository path. These are temporary local demo capabilities. Do not publish them or reuse them on a network. Open two separate browser profiles at the printed URL. The built application can also run without the host's agent bridge via `npm run dev`.

1. Edit the Design brief reference card. Its title/status also appears in the work list. Reload using the local app server; the browser stores its own replica in IndexedDB.
2. To connect two trusted peers directly, exchange the SDP offer and answer through the Peer connection panel. This uses no mandatory signaling service and needs reachable ICE candidates. This works between two Chromium profiles on WSL2 with UDP available.
3. For the verified same-device demo, enter the printed human bridge token in each browser's Local agent gateway panel and connect. Disconnect, edit different fields in each profile, reconnect and see changes converge. This optional loopback bridge is an in-memory replica and is not a hosted content service.
4. Assign different objects to Agent Alpha and Agent Beta. Wait for the assignment to replicate to the bridge, then run the two independent fixture clients from separate terminals. Substitute printed values, and pass the same printed synthetic repo path for both:

```sh
MOB_FIXTURE_REPO=/path/from/host node src/agent-client.js http://127.0.0.1:MCP_PORT/mcp ALPHA_TOKEN agent-alpha
MOB_FIXTURE_REPO=/path/from/host node src/agent-client.js http://127.0.0.1:MCP_PORT/mcp BETA_TOKEN agent-beta
```

The clients use real MCP calls, separate temporary Git worktrees and actual deterministic tests. Each publishes its own diff, test report and a persistent scoped work-list view. An agent's own repo and model remain separate in the intended architecture; these demo agents never use inference. Tokens are visible to local processes when given as command arguments; production adapters need secure credential handling.

### Verification

```sh
npm test
npm run build
npm run test:browser
# On a host with functional network-interface discovery and WebRTC:
TEST_WEBRTC=1 npm run test:browser
```

The browser suite uses a configured Playwright Chromium, or the npm Chromium fallback on Linux (`CHROMIUM_PATH` may override). It verifies edits through multiple views, separate browser profiles, reconciliation after disconnect, results from independent agent clients, and offline room reload while serving the app locally. The default path verifies the same-host bridge. Direct WebRTC passed separately on WSL2; see `docs/spikes/network.md`.

### Prototype boundaries

Only a single synthetic room and two seeded human/agent pairs are supported. A trusted human replica can edit the entire shared document. Agent access is scoped through the gateway; no remote raw CRDT access is granted to agents. Peer identity and admission, internet NAT/relay behavior, multi-room isolation, secure token lifecycle, persistent worker supervision and per-assignment cancellation, offline app asset caching, A2UI interoperability, and the live human rehearsal are follow-up work. The localhost server should not be exposed publicly.

### Installed harness checks

Run `npm run test:hermes` with Hermes Agent 0.21.2 installed. The default checkout is `~/.hermes/hermes-agent` with Python at `venv/bin/python`. Override with `HERMES_AGENT_DIR` and `HERMES_PYTHON` if needed. A disposable Hermes home registers the installed MCP tools against a fresh loopback room. The test checks one visible assignment, a scoped work-list, an attributed report and the unchanged second assignment. It uses no model inference. The portable fixture checks in `npm test` run without Hermes.

For a separate opt-in model test, `npm run test:live` launches Hermes and Codex concurrently in detached synthetic Git worktrees. It sends synthetic context to the configured providers and may consume inference credits. It requires both CLIs on PATH, Codex login and profile-compatible Hermes provider authentication. Each process receives its own temporary MCP capability. The runner checks both reports in the room and discards the temporary profile and worktrees. This test is outside the default suite.

The authenticated WSL2 run passed with both model-backed CLIs. `npm run test:mixed` uses the Hermes MCP adapter and model-backed Codex instead. Both checks wait up to 20 seconds at the running step for the second worker, then verify overlapping assignment states and both artifacts. Codex uses `gpt-6-luna` and preapproves only the synthetic server’s list, context and report tools.

### Live worker lifecycle

Run `npm run test:lifecycle` on WSL or Linux with the same logins. This opt-in check makes two rounds of real model calls and may consume inference credits. Each round has a 90-second worker deadline.

1. A local room subscription starts each CLI when its assignment appears. Both workers must report running through MCP.
2. The runner revokes one agent, kills its dedicated process group and checks that the gateway rejects its token with HTTP 403.
3. The other worker receives a temporary MCP error on its first `agent_context` call. It must retry and submit the only completed review. The second round reverses the roles.

This verifies the local test supervisor. The browser host does not launch background workers. Revocation affects every active assignment for that agent, and stopping the local process does not establish whether a provider stopped billing an in-flight request.

## License

Mob is available under the [MIT License](LICENSE). The bundled Matt Pocock skills retain [their own MIT notice](.agents/LICENSE-mattpocock-skills.txt).
