# Workspace sign-in

Mob Local opens without an account and continues to use direct pairing or organizer-issued LiveKit invitations. Each participant connects their own gateway and approves their own agent runs.

The optional Workspace service has a separate hostname and its own SQLite database. It handles sign-in and membership. It provides a small browser screen for sign-in, workspace creation, invitation redemption and sign-out. Workspace identity and membership are server records. Media admission, managed room guests and protected document sync are separate milestones.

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

To expose an **Open Workspace** link from Local, set `MOB_WORKSPACE_URL` on the Local host as well. Provide separate hostnames even when the services use different ports. Cookies are scoped by hostname. A Local participant can keep using the app if Workspace or its identity provider is unavailable.

## Local verification

Run `node --test tests/workspace-store.test.js tests/workspace-auth.test.js` and `npm run build && node --test tests/browser/workspace.test.js`. These tests launch a synthetic identity provider on loopback. They cover PKCE, session expiry, logout, incorrect issuer, audience, state and nonce, replay and key rotation. No provider account or OpenAI API key is needed.

The HTTP test mode requires `MOB_WORKSPACE_TEST_LOOPBACK=1` and loopback endpoints. In the browser test, Local uses `localhost` and Workspace uses `127.0.0.1` to exercise the cookie boundary.

Membership mutations go through the Workspace service. Admin endpoints use an authenticated same-origin JSON POST to `/api/workspaces/<id>/invite`, `/role`, `/remove` or `/transfer`. Pass `role` to issue an invitation, with optional `targetId` for a specific principal. Role changes take `principalId` and `role`. Removal and transfer take `principalId`. Account linking stays internal until a browser flow can obtain fresh validated proof from both identities.
