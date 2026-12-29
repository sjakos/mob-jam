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

## Review a change

1. Run `npm run build` and `TEST_WEBRTC=1 npm run test:browser`. Run the [LiveKit rehearsal](livekit-rooms.md) for changes affecting room controls. The layout test covers 320, 390, 920 and 1440 CSS pixels.
2. Check an empty room, a connected pair, a shared screen, a populated notebook and a pending consent prompt. Check long names, permission denial and a narrow display.
3. Tab through primary actions, check the visible focus indicator and dismiss dialogs with Escape. Check at 200% zoom. Keep primary touch targets at least 44px tall on phones. Verify text contrast, including selected and error states.
4. Confirm that no navigation loses drafts, starts capture or triggers an agent. Capture only synthetic data in review images.
