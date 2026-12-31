# Workspace deployment and recovery

Workspace is an optional, single-process service with a local SQLite database. See [Workspace sign-in](workspace-sign-in.md) for the user flows and API operations. Local runs independently and needs no Workspace account or service.

## Fresh deployment

Use Node.js 24 and Git. From a clean checkout run `npm ci` and `npm run build`. Provision a service account and a private, persistent database directory writable by that account. Restrict access to the database, its WAL and backups. Register a confidential OIDC web client with authorization code and PKCE and the exact callback `https://workspace.example.org/auth/callback`. Configure the issuer and client in the service's secret manager or protected environment.

Set the following on the Workspace service, substituting the deployment values.

```sh
export MOB_WORKSPACE_URL=https://workspace.example.org
export MOB_WORKSPACE_PORT=5190
export MOB_WORKSPACE_DB=/var/lib/mob-workspace/workspace.sqlite
export MOB_OIDC_ISSUER=https://identity.example.org
export MOB_OIDC_CLIENT_ID=your-client-id
# Supply MOB_OIDC_CLIENT_SECRET through the service secret manager.
npm run workspace
```

Terminate TLS at a reverse proxy and forward to `127.0.0.1:5190` with the original public Host header. Keep the Workspace hostname separate from Local, even on different ports. Do not expose the loopback listener. Suppress callback query strings and credentials in proxy and application logs. Do not enable `MOB_WORKSPACE_TEST_LOOPBACK` in production. Run one Workspace process for this database. The startup message is the configured origin. Startup failure checks the database, origin and provider configuration.

Sign in through the public URL, create a test workspace, invite a test member and verify role restrictions. Open a managed room and verify admission and notes with separate accounts. For LiveKit, set `MOB_WORKSPACE_LIVEKIT_URL` to a bare WSS origin and supply `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` securely. Verify microphone and screen access with two participants. Direct WebRTC requires reachable peers and has no server-controlled media path. LiveKit reconnection can briefly precede a revocation sweep, normally every two seconds while services are reachable.

To link a Local host to Workspace, set `MOB_WORKSPACE_URL` on that host and run `npm run facilitate`. Set `MOB_WORKSPACE_AGENT=1` only when enabling the participant-approved Workspace agent connector. Each participant retains control of their own gateway and workers. Local can still run with neither variable during a Workspace or identity-provider outage.

## Upgrade and migration

1. Record the deployed revision and configuration references. Stop the service and take a verified backup before starting a new revision.
2. Install dependencies and build the new revision in a separate release directory. Start it against the existing database only after checking the backup.
3. The store initializes an empty database transactionally at SQLite `user_version=1`. It rejects versions above 1. Other Workspace tables are created on startup if absent. There is no standalone migration command or automatic downgrade. Test the new revision on a restored copy first.
4. Verify sign-in, memberships, SSO policy, room admission and existing notes. Restarting invalidates browser sessions. If verification fails, stop the service, preserve the failed database for investigation and restore the pre-upgrade backup with the prior revision. Account for any writes after the backup before rollback.

## Consistent backup and restore

With the SQLite CLI installed, use its online backup facility. The service can remain running during a backup. Use a private backup directory on protected storage and a new destination file for each backup. The paths below are examples.

```sh
umask 077
sqlite3 /var/lib/mob-workspace/workspace.sqlite \
  ".backup '/secure-backups/workspace-20261228.sqlite'"
sqlite3 /secure-backups/workspace-20261228.sqlite 'PRAGMA integrity_check;'
sqlite3 /secure-backups/workspace-20261228.sqlite 'PRAGMA foreign_key_check;'
```

Require `ok` for integrity and no rows for foreign keys. Encrypt backups, restrict access and test restores regularly. A plain copy of the live main file can omit committed WAL transactions.

For restore, stop Workspace and verify no process holds the database. Preserve the current database and any `-wal` and `-shm` files together in a protected incident directory. Restore the verified backup to the configured path with the service account as owner and restrictive permissions. Do not leave old WAL or SHM files beside the restored file. Run the checks above on the restored database, start the matching release, and verify sign-in, membership, policy and notes. Review changes since the backup, especially removals and revocations, before reopening access.

## Sessions and administrator recovery

