# Stage-first room rehearsal

Run the direct pair and the three-person LiveKit session separately. Use the [direct setup](multiplexed-room.md) and [LiveKit setup](livekit-rooms.md). Give each person a separate browser profile and local host. Use synthetic screen content and distinct local identities. Keep credentials, invitations, private prompts, transcripts and captured frames out of the evidence log.

## Prepare

1. Seat A watches while B shares a synthetic screen with a visibly advancing clock. In the group session C also shares a different advancing clock. Record the browser, viewport, transport and worker mode. Real workers can incur provider charges.
2. Connect each person's own local gateway. Check that no worker starts from a remote note or presence update. Use two participants with the same display name for one pass.
3. Give the viewer a question to answer without stopping the presentation. Start a stopwatch when the viewer starts watching. Record their answers and elapsed time for each prompt below.

## Run

| Step | Action | Viewer check |
| --- | --- | --- |
| 1 | B shares, then C shares in the group session. Swap the watched source locally. | Identify the current presenter and verify the clock advances. Ask who is presenting the other screen. |
| 2 | A and B each explicitly request their own worker on a shared note. In the group session C requests a long job. Arrange one failed job using a controlled fixture or an unavailable local worker. | Identify the requester, reported owner, worker and failure. Ask which jobs are still running. Record unknown ownership as unknown. |
| 3 | Publish 20 notes, a decision and a pin while the long job continues. Change topics and filter activity by person, agent and topic. | Describe the latest change and reopen the failed result. Verify the video continues and older reading position and draft survive. |
| 4 | Pause following, publish another burst, then resume and jump to latest. Use the local command palette and keyboard navigation. | Verify unread count and focus stay local. Check no dialog or new event covers the video or steals focus. |
| 5 | Freeze the viewer's view, then unfreeze. Request a pin preview and discard it. Repeat with explicit approval on synthetic content. | Identify the frozen state, then advancing live frames. Confirm discarded evidence and private investigation remain unshared. |
| 6 | Disconnect a presenter and reconnect. Keep another presenter live in the group session. Reopen a previous result and inspect an unknown or departed owner. | Verify surviving video advances, stale ownership is clear and the old run does not restart. Check private work and credentials never appear in the room. |
| 7 | Repeat at 320 and 390 CSS pixels and with keyboard-only navigation. Try denied screen permission and exit stage focus. | Verify readable controls, visible focus, stage access, draft retention and a recovery path. |

## Evidence

Record each step as pass, fail or blocked. Record elapsed identification time, incorrect answers, interruptions, retries and a short sanitized friction note. Keep the human observations separate from automated results. Record the browser's performance trace summary during the burst, including render duration, long tasks and pending event backlog if measurable. If backlog cannot be measured, mark it unavailable. Do not capture the shared screen or credentials in a trace intended for sharing.

Run `node tests/workspace-burst.test.js` for the synthetic projection diagnostic. It reports event counts and projection latency over 30 samples. This Node fixture does not measure browser rendering, media frame advancement or human comprehension. Run the browser and LiveKit suites as described in the setup guides and record their commands and outcomes separately.

### Session record

| Check | Result | Time / count | Sanitized observation |
| --- | --- | --- | --- |
| Presenter identification and advancing frames | Pending | | |
| Worker ownership and failure identification | Pending | | |
| Burst, reading position and draft | Pending | | |
| Follow controls and keyboard | Pending | | |
| Freeze, permissions and privacy | Pending | | |
| Disconnect and reconnect | Pending | | |
| Narrow viewport | Pending | | |
| Browser render and backlog | Pending | | |
| Automated suite commands and outcomes | Pending | | |

No human session is recorded by this script. Complete the table during the actual rehearsal.

## Synthetic projection evidence

One local run of `node tests/workspace-burst.test.js` on Node 24.14.0 passed. The fixture used 128 participants with duplicate display names, 1,024 notes and 129 run deliveries including a duplicate. It produced 1,152 distinct events, 127 active runs, one failure and 12 recent entries. Across 30 projections, measured latency was 0.82 ms at p50 and 3.75 ms at p95. This measurement covers synchronous projection only. Browser render time, browser event backlog and human identification remain unmeasured by this fixture.

## Automated browser evidence

The integrated local run passed 59 Node tests, 12 Chromium tests with `TEST_WEBRTC=1 npm run test:browser` and two `npm run test:group` tests against a local LiveKit server. Direct inspection preserved the stream and advancing video at 320, 390, 920 and 1440 pixels. In one direct burst run, 20 additional notes reached the paused viewer’s unread counter in 205 ms from the test harness start. From clicking catch-up to the second animation frame took 24 ms. All 21 entries including the initial pin were present, with no unread backlog. These are observations on one machine, not performance guarantees.

The three-host rehearsal kept two presenters and three participant-reported agent owners distinct, including two workers of the same type. It exercised the inspector, focus and theme changes while the same video track remained live. These tests used generated media and fixture workers. Human comprehension and interruption measurements remain open.
