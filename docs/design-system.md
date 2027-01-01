# Mob design system

Mob is a working room. The shared screen and the words people contribute should be the first things a participant can read. The visual reference is the editorial hierarchy of [Awwwards](https://www.awwwards.com/). Mob uses its own type, three-bar mark and line illustration. Keep decorative graphics outside user content.

## Visual language

Use the shared properties in [design.css](../src/design.css). Keep transport-specific geometry, gesture hit areas and media overlays in their component styles.

| Role | Token or rule | Application |
| --- | --- | --- |
| Canvas | `--paper` #f7f7f3 | Continuous background between sections |
| Writing surface | `--surface` #fff | Inputs, editors and dialogs |
| Ink | `--ink` #191a1d | Body copy and the next primary action |
| Secondary text | `--quiet` #606168 | Hints, metadata and secondary labels |
| Separator | `--line` #cdcdc8 | Use one rule between regions |
| Signal | `--blue` #2538e9 | Focus, links, section numbers, idle stage |
| Tint | `--wash` #e9ecff | Selected metadata with dark text |
| Corner | `--radius` 5px | Controls and contained surfaces |
| Page edge | `--gutter` | Fluid outer margin, repeated at the stage divider |

Use locally bundled Space Grotesk for reading and controls. Use `--caption` for short technical labels. Write prose in sentence case. Use 30–48px for the two room headings, 20–22px for secondary sections, 14–16px for body text and writing, and 11–13px for supporting labels. Start with 8px between related controls, 16px within an editor and 24–32px between sections.

## Room behavior

- Keep stage and notebook side by side above 900px. Below that, place the stage first and provide a direct Notebook link. Preserve drafts and active media when navigating.
- Give each area one obvious next action. Show Connect peer before direct pairing and Share screen after pairing. Retain disabled tools when their availability helps explain the workflow.
- Reserve the idle illustration for an empty stage. Remove it completely during playback or freeze. Keep annotations aligned with the fitted media.
- Keep the audience visible at the moment of action. A note is shared with the room. A suggestion is private to this tab. Explicit approval precedes sending a request to a local worker. Never infer consent from navigation, focus or room membership.
- Put catch-up beside activity. Link agent results to the originating note. Preserve the distinction between an agent finishing and a human accepting a result.
- Write controls as verbs with an object. Pair state colors with text. For errors, explain what failed and give a recovery step. Keep session details and long setup instructions in Connect.
- Use borders and space to group controls. Avoid stacking panels inside panels, decorative status chips and generic AI symbols. Use motion only to clarify a state change. Honor reduced motion.

## Hosted entry

Use the same paper canvas, blue signal, Space Grotesk type and three-bar mark on the hosted Workspace entry. Lead with a plain description of the shared room and place access requests ahead of account and guest entry links. An example stage can sit beside a brief notebook excerpt on wide screens. Stack it below the access actions on narrow screens so the example never blocks signup or navigation. Label the preview as an example and use synthetic content.

## Review a change

1. Run `npm run build` and `TEST_WEBRTC=1 npm run test:browser`. Run the [LiveKit rehearsal](livekit-rooms.md) for changes affecting room controls. The layout test covers 320, 390, 920 and 1440 CSS pixels.
2. Check an empty room, a connected pair, a shared screen, a populated notebook and a pending consent prompt. Check long names, permission denial and a narrow display.
3. Tab through primary actions, check the visible focus indicator and dismiss dialogs with Escape. Check at 200% zoom. Keep primary touch targets at least 44px tall on phones. Verify text contrast, including selected and error states.
4. Confirm that no navigation loses drafts, starts capture or triggers an agent. Capture only synthetic data in review images.

## Stage-first workspace v1

Keep a single mounted media surface. The viewer controls the selected screen, rail and focus mode locally. The roster groups participant-reported shared runs by session, with explicit unknown ownership elsewhere. Open a detail beside the same stage. Back restores the previous focus. On phones scroll the details below video. Do not cover controls with activity toasts.

| Viewport | Layout from top to bottom |
| --- | --- |
| 320–900 | People → fitted sticky video → tools and bounded activity → notebook |
| 920 | People → 60% stage alongside a 40% activity and notebook rail |
| 1440 | People → flexible stage alongside a bounded reading column |
| Focus | Compact people and run counts → expanded stage with local exit and media controls |

| State | Stage | Surrounding behavior |
| --- | --- | --- |
| Empty | Idle illustration | Show connect and local notes |
| Connected | Idle until shared | Show roster and voice opt-in |
| Presenting | Selected live source | Local swap, stop sharing, consent controls |
| Frozen | Same fitted frame | Label freeze and keep new events separate |
| Busy | Preserve playback | Keep active work outside history limit, batch updates and respect scroll |
| Disconnected | Release lost sources | Expire presence, retain shared history, never imply work succeeded |

### Shared activity contract v1

- A participant has an opaque connection-scoped participantId, label, local flag, presenting flag and optional shared topic. A label is display text only. Roster changes govern membership. Expire temporary topic hints after missed heartbeats and clear them immediately on explicit withdrawal. Never persist presence.
- A run has runId, local worker type agentId, optional requesterId and ownerId, status, shared objective and optional source note or board reference. A requester label alone proves neither identity nor execution ownership. Unknown owners stay ungrouped. Always distinguish reported activity from authorization. Offline workers with no fresh signals have unknown liveness.
- Derive visible events from published records only. Deduplicate by kind, stable record ID and transition. All nonterminal runs remain discoverable. Bound the recent list separately and retain unsuccessful outcomes. Keep private prompts, captions and draft content out of the projection.
- Fixture A has two guests both called Alex, a shared action by Alex and a legacy Codex run with only requestedBy Alex. Show both guests and one unassigned run. Fixture B has three participants, two sharing screens and two different owners running Codex. After 20 new notes and a disconnect, preserve the selected live source if present, both work references and explicit uncertainty about the departed owner.
- Speaker evidence, durable task acceptance and verified identities can enrich these records later. None is required for viewing. No view event authorizes another operation.


## Related contracts

The [identity boundaries](identity-boundaries.md), [speaker contract](speaker-contract.md) and [work contract](work-contract.md) describe the design for subsequent implementation. Today's presence messages contain a room-session identifier, display name, presenting flag, optional topic and public run IDs. Hints renew every four seconds and expire after twelve seconds without refresh. A transport recovery can retain the participant ID. Explicit departure ends that session. Topic sharing requires a new opt-in after interruption. Neither presence nor shared records authorize execution.