Browser sessions are in memory, expire after eight hours and disappear on restart. Sign-out clears the current browser session. Restarting the single Workspace process invalidates all its sessions and pending login flows. The internal auth object supports principal revocation, but there is no public per-principal session-revocation endpoint. Disable or remove a member to deny workspace access and restart to invalidate their browser session when needed. Revoke guest sessions and outstanding guest invitations through the owner operations in [Workspace sign-in](workspace-sign-in.md). Check active room leases and LiveKit removal, and account for previously disclosed copies.

Keep a second trusted owner where practical. An owner can invite a replacement, then transfer ownership to an active member using `POST /api/workspaces/<id>/transfer` with `principalId`. The transferring owner becomes an editor. The last owner cannot be removed or demoted without another owner. If all owners lose access, restore their identity-provider access first. Check the configured issuer, tenant claim and subject continuity. There is no supported unauthenticated administrator reset. Escalate to the service and identity-provider operators for controlled recovery from a verified backup if access cannot be restored. Review membership and audit records afterward.

## Key and credential rotation

Rotate the OIDC client secret at the provider, update the service secret and restart Workspace. Verify a fresh login before retiring the old secret when overlapping credentials are supported. Provider signing keys are validated via OIDC discovery and JWKS; test a provider rotation with overlapping public keys and a fresh login. Do not pin a token or copy a private signing key into the application.

For LiveKit, provision replacement signing credentials at the media service, update both Workspace variables and restart. Verify joining and revocation, then retire old credentials according to the media provider's procedures. Existing tokens may remain valid until expiry or provider revocation. For suspected compromise, revoke affected credentials promptly, invalidate sessions, check media access and review provider logs. Do not record secrets or tokens in tickets.

## Audit, retention and incident response

Owners can inspect SSO audit and recent membership and room activity from the Workspace home. The owner-only `POST /api/workspaces/<id>/sso/audit` returns policy and enrollment events. `POST /api/workspaces/<id>/admin/overview` includes the latest 100 membership and room activity records. Use authenticated same-origin browser requests with empty JSON objects. The activity records store actions, timestamps and applicable opaque IDs. Policy staging, enforcement, rollback and principal disable/enable are recorded in the SSO audit. Workspace document operations retain revision data and actor references.

Define retention periods with the data owner for audit records, backups and proxy/provider logs. Audit retention is operator-managed. Consult incident evidence requirements before removing old records. Keep the latest staged policy’s audit event while that policy is staged. Policy enforcement uses it to confirm who initiated the stage. Preserve required evidence under access controls, test retention changes on a copy and preserve referential integrity. Avoid logging callback queries, invitation codes, cookies, note contents and credentials.

For an incident, restrict ingress if needed, preserve logs and a consistent database backup, and record UTC timestamps and affected workspace IDs. Disable affected members or revoke guest grants, terminate sessions by restarting, and rotate compromised credentials. Check current SSO policy and use the owner rollback operation if a staged policy was enforced incorrectly and a previous policy exists. Verify denial with an affected test session and confirm media removal. Restore service only after checking authorization and reviewing changes since the incident. Previously received content and external agent disclosures cannot be recalled.

## Enterprise SAML live gate

Workspace accepts OIDC, including an enterprise SAML broker exposing OIDC. Configure the broker to put the upstream tenant into a signed ID-token claim and set `MOB_OIDC_TENANT_CLAIM` to its name (default `tid`). Stage the exact configured issuer and tenant with `POST /api/workspaces/<id>/sso/stage`. JIT enrollment and guest access default to off. Enable JIT only with approved domains and signed `email_verified=true`; new members are viewers.

The owner who staged the policy must sign in through the staged tenant before calling `/sso/enforce`. Keep a recovery owner and test the rollback path before rollout. Verify a real SAML login through the broker, signed tenant and verified-email mappings, wrong-tenant denial, invited member and guest policies, disable and rollback. Synthetic OIDC tests do not establish real SAML interoperability. Treat a live broker rehearsal as a release gate for that deployment. Directory synchronization is not implemented.

## Verification

Run `npm test`, `npm run build` and `node --test tests/browser/workspace.test.js`. These tests use synthetic identity infrastructure. The recovery test takes an online SQLite backup with committed WAL writes, checks integrity and foreign keys, and reopens the copy. It verifies rejection of a pre-restart session and recovery of owner access and policy rollback after fresh login. Repeat the restore through the target environment’s service account, proxy and backup tooling.
