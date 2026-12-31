# Workspace identity providers

WorkOS AuthKit is the first hosted broker candidate for Workspace. Start with GitHub, Google and Microsoft social sign-in. Continue to offer account-free Mob Local and room-scoped Workspace guest access.

| Identity | First rollout |
| --- | --- |
| GitHub | Pilot through [WorkOS Social Login](https://workos.com/docs/authkit/social-login). |
| Google | Pilot through [WorkOS Social Login](https://workos.com/docs/authkit/social-login). Evaluate Google Workspace enterprise connections separately. |
| Microsoft | Pilot through [WorkOS Social Login](https://workos.com/docs/authkit/social-login). Evaluate Microsoft Entra tenant SSO as an enterprise connection. |
| Anthropic | [Sign in with Claude](https://platform.claude.com/docs/en/manage-claude/oauth-apps/sign-in-with-claude) offers OIDC and PKCE in beta. Evaluate a test OAuth app and the [generic broker path](https://platform.claude.com/docs/en/manage-claude/oauth-apps/sign-in-with-claude-id-token-signatures). Public access requires [Anthropic review](https://platform.claude.com/docs/en/manage-claude/oauth-apps/sign-in-with-claude-setup). |
| OpenAI | [Sign in with ChatGPT for websites](https://developers.openai.com/siwc/website) offers OIDC and PKCE through a limited partner trial. Assess Workspace eligibility before offering it. The [open-source DevKit](https://github.com/openai/sign-in-with-chatgpt-devkit) covers apps running on the user’s machine. |

Social login establishes identity. Membership and role remain Mob decisions. Keep social accounts invite-only for managed workspaces unless an explicit enterprise policy authorizes provisioning. Keep model execution, plan usage and agent credentials under the participant’s control. A Workspace login grants no access to a participant’s agent.

## Broker compatibility

Mob currently supports one configured OIDC issuer per Workspace host. It verifies the callback against an exact issuer and audience, validates signatures, binds state, nonce and PKCE, and stores identity by issuer and subject. Managed team policy also uses a configured tenant claim on the ID token. Verify that provider switching within a broker gives the intended stable subject, and require proof of control before linking identities.

[WorkOS Connect](https://workos.com/docs/authkit/connect/oauth) documents organization scope on the access token. Its [ID-token reference](https://workos.com/docs/reference/workos-connect/token) lists profile and verified-email claims. Treat the tenant mapping as open until an actual staging login establishes a trusted organization binding. Validate exact discovery and callback URLs, confidential client authentication, token type and audience, organization membership, wrong-tenant denial, and expiry before choosing the adapter. Keep team SSO enforcement off during the pilot until these checks pass.

Enterprise SSO onboards a specific organization through its SAML or OIDC connection. Verify the connection and tenant before granting membership, and test a foreign tenant and a social login with the same email domain. [WorkOS SSO launch checklist](https://workos.com/docs/sso/launch-checklist)

## Run the WorkOS staging pilot

1. In a WorkOS staging environment, configure and enable [GitHub](https://workos.com/docs/integrations/github-oauth), [Google](https://workos.com/docs/integrations/google-oauth) and [Microsoft](https://workos.com/docs/integrations/microsoft-oauth) in hosted AuthKit. If using your own provider registrations, use WorkOS's callback for each registration and keep those credentials in WorkOS. Restrict staging access to test accounts and use identity scopes only. Record how AuthKit handles multiple social identities for a single user before inviting real teams. Mob keys accounts by the broker's issuer and subject. Any linking performed by AuthKit happens upstream of Mob. [AuthKit identity linking](https://workos.com/docs/authkit/identity-linking)
2. Register a confidential [WorkOS Connect OAuth application](https://workos.com/docs/authkit/connect/oauth) in the same staging environment. Use the exact Mob callback `https://staging.mobmode.dev/auth/callback` for the project pilot. Verify Connect's OIDC discovery advertises the exact issuer, HTTPS authorization/token/JWKS endpoints, S256 PKCE and `client_secret_post`. Use the Connect application credentials, separate from the credentials for the three upstream providers. In the staging rehearsal, the token endpoint rejected Basic authentication and accepted the form-body method. [Connect token exchange](https://workos.com/docs/reference/workos-connect/token)
3. Run the optional Workspace service on a separate HTTPS hostname and a fresh, disposable database. Use the [Workspace deployment runbook](workspace-deployment.md) for the proxy and secret store. Set the following on the Workspace service.

   ```sh
   export MOB_WORKSPACE_IDENTITY_MODE=social-pilot
   export MOB_WORKSPACE_URL=https://staging.mobmode.dev
   export MOB_WORKSPACE_DB=/var/lib/mob-staging/workos-pilot.sqlite
   export MOB_OIDC_ISSUER=https://example-staging.authkit.app
   export MOB_OIDC_CLIENT_ID=your-connect-client-id
   export MOB_OIDC_CLIENT_AUTH_METHOD=client_secret_post
   # Supply MOB_OIDC_CLIENT_SECRET through the service secret store.
   npm run workspace
   ```

4. Have the designated pilot owner sign in, then confirm their Mob account ID from `GET /api/session` in that browser. The operator provisions the initial workspace on the pilot host. Stop the Workspace process, confirm the database path and owner ID privately, then run the following from the project root as the service account. Restart the process and sign in again. Owners can issue scoped membership invites from Workspace administration.

   ```sh
   node --input-type=module - "$MOB_WORKSPACE_DB" '<verified Mob account ID>' <<'JS'
   import { WorkspaceStore } from './src/workspace-store.js'
   const [, , database, principal] = process.argv
   const store = new WorkspaceStore(database)
   try {
     console.log(store.bootstrapWorkspace(principal, 'workos-staging-pilot', 'WorkOS pilot').id)
   } finally {
     store.close()
   }
   JS
   ```

The pilot database is bound to the configured issuer and client ID. Team policy staging, enforcement, rollback and browser workspace creation are disabled. Access comes from an approved Mob invitation or operator bootstrap. The pilot ignores tenant claims and issues no new managed room guest grants. Existing Workspace deployments and account-free Mob Local use their existing sign-in and guest flows.

For public staging, point `staging.mobmode.dev` to the chosen HTTPS ingress. Confirm DNS and certificate trust from outside the host and verify the ingress preserves the public Host header when forwarding to Workspace. Keep callback query strings out of ingress logs. Once the public origin responds, repeat sign-in with the exact registered callback. Confirm an uninvited session has an empty membership list and that a pilot owner receives HTTP 403 for team SSO stage and enforce requests.

The project staging target is described in the [Fly deployment runbook](../deploy/fly-staging/README.md).

### Record staging evidence

| Check | Expected outcome |
| --- | --- |
| GitHub, Google and Microsoft in separate browser sessions | Each completes the signed OIDC callback and maps to a stable Mob account on repeat login. Exercise consent denial and any provider verification prompts. |
| Same email across social methods | Record whether AuthKit emits distinct subjects or links upstream and under what proof. Distinct subjects remain distinct in Mob. Confirm the upstream linking policy meets the pilot's account-control requirements before using real memberships. |
| Member invitation | A sign-in alone yields no Workspace membership. A targeted invite only works for the intended account. A redeemed or revoked invite fails on retry. Access to an unrelated Workspace remains denied. |
| Separate enterprise test environment | Configure the expected organization and enterprise SAML or OIDC connection. Collect trusted evidence from the same sign-in transaction of which organization and enterprise connection authenticated the subject. Verify wrong organization, same-domain social sign-in, absent connection evidence, and wrong issuer or audience all fail team admission. |
| Team gate | The social pilot rejects staging and enforcement even when a signed token carries a tenant-like claim. Keep enforcement gated until the enterprise test passes and a separate, reviewed integration consumes that evidence. |
| Mob Local | Open Local during a broker outage, join a Local room, and confirm Local sends no identity requests. |

Store only pass/fail outcomes and non-sensitive failure categories in Beads. The loopback fixture proves Mob's handling of separate subjects, membership, and the enforcement gate. GitHub, Google, Microsoft, broker-side linking, and enterprise connection provenance still require real staging evidence.
