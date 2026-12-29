# Speaker and ownership contract

## Identity and evidence

A participantId is an opaque, session-scoped connection identity supplied by the transport, never inferred from a display name. A fresh join creates a new identity. Signal recovery within the same transport session can retain its participant ID, while invalidating media evidence. A track binding identifies the participant, track and generation; replacement, removal, reconnect or room change invalidates the old generation and pending evidence. Direct mode binds the paired peer's microphone to its connection. LiveKit binds subscribed microphone tracks to their transport participant. A shared microphone identifies its endpoint only, not the person speaking.

A turn carries its room/session, turn ID, text, source track and generation when available, and attribution status (known, unknown or multiple). Only current, transport-bound, single-source evidence supports a known speaker. Mixed captions, absent bindings, overlapping sources and stale generations remain unknown or multiple. Never resolve them by name or text alone. A correction supersedes the earlier turn evidence and invalidates its proposal. Room changes discard all pending proposals and evidence.

## Requests and ownership

requesterId identifies the known speaker who made the request. ownerId identifies the human whose locally configured worker is proposed. agentId identifies the local worker type or instance and is never a participant identity. A suggested recipient is a hint resolved against the current roster only when unique. First-person requests suggest the requester. A named colleague may be suggested when uniquely resolved and explicitly addressed. A third-party mention alone does not authorize that person's worker.

Proposals remain inert until the owner explicitly approves the current request, scope and locally selected agent. The owner chooses from their own configured workers. The local gateway checks ownership, consent, current evidence and scope at dispatch; shared records, replicated edits and remote suggestions cannot authorize execution. Consent applies to one request and its reviewed inputs. Revocation prevents dispatch and cancels pending or running work where possible. Revocation cannot undo already disclosed data. Corrections, scope changes, disconnects and room changes require a fresh review and consent.

## Fixture cases

| Input and evidence | Expected result |
| --- | --- |
| A on current private track says “Ask my agent to review this” | requester A, suggested owner A; no worker runs before A approves. |
| A says “B, please have your agent review this” and B uniquely matches | requester A, suggested owner B; only B can select and approve B's local worker. |
| A says “B reviewed this yesterday” | requester A, no owner proposal. |
| Two participants named B | recipient unresolved; request explicit selection before any approval. |
| Shared microphone captions “review this” | speaker unknown; endpoint identity cannot establish requester or owner. |
| Mixed caption contains A and B | multiple sources; no automatic owner or dispatch. |
| A's corrected turn changes “my agent” to “B's agent” | invalidate old proposal and consent; resolve B and obtain fresh approval. |
| Track replaced or room changed before approval | reject stale evidence and proposal. |
| Shared document claims B approved, or B gives no consent | no execution, even if the shared record names a valid agent. |
| B revokes after dispatch | stop further access and request cancellation; retain truthful completion or cancellation status. |
