# Shared room work contract

The notebook is a shared, untrusted record of intent and knowledge. It never grants execution authority. Voice is optional. These are proposed additive fields for notebook records, with independent local authorization for any worker or Beads operation.

## Records

Keep existing notebook note IDs, topics, text, author, timestamps, reply and source links. An Action note retains its note ID and gains a work record with a stable UUID `id`, `noteId`, `status`, optional `ownerId`, `requesterId`, `approverId`, `dependsOn` (work IDs), `findingIds` (note IDs), `revision` and `updatedAt`. IDs remain stable through edits and local reload. Findings are ordinary notes with source links; decisions may link findings using existing parentId/sourceNoteId. Links retain the original text and provenance and do not confer authority. Optional run links identify separate invocation records by `runId`, with local `agentId` identifying a worker type. A run has its own status and artifact; work status is not run status.

A `participantId` is an opaque per-connection room identifier, distinct from display aliases. `ownerId` identifies the suggested or accepted owner, `requesterId` the person making the request, and `approverId` the person recording approval. Speaker evidence is separate and may be absent, unknown or multiple. Never infer ownership from a speaker, an alias or a third-party mention. Guest IDs are scoped to the current room connection. Preserve the historical ID and display snapshot when a guest leaves. A fresh join creates a new ID. Signal recovery within an existing transport session can preserve continuity. Never silently bind by name.

## Lifecycle

New work starts proposed. The owner may explicitly accept or decline (dismiss). Accepted work may become active, blocked or parked. Active work may become blocked, review or parked. Blocked work may return to accepted or active once its blockers are cleared, or be parked. Review may return to active or resolve. Parked work may return to proposed or accepted after explicit confirmation. Proposed, accepted, active, blocked, review and parked work may be dismissed with a reason. Resolved and dismissed are terminal; create linked new work for a new request. A recorded approver is evidence of a human decision, not proof of permission.

Dependencies refer to stable work IDs. Reject self-links, cycles and unknown IDs on local edits. A missing or unresolved dependency prevents starting or resolving dependent work. Dismissed dependencies require explicit removal or replacement. Surface missing remote references and cycles as conflicts for human repair. Blocked work records the reason and relevant dependencies.

## Concurrency and persistence

Yjs replication may deliver concurrent updates or references out of order. Preserve IDs and deduplicate by ID. Validate on read and before local transitions. Use revision checks against the locally observed record and surface conflicting edits for explicit reconciliation. A revision is not a distributed lock. Never infer consent from a merged status or execute on a remote update. Preserve old notes without a work record as ordinary notes. Legacy Action notes remain readable and may be explicitly converted to proposed work once, using a stable mapping from note ID. Reload restores synced/local persisted records and links without restarting runs. Local drafts, worker credentials and authorization are not shared.

Moving work to another room session requires explicit carry-forward. Preview copied text and links, create a new work ID with a source session/work reference, set proposed, and require fresh participant selection and approval. Do not carry credentials, run authority or live guest identity. Missing source links remain historical references.

## Fixtures

- Manual request: note N1 creates W1 proposed with requester P1 and suggested owner P2. P2 explicitly accepts, then starts. W2 depends on W1 and remains blocked until W1 resolves. W1 enters review, then resolves with P3 recorded as approver. None of these records starts a worker.
- Speech: P1 says “Could P2 review the draft?” Speaker P1, requester P1, suggested owner P2. Duplicate aliases or a shared microphone leave speaker/recipient uncertain until a human selects IDs. No voice evidence is required for a manual request.
- Guest departure: P2 leaves and a new connection P4 uses the same alias. W1 retains P2. A human explicitly reassigns to P4 and seeks fresh acceptance.
- Concurrent edits: two peers change W1 ownership from revision 3. Surface the disagreement for human reconciliation; do not dispatch either worker automatically.
- Legacy and reload: Action note N3 has no work record. Convert once to W3 proposed, reload and retain W3 and its finding links. An unfinished run is displayed without relaunch.
- Carry-forward: copy W3 into session S2 as W4 proposed with a reference to S1/W3. Select a current participant explicitly. Local worker choice and authorization are fresh.
- Revocation: a local host revokes a worker grant while W1 remains active in the notebook. The host refuses further execution regardless of shared status; prior results remain attributed to their run.
