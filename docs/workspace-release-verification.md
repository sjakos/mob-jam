# Workspace release verification

## Evidence and scope

The following checks were run locally with Node 24.14.0, Chromium, a loopback OIDC fixture and a real local LiveKit server. Agent integration checks use test workers. Repeat the live provider and deployment checks before signing off on a target environment.

| Area | Evidence | Scope |
| --- | --- | --- |
| Local independence | `tests/local-identity.test.js`, `tests/browser/workspace.test.js` | Local opens and accepts a note during an IdP outage without contacting Workspace. Separate hostnames isolate the session cookie. Local identity remains unverified. |
| Identity and membership | `tests/workspace-auth.test.js`, `tests/workspace-store.test.js` | Synthetic OIDC exercises sign-in, invalid issuer, audience, nonce, state, replay, key change, expiry, logout and callback races. Store tests cover exact issuer/subject, linking proof, role isolation, invitation expiry and owner transfer. |
| Team policy | `tests/workspace-sso.test.js`, `tests/workspace-policy-http.test.js` | Synthetic tenants exercise staging, enforcement, verified-domain opt-in enrollment, disablement, audit and rollback. No SAML assertion or real broker is involved. |
| Guests | `tests/workspace-guests.test.js`, `tests/browser/workspace-media.test.js` | One-use invitations, room scope, duplicate aliases, rejoin, revocation and approved conversion metadata. Browser checks deny history and cross-room access. |
| Protected documents | `tests/workspace-documents.test.js`, `tests/browser/workspace-doc-agents.test.js` | Durable room isolation, server authorship, acceptance authorization, idempotent retry, stale revision rejection, current authorization on retry and same-tab draft recovery. Local peer changes remain outside the protected store. |
| Management UI | `tests/browser/workspace.test.js` | Chromium exercises owner and member views, workspace switching, invitation acceptance and revocation, SSO staging and activation, guest invitation creation, denied owner access, removed member denial and declined sign-in recovery. |
| Media and voice | `tests/workspace-admission.test.js`, `tests/browser/workspace-media.test.js`, `tests/group/workspace.test.js` | Direct signaling is source-bound and lease-limited. Chromium exercises microphone and screen tracks with synthetic devices. A real local LiveKit SFU routes a guest microphone track to the owner, disconnects the guest on revocation and denies refresh, rejoin and document reads. Direct peers can retain a connection if modified to ignore lease checks. |
| Participant-owned agents | `tests/workspace-approvals.test.js`, `tests/workspace-agent-client.test.js`, `tests/browser/workspace-doc-agents.test.js` | One-time codes, immutable scope, explicit local approval, owner binding, changed or revoked authorization and cancellation. Browser uses injected worker fixtures and verifies private results stay local. No live Hermes or Codex execution is established. |
| Concurrency | `tests/workspace-burst.test.js`, `tests/workspace-auth.test.js`, `tests/workspace-documents.test.js` | Synthetic activity projection for 128 participants and 1,024 notes, callback races, duplicate delivery and stale writes. The projection test does not measure browser rendering, sustained load or service throughput. |
| Restore and upgrade | `tests/workspace-recovery.test.js` and a disposable previous-revision database | Online SQLite backup, integrity checks, invalidation of the previous session, recovery of owner access and policy rollback. Opening a database from the previous revision preserved membership and enabled new audit writes. |

## Commands and results

- `npm test` and `TEST_BEADS=1 TEST_WEBRTC=1 npm run test:browser` passed with local listeners and Chromium enabled.
- `npm run build` passed with the existing LiveKit bundle-size warning.
- `LIVEKIT_SERVER=/path/to/livekit-server npm run test:group` passed all three group tests with a real local SFU and synthetic media sources.

## Release checks still needed in the target environment

- Verify a registered production OIDC client over HTTPS, including callback and proxy configuration, signed tenant and verified email claims, key rotation, logout and provider outage.
- Verify the actual enterprise SAML broker with a real upstream assertion and signed OIDC claims. Exercise the intended tenant, a foreign tenant, missing claims, staging, enforcement and rollback. Synthetic OIDC tests cannot establish SAML interoperability.
- Exercise the deployed LiveKit service with real microphone and screen sources, refresh, removal and reconnect using previously issued tokens. Check the observed revocation window and ingress enforcement requirements against the deployment policy.
- Exercise each supported participant-owned worker with its real local gateway and credentials. Check explicit review, cancellation, private results and independent permission for any Beads write.
- Measure sustained concurrent sessions and browser responsiveness in the deployment environment. Repeat the local backup and restore rehearsal with the production service account, proxy and backup tooling.
