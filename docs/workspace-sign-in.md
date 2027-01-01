# Workspace sign-in

Mob Local opens without an account and continues to use direct pairing or organizer-issued LiveKit invitations. Each participant connects their own gateway and approves their own agent runs.

The hosted Workspace service has its own HTTPS origin and SQLite database. The browser home lists your workspaces and opens their rooms. Owners create rooms and manage membership and guest invitations under **Manage Workspace**. Use **Sign out** to end the current Workspace session.

## Collaborate in your browser

Open a room from your Workspace. Select **Join room**, then enable the microphone or share your screen when ready. The roster shows the participants currently admitted to the room. When multiple screens are available, choose one under **Watch screen**. **Focus stage** expands the presentation while keeping the notebook and any drafts mounted. Use Escape or **Restore notebook** to return.

Use the notebook to record questions, decisions and evidence. Tag a note with a topic, reply to another note, attach an HTTPS reference, or create an action linked to a note. Room authorization controls who can view and edit these records. Published notes, tasks and agent results live on the hosted service and are available when you rejoin.

For a guest, the owner can create a room invitation under **Manage Workspace**. Send the code privately. The recipient opens [Join a room](https://mobmode.dev/media), enters the invitation, and selects **Join room**. Room invitations grant scoped access to one room and retain the approval requirement for a full account. Enable editing explicitly when the guest needs to contribute to the notebook.

## Run with an identity provider

Register a confidential OpenID Connect web client using the Authorization Code flow with PKCE. Register the exact callback URL at your Workspace origin, such as `https://workspace.example.org/auth/callback`. Configure these values on the Workspace service.

| Variable | Value |
| --- | --- |
| `MOB_WORKSPACE_URL` | Public HTTPS origin with a hostname separate from Local |
| `MOB_WORKSPACE_PORT` | Loopback listener port, default 5190 |
| `MOB_WORKSPACE_DB` | SQLite database path in an operator-controlled directory |
| `MOB_OIDC_ISSUER` | Exact issuer in the provider discovery document |
| `MOB_OIDC_CLIENT_ID` | Registered client ID |
| `MOB_OIDC_CLIENT_SECRET` | Server-side client secret |

Run `npm run workspace` and route the configured HTTPS origin to the loopback listener. Keep the original Host header. Use a protected directory for the database and avoid recording sign-in callback query strings in proxy access logs. SQLite data survives restarts. Browser sessions expire after eight hours or on service restart. Sign-out ends the Mob session on that browser.

To expose an **Open Workspace** link from Mob Local, set `MOB_WORKSPACE_URL` on the Local host as well. Provide separate hostnames even when the services use different ports. Cookies are scoped by hostname. The hosted browser room is available directly at its HTTPS origin.

## Local verification

Run `node --test tests/workspace-store.test.js tests/workspace-auth.test.js` and `npm run build && node --test tests/browser/workspace.test.js`. These tests launch a synthetic identity provider on loopback. They cover PKCE, session expiry, logout, incorrect issuer, audience, state and nonce, replay and key rotation. No provider account or OpenAI API key is needed.

The HTTP test mode requires `MOB_WORKSPACE_TEST_LOOPBACK=1` and loopback endpoints. In the browser test, Local uses `localhost` and Workspace uses `127.0.0.1` to exercise the cookie boundary.

Membership mutations go through the Workspace service. Admin endpoints use an authenticated same-origin JSON POST to `/api/workspaces/<id>/invite`, `/revoke-invite`, `/role`, `/remove` or `/transfer`. Pass `role` to issue an invitation, with optional `targetId` for a specific principal. Revocation takes the original `token`. Role changes take `principalId` and `role`. Removal and transfer take `principalId`. Account linking stays internal until a browser flow can obtain fresh validated proof from both identities.

## Team policy and guest access

Workspace accepts an OIDC provider or an enterprise SAML broker that exposes OIDC. Configure the broker to map the upstream tenant into a signed ID-token claim. Set `MOB_OIDC_TENANT_CLAIM` on Workspace to select that claim. The default is `tid`. A broker with unverified or absent tenant claims cannot satisfy an enforced team policy. The integrated tests use a synthetic OIDC provider with two tenants. A real SAML assertion through a broker still needs verification.

Workspace owners use authenticated, same-origin JSON requests to manage team policy. The policy base path is `/api/workspaces/<workspaceId>/sso/`.

| Operation | JSON body |
| --- | --- |
| `stage` | `issuer`, `tenant`, `domains`, `jit`, `allowGuests` |
| `enforce`, `policy`, `audit`, `rollback` | Empty object |
| `disable` | `principalId`, `disabled` |

Staging retains the active policy. Activation requires the current owner to sign in through the staged issuer and tenant. Automatic enrollment is off by default. Enable it explicitly for approved domains with signed provider email verification. Automatically enrolled members start as viewers. Guests require a separate opt-in. Rollback and changes are audited. When a directory membership changes, remove or disable the Workspace membership and revoke the Workspace session when ending all access is appropriate. Directory synchronization is outside this implementation.

## Managed media rooms

Create a room with a same-origin JSON POST to `/api/workspaces/<workspaceId>/rooms` containing `name` and `transport` (`direct` or `livekit`). For LiveKit, set `MOB_WORKSPACE_LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` on the Workspace server. Use a bare WSS endpoint. HTTP and WS loopback are available in explicit test mode.

An owner can issue an invitation from the Workspace home or with `POST /api/workspaces/<workspaceId>/guests/invite` and `roomId` and `alias`. Share the token privately. The recipient opens **Join a managed media room** and enters the token. A signed-in member can follow the room link from their Workspace home. The single-use invite establishes a room-scoped guest cookie for rejoin. The grant can expose saved notes in that room. It grants no access to the membership list or other rooms. `guests/revoke` takes `sessionId`. `guests/revoke-invite` takes the unredeemed token.

For an explicitly approved guest conversion, an owner submits `sessionId`, `principalId`, `role` and an optional list of selected record IDs in `selection` to `guests/conversion`. The intended signed-in guest account redeems the resulting token at `POST /api/guests/convert`. Conversion revokes the guest grant and returns the approved references. Copying document contents is a later step.

Managed rooms carry microphone and screen media. Connect and explicitly enable each source. Workspace notes and tasks use the protected service described below. External agents connect via a scoped hosted MCP grant. Ambient facilitation remains a Local capability.

Direct rooms use server-mediated offer, answer and ICE exchange with a 20-second room lease. The shipped client checks the lease approximately once a second and closes media when its peer disappears or checks fail. Direct WebRTC has no server-controlled media path. Independently modified peers can retain a peer connection while both peers cooperate.

LiveKit join and refresh require current Workspace admission. Connector-issued tokens last 30 seconds and grant room-scoped audio and screen media. Revocation denies refresh and the service removes the active participant. It also checks active managed rooms against current leases. A self-hosted LiveKit server can allow a previously issued or provider-refreshed token to reconnect before the next sweep. Sweeps default to two seconds while Workspace and LiveKit are reachable. Treat the interval as a polling target. A hard reconnect prohibition needs enforcement at the media ingress. See the [LiveKit token and revocation reference](https://docs.livekit.io/frontends/reference/tokens-grants/).

## Protected notes and tasks

Once admitted, open **Shared notes and tasks** on the media page. Workspace authorizes each read and write against the current room lease, membership and policy. An invited guest sees only the room named in the grant. Guests with `participate` can read it. Include `edit` explicitly on an invitation to allow writing. A Workspace member’s role still controls writes.

Workspace stores revisions in SQLite. Changes are named operations with an expected revision and a retry ID. The server supplies authors and records acceptance from the assigned account or guest grant. A stale edit stays in the form so the participant can review the latest revision and retry. Local peer updates do not enter this store. On a temporary network interruption, unpublished text can be restored in the same tab after the same participant rejoins the same room. Signing out, closing the page or switching rooms clears the draft. The browser keeps no persistent Workspace notebook cache.

Historical guest records keep the original guest identity. Do not infer a Workspace author from a Local alias. To bring in older Local work, explicitly review the text and create a new Workspace record. Keep the original author or reference in the reviewed text where useful. New ownership and approval must use a current Workspace participant. Guest conversion returns approved record references for deliberate follow-up without moving authorship automatically. Previously received copies, screenshots and exports remain outside revocation control.

## Run an accepted action on your own agent

In a hosted room, assign a task to a signed-in participant. The assignee accepts it and opens **Review hosted agent connection**. The review shows the selected task and its linked note. Choose Hermes or Codex, grant access, then configure that external agent with the HTTPS endpoint and private bearer token. Agent processes run on the participant's own infrastructure.

The grant lasts five minutes and requires the participant's live session and room lease. The MCP tools let the agent read the approved task and linked note, and submit one result. The room shows that result on the originating task. Revoking access, leaving the room, or changing the approved task ends the grant. Keep the bearer token out of room chat, URLs and committed configuration.

An external Codex client can use a scoped MCP entry like the following. Set the environment variable privately on the machine where Codex runs.

```toml
[mcp_servers.mob_room]
url = "https://mobmode.dev/api/workspaces/<workspace-id>/rooms/<room-id>/mcp"
bearer_token_env_var = "MOB_ROOM_TOKEN"
enabled_tools = ["agent_context", "submit_result"]
```

For Hermes, configure the same URL in its `mcp_servers` settings and set the `Authorization` header to `Bearer ${MOB_ROOM_TOKEN}`. Use the actual endpoint from the connection review. Keep both agents restricted to the granted tools and treat the note as context for the approved task.

### Mob Local connector

On each participant’s Local host, set `MOB_WORKSPACE_URL` to the trusted Workspace origin and `MOB_WORKSPACE_AGENT=1`, then run `npm run facilitate` and connect the local gateway. Use separate hostnames for Workspace and Local. `MOB_WORKSPACE_TEST_LOOPBACK=1` also enables the Local connector to a literal loopback HTTP test origin.

Assign a task to a current participant. They accept it in Workspace, select **Review Local proposal**, review the action and reveal its one-time code. Paste it into **Workspace agent** under **Connect** on their Local host. Review the exact task, source text when linked, and room scope. Choose Hermes or Codex and select **Approve and run**. Keep the code private and use it within two minutes.

The connector rechecks the admitted owner, action and session before execution and while work runs. Leaving the room, signing out, losing authorization or changing the approved action stops further access and requests cancellation. Already disclosed provider context cannot be withdrawn. Results stay in the Local panel until the participant deliberately shares them. Workspace login and agent approval grant no Beads write permission. The independent Local promotion flow remains available for Local tasks.
