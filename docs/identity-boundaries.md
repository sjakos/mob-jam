# Identity boundaries

This design covers account-free Local and an optional managed Workspace. It proposes contracts for later implementation. It selects no identity provider and requires no deployment or login for Local.

## Identity and admission

A display alias is editable, non-unique and unverified. Show a short connection discriminator beside duplicate aliases. A session participantId is an opaque identifier minted per connection. It is never an alias or a worker ID. A worker has a separate identifier and a sponsoring human membership. Neither an alias nor a participantId proves a person's identity.

Local supports direct Offer/Answer pairing without an account. The two people confirm the exchange through a trusted channel. The channel protects transport after establishment, but an unverified offer can be substituted. Label both peers as guests. Direct pairing alone cannot establish a durable identity or enforce team membership.

For managed rooms, an authorized issuer can mint short-lived signed invitations scoped to a room and a guest membership. Verify signature, issuer, audience, expiry and room at admission. Keep bearer invitations private. A guest rejoins with a fresh invitation for the same membership after expiry or loss. A new connection gets a new participantId. Without a retained credential or renewed invitation, treat the guest as new. A signed invitation verifies the invitation and its scope, not the guest's real-world identity.

Optional Workspace OIDC authenticates through a trusted issuer. Validate the token and sign-in flow, then map the exact issuer and subject pair to an internal principal. Resolve workspace membership separately and require an active membership before issuing room credentials. Do not link accounts by email or alias. Display a verified sign-in label only for a validated identity, and distinguish guest invitations from verified sign-in. OIDC credentials stay at the trusted service boundary.

## Enforcement

The admission authority checks active membership and project role before issuing a room-scoped LiveKit token. LiveKit verifies the token and enforces transport grants. Set only required publish and subscribe grants. A token is a bearer credential and expiry alone does not terminate an existing connection. The authority must disconnect removed members and deny renewal. Bound token lifetime limits residual admission risk where immediate revocation is unavailable. Direct peer pairing has no central revocation authority.

The local gateway remains loopback-only and authenticates its own local credential. Bind requests to the configured room and identity. Room admission confers no gateway access. Require explicit local human approval for each agent assignment and its context, including any frames. A remote assignment cannot launch a local worker. Revoking a sponsor or worker prevents new approvals at the enforcing gateway. Already dispatched work may need separate cancellation.

Project roles are maintained by the trusted authority in Workspace. Owners manage membership and roles, editors change shared work, and viewers read. Guests receive explicit scoped permissions. Local peers may agree on roles for coordination, but those roles carry no security guarantee.

## Shared replicas and lifecycle

Current Yjs replicas are peer-editable. Names, roles and approval records in the document can be forged or overwritten. Client UI checks and LiveKit admission cannot enforce per-object authorization. Treat shared records as collaborative attribution. For enforceable Workspace writes, a trusted service must validate authenticated operations against current membership and role before accepting them. Reject unauthorized updates and distribute only accepted state. Arbitrary peer-to-peer Yjs updates cannot provide that guarantee; disable that path for protected documents. Readers still receive the entire authorized replica unless documents are partitioned by access scope.

Logout clears local sign-in credentials and disconnects the session. It does not erase copies already received by peers. Membership removal denies future admission and writes and disconnects active sessions through the authority. Local replicas and exported content may persist on devices. Communicate this before sharing and provide local deletion controls without promising remote erasure. Local rejoin can restore pending edits, subject to the same trust limits. Workspace rejoin must reauthenticate and recheck membership before accepting changes.

## Contracts v1

These are proposed wire contracts. Each record carries `schemaVersion: 1`. IDs are opaque strings with separate namespaces. Reject unsupported versions at authority boundaries. Shared projections may omit private fields.

