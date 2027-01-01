# Mob Workspace staging on Fly.io

The deployment serves `https://mobmode.dev` from one Fly Machine in Ashburn. A 1 GB Fly volume at `/data` holds the SQLite database. The image starts only with that mount present and runs Node as an unprivileged user. Workspace uses invitation-only social-pilot mode. Mob Local runs independently on the participant's machine.

## Budget

Use a dedicated [Fly prepaid Agent Plan](https://fly.io/changelog/introducing-the-agent-plan/) organization with a single $5 top-up and no card on file at Fly. Fly stops the Machine when credit reaches its reserve, currently at least $1. A 512 MiB shared Machine running all month in Ashburn and a 1 GB volume are about $3.84 before egress and other metered usage. Recheck the estimate before changing the region, size, storage, or runtime. A single volume persists across restarts and deployments. It stays on one host and does not provide failover.

The deploy script requires the prepaid plan, checks credit and app inventory, and never purchases credit. The card-backed Free plan can roll into usage billing. A human approves the initial Link payment from the Fly CLI. Keep automatic top-ups off. [Fly pricing](https://fly.io/pricing/) · [Fly billing command](https://docs.fly.io/flyctl/cmd/fly_billing_credits_buy)

## Apply

Use an authenticated Fly CLI. Set `FLY_ORG` to the actual staging organization slug from `fly billing show --json`. Set `FLYCTL` if the CLI is outside PATH.

Load `MOB_OIDC_ISSUER`, `MOB_OIDC_CLIENT_ID`, and `MOB_OIDC_CLIENT_SECRET` from the staging secret store. The deploy script pipes credentials into Fly runtime secrets. The container build context excludes credentials and local project data.

The WorkOS Connect client uses `https://mobmode.dev/auth/callback`. To reconcile registration, load `WORKOS_API_KEY` and `MOB_WORKOS_CONNECT_APP_ID` for that same client alongside `MOB_OIDC_CLIENT_ID`, then run `node deploy/fly-staging/workos-callback.mjs --register`. For the cutover from the old staging origin, keep the old callback until root HTTPS and sign-in pass, then run the same command with `--retire-staging`. Existing host-scoped sessions from staging require signing in again at the root. [WorkOS Connect applications API](https://workos.com/docs/reference/workos-connect/applications)

AuthKit invitation emails use the environment's default return URL. With the `mob-dev` API key loaded, run `node deploy/fly-staging/workos-callback.mjs --register-invitation-return` to keep that return URL on `https://mobmode.dev/`. After accepting a WorkOS invitation, start a Workspace sign-in from the Mob landing page to establish the Mob session. [WorkOS AuthKit redirect URI API](https://workos.com/docs/reference/authkit/redirect-uri)

Use an active Cloudflare DNS zone for `mobmode.dev`. Set `CF_CLI` to the path of an authenticated Cloudflare CLI, or export `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ZONE_ID` for a token scoped to Zone Read and DNS Write on that zone. Before an initial move from Namecheap DNS, inventory and preserve the existing records. An authenticated registrar API is required to automate the delegation change.

From the repository root, review the plan, then apply.

```sh
node deploy/fly-staging/apply.mjs
node deploy/fly-staging/apply.mjs --apply
```

Apply creates or reuses the Fly app, deploys one Machine, and reconciles all three custom hostnames and their DNS-only records. It rejects conflicting DNS records. It checks the public waitlist, the alias redirects, and the outgoing authorization redirect. If a certificate is still pending, run `fly certs check <hostname> -a mobmode-staging`. [Cloudflare zone setup](https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/) · [Fly custom-domain setup](https://docs.fly.io/networking/custom-domain)

Use the following command to reconcile the apex and `www` without deploying the Machine again.

```sh
node deploy/fly-staging/apply.mjs --apply-web-aliases
```

The command registers missing Fly certificates and replaces the expected Namecheap web parking records with Fly routing records. Mail records are preserved. `www.mobmode.dev` and `staging.mobmode.dev` redirect to `mobmode.dev`. Legacy media links retain room and workspace IDs. The WorkOS callback and session cookie stay on the primary host.

## Closed pilot approvals

The hosted landing collects requests by email. The deployment requires operator approval and a verified WorkOS email before it creates a Mob account. The first approved sign-in binds the request to the exact OIDC issuer and subject. Another subject with the same email needs separate operator review. Revoking an approval invalidates its Mob sessions on the next request. Workspace membership still requires an invitation.

Use the Fly console with operator access. Keep the waitlist output private.

```sh
fly ssh console -a mobmode-staging -C 'node /app/src/workspace-waitlist.js list'
fly ssh console -a mobmode-staging -C 'node /app/src/workspace-waitlist.js approve <request-id>'
fly ssh console -a mobmode-staging -C 'node /app/src/workspace-waitlist.js revoke <request-id>'
```

WorkOS AuthKit also has its environment waitlist enabled for `mob-dev`. It gates new WorkOS accounts. The Mob approval gate also applies to identities that already exist in WorkOS. Keep automatic domain enrollment off when adding future organizations or connections. [WorkOS waitlist](https://workos.com/docs/authkit/waitlist)

Use the Mob request list as the intake for approvals. After reviewing a request, approve it in Mob with the Fly command above. For a new WorkOS identity, add the same email to the broker waitlist if needed, then approve the matching entry. Use the `mob-dev` API key locally for these commands. Keep list output private.

```sh
node deploy/fly-staging/workos-waitlist.mjs list
printf '%s\n' "$APPROVED_EMAIL" | node deploy/fly-staging/workos-waitlist.mjs add
node deploy/fly-staging/workos-waitlist.mjs approve <entry-id>
```

WorkOS sends the invitation on approval. If the API reports `invitation_email_not_sent`, the entry is already approved. Use the WorkOS invitation resend flow instead of repeating the approval. Existing WorkOS users can select **Sign in here** on the AuthKit waitlist page and use the same verified email as their approved Mob request.

## Optional PostHog analytics

Create a PostHog project, set `MOB_POSTHOG_REGION` to the project's `us` or `eu` region, and supply its project token as the Fly secret `MOB_POSTHOG_PROJECT_TOKEN`. Verify the `mob_landing_opened` and `mob_workspace_sign_in_started` events in the project's live event stream. Leave the token unset to disable capture.

These events count browser navigations on the public Workspace landing and successful sign-in starts. The server sends each event with a new anonymous ID and disables person processing and GeoIP. It sends no cookies, user IDs, forwarded IP addresses, URLs, or room data. Capture honors Global Privacy Control and Do Not Track and is capped at 30 events per minute per Machine. [PostHog capture API](https://posthog.com/docs/api/capture)

Additional hosted Workspace events record outcomes and room transport categories with anonymous IDs. Local gateway AI traces contain model, timing and outcome metadata. Browser analytics record explicit feature events when configured. Prompts, summaries, session replay, room content, and automatically captured exceptions are excluded.

Finish the [WorkOS staging verification](../../docs/workspace-identity-providers.md) with interactive provider sign-ins. Team SSO stays disabled until the expected organization and enterprise connection are verified for the same sign-in.

## Hosted rooms and agents

The deployed Workspace opens rooms, presents live media, and stores the shared notebook. Owner-issued guest invitations are scoped to one room. Two-person rooms use direct WebRTC with the configured Cloudflare STUN endpoint. A supported direct path still depends on the participants’ networks. [Cloudflare STUN endpoint](https://developers.cloudflare.com/realtime/turn/)

Group rooms use a LiveKit server to forward voice and shared screens. Use either a [self-hosted LiveKit server](https://docs.livekit.io/transport/self-hosting/deployment/) or a [LiveKit Cloud project](https://docs.livekit.io/reference/api/projects/keys/). Supply its bare `wss://` endpoint as `MOB_WORKSPACE_LIVEKIT_URL` and its signing credentials as `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` through the Fly secret store. Mob issues short-lived room tokens to admitted participants. Participants only need a browser.

For self-hosting, the browsers must be able to reach the server's [media ports](https://docs.livekit.io/transport/self-hosting/ports-firewall/). On Fly, [public UDP requires a dedicated IPv4 address](https://fly.io/docs/networking/udp-and-tcp/). Include the address, compute and outbound media traffic in the [hosting estimate](https://fly.io/docs/about/pricing/) before allocating capacity.

Participant agents connect from external machines using the scoped HTTPS MCP connection from their accepted task. Fly runs the room service and MCP gateway. See the [hosted room workflow](../../docs/workspace-sign-in.md#collaborate-in-your-browser).
