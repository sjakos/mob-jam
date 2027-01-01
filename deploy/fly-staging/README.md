# Mob Workspace staging on Fly.io

The deployment serves `https://staging.mobmode.dev` from one Fly Machine in Ashburn. A 1 GB Fly volume at `/data` holds the SQLite database. The image starts only with that mount present and runs Node as an unprivileged user. Workspace uses invitation-only social-pilot mode. Mob Local runs independently on the participant's machine.

## Budget

Use a dedicated [Fly prepaid Agent Plan](https://fly.io/changelog/introducing-the-agent-plan/) organization with a single $5 top-up and no card on file at Fly. Fly stops the Machine when credit reaches its reserve, currently at least $1. A 512 MiB shared Machine running all month in Ashburn and a 1 GB volume are about $3.84 before egress and other metered usage. Recheck the estimate before changing the region, size, storage, or runtime. A single volume persists across restarts and deployments. It stays on one host and does not provide failover.

The deploy script requires the prepaid plan, checks credit and app inventory, and never purchases credit. The card-backed Free plan can roll into usage billing. A human approves the initial Link payment from the Fly CLI. Keep automatic top-ups off. [Fly pricing](https://fly.io/pricing/) · [Fly billing command](https://docs.fly.io/flyctl/cmd/fly_billing_credits_buy)

## Apply

Use an authenticated Fly CLI. Set `FLY_ORG` to the actual staging organization slug from `fly billing show --json`. Set `FLYCTL` if the CLI is outside PATH.

Load `MOB_OIDC_ISSUER`, `MOB_OIDC_CLIENT_ID`, and `MOB_OIDC_CLIENT_SECRET` from the staging secret store. The exact callback is already registered in WorkOS. The deploy script pipes credentials into Fly runtime secrets. The container build context excludes credentials and local project data.

Use an active Cloudflare DNS zone for `mobmode.dev`. Set `CF_CLI` to the path of an authenticated Cloudflare CLI, or export `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ZONE_ID` for a token scoped to Zone Read and DNS Write on that zone. Before an initial move from Namecheap DNS, inventory and preserve the existing records. An authenticated registrar API is required to automate the delegation change.

From the repository root, review the plan, then apply.

```sh
node deploy/fly-staging/apply.mjs
node deploy/fly-staging/apply.mjs --apply
```

Apply creates or reuses the staging app, deploys one Machine, registers the custom hostname, and applies the DNS-only CNAME and ownership TXT records returned by Fly. It rejects conflicting DNS records. It checks public HTTPS and the outgoing authorization redirect. If DNS or certificate issuance is still pending, run `fly certs check staging.mobmode.dev -a mobmode-staging` before continuing. [Cloudflare zone setup](https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/) · [Fly custom-domain setup](https://docs.fly.io/networking/custom-domain)

Once the Mob Mode sign-in page is live on staging, provision the apex and `www` on the same Machine.

```sh
node deploy/fly-staging/apply.mjs --apply-web-aliases
```

The command registers Fly certificates and replaces the expected Namecheap web parking records with Fly routing records. Mail records are preserved. Both HTTPS aliases redirect to the canonical Workspace home at `staging.mobmode.dev`. The WorkOS callback and session cookie stay on the canonical host. Verify all three addresses in a fresh browser once DNS and certificates have refreshed.

## Closed pilot approvals

The hosted landing collects requests by email. The deployment requires operator approval and a verified WorkOS email before it creates a Mob account. The first approved sign-in binds the request to the exact OIDC issuer and subject. Another subject with the same email needs separate operator review. Revoking an approval invalidates its Mob sessions on the next request. Workspace membership still requires an invitation.

Use the Fly console with operator access. Keep the waitlist output private.

```sh
fly ssh console -a mobmode-staging -C 'node /app/src/workspace-waitlist.js list'
fly ssh console -a mobmode-staging -C 'node /app/src/workspace-waitlist.js approve <request-id>'
fly ssh console -a mobmode-staging -C 'node /app/src/workspace-waitlist.js revoke <request-id>'
```

Tell approved users to sign in using the same verified email. The Mob approval gate also applies to identities that already exist in WorkOS. WorkOS's own AuthKit waitlist is a separate environment setting that can gate registration at the broker. [WorkOS waitlist](https://workos.com/docs/authkit/waitlist)

## Optional PostHog analytics

Create a PostHog project, set `MOB_POSTHOG_REGION` to the project's `us` or `eu` region, and supply its project token as the Fly secret `MOB_POSTHOG_PROJECT_TOKEN`. Verify the `mob_landing_opened` and `mob_workspace_sign_in_started` events in the project's live event stream. Leave the token unset to disable capture.

These events count browser navigations on the public Workspace landing and successful sign-in starts. The server sends each event with a new anonymous ID and disables person processing and GeoIP. It sends no cookies, user IDs, forwarded IP addresses, URLs, or room data. Capture honors Global Privacy Control and Do Not Track and is capped at 30 events per minute per Machine. [PostHog capture API](https://posthog.com/docs/api/capture)

Additional hosted Workspace events record outcomes and room transport categories with anonymous IDs. Local gateway AI traces contain model, timing and outcome metadata. Browser analytics record explicit feature events when configured. Prompts, summaries, session replay, room content, and automatically captured exceptions are excluded.

Finish the [WorkOS staging verification](../../docs/workspace-identity-providers.md) with interactive provider sign-ins. Team SSO stays disabled until the expected organization and enterprise connection are verified for the same sign-in.