| Record | Fields | Authority and lifetime |
| --- | --- | --- |
| Workspace | workspaceId, name | Service assigns ID and owns workspace lifecycle. |
| Membership | membershipId, workspaceId, principalId, role, state | Service owns role and active or removed state. Role is scoped to a project grant when projects differ. |
| Guest | guestId, membershipId, workspaceId, expiresAt | Service issues scoped guest membership. Renewal requires an active grant. Guest is not an OIDC principal. |
| Session | sessionId, mode, workspaceId?, roomId | Local creates an ephemeral room session. Workspace service owns managed session admission. |
| Room participant | participantId, sessionId, label, identityKind | Transport binding maps the opaque connection ID to an admitted membership privately when available. Label is unverified display text. |
| Device | deviceId, principalId? | Local installation identifier for diagnostics and device management. Never an authentication credential. |
| Worker | agentId, deviceId, ownerId, grantId, state | Local gateway owns configuration and grant state. agentId identifies a local worker type or instance. ownerId refers to the current human participant. |

Keep issuer and subject in the trusted principal mapping. Multiple devices can sign into the same principal and membership while receiving separate participant IDs. Do not infer account linking from matching email. Linking a second issuer and subject requires authenticated control of both accounts and a service-side link operation. A removed membership cannot be restored by linking.

Workspace switching disconnects the old room, clears pending approvals and speaker evidence, and resolves membership and admission afresh. Keep local drafts scoped to the original workspace and session. Explicit carry-forward creates new proposed work with source references and fresh approval. Local identities never silently become Workspace accounts.

## Operation authority

| Operation | Local enforcement | Workspace enforcement |
| --- | --- | --- |
| Pair directly | Both peers verify the exchange through a trusted channel | Same for explicitly permitted direct sessions, with no managed membership guarantee |
| Join group | LiveKit validates room bearer token | Admission service checks membership and project grant before issuing token, LiveKit validates transport grant |
| Read shared document | Connected peers share the replica | Trusted document service checks current read grant before delivering authorized state |
| Edit shared document | Peer edits are cooperative | Trusted document service checks current edit grant on accepted operations |
| Change membership or role | No enforceable central role | Membership service checks current owner authority |
| Request work or record approval | Shared intent only | Shared intent only, document service checks edit grant |
| Dispatch worker | Local gateway checks owner, current grant, reviewed scope and explicit consent | Same local gateway checks, independent of Workspace role |
| Revoke access | Disconnect locally and revoke gateway grants where applicable | Service removes membership, disconnects sessions and rejects subsequent reads, writes and renewal |

Use current authority at operation time. Reject expired credentials and refresh only after checking the current grant. Existing transport connections need explicit removal on revocation. Offline Local edits can merge on reconnect with cooperative trust. Workspace may retain private drafts offline, but must reauthenticate and revalidate against current grants before publishing; stale or rejected edits require explicit reconciliation. A cached replica cannot grant access. Previously disclosed copies remain outside revocation control.

## Contract fixtures

The following synthetic cases define expected behavior for implementation tests.

| Given | Expected |
| --- | --- |
| Guests G1 and G2 both choose Alex in session S1 | Distinct P1 and P2, both unverified; no alias-based ownership |
| G1 reconnects with a renewed invitation | Same guest membership, new P3; historical work retains P1 |
| Principal U1 signs in on devices D1 and D2 | Same workspace membership, distinct participants and local worker grants |
| Two issuers return the same subject or email | Separate principals until explicit authenticated linking |
| U1 switches from workspace A to B | Old session and approvals invalidated, B membership checked independently |
| Viewer V edits a Yjs replica or claims approval | Managed service rejects write, gateway refuses dispatch without local consent |
| Owner O removes editor E while E is offline | Reconnect and queued edits denied, retained local data remains on E's device |
| Token expires while a connection remains open | Authority disconnects on revocation or expiry policy; renewal requires an active grant |
| Worker W receives a shared request naming its owner | No execution until the local owner reviews the current scope and approves W |
| Owner changes scope after approval | Old approval invalid, fresh review required |
