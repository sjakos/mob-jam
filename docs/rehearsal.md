# Two-engineer rehearsal · mob-nco.9

**Decision for the call** — How should an incident responder know that a note reached the shared timeline exactly once after losing connectivity? Leave with a UI decision, a retry rule and a test that could disprove each. Budget 30 minutes. Use an existing call, synthetic notes only and no recording.

| Engineer | Owns | Local worker | During the call |
| --- | --- | --- | --- |
| A | Responder experience | Hermes · Agent Alpha | Facilitate and edit the brief |
| B | Delivery reliability | Codex · Agent Beta | Time the steps and fill the [scorecard](rehearsal-record.md) |

## Before joining

Use the same revision on two trusted Linux or WSL2 machines with Node.js 24, Git and Chromium. Use a network where the browsers can reach each other over UDP. The local check uses two browser profiles on one machine. Separate devices and NAT traversal remain unverified. There is no relay. For a co-located fallback, run both commands in separate terminals on a machine already configured for both providers and use independent browser profiles. Record the topology and any failed attempt.

A needs an authenticated Hermes CLI with profile-compatible provider login and a writable `~/.hermes/profiles` directory. B needs Codex CLI signed in with access to `gpt-6-luna`. Check `hermes --version` on A and `codex login status` on B. Leave credentials on their respective machines. Real model calls may cost credits. The role commands allow room tools including view creation. Trusted peers can change shared content and trigger one local worker per host when the assignments are ready.

## 0–7 minutes · Start the clock and connect

Copy the scorecard to a private note. Each engineer starts timing before running these commands at the project root.

```sh
npm ci
npm run build
```

A runs `npm run rehearse -- hermes`. B runs `npm run rehearse -- codex`. Keep both terminals running and out of screen shares. Each person opens **their own** printed URL in a fresh browser profile and pastes **their own** private bridge token into **Local agent gateway → Bridge token → Connect**. Confirm **Bridge connected**. Keep the Host URL unchanged. Never exchange tokens or expose a local server.

1. A clicks **Offer** and privately sends the full **Send this signal** text to B over the trusted call channel. These signals contain network details. Exclude them from notes.
2. B pastes it into **Received signal**, clicks **Answer** and returns the new outgoing text. A pastes the answer into **Received signal** and clicks **Accept**. Both check **Connected**.
3. A renames the Design brief card to **Offline incident notes**. B confirms the title in **Work list** and changes it there to **Offline incident notes · v1**. A confirms the card changed. Tab out after edits. Record setup time at this point.

If pairing fails, disconnect both peers, retry with fresh signals and check network reachability. Two green local bridges alone cannot connect separate hosts. Log a blocked result if pairing still fails.

## 7–15 minutes · Split one design problem

A pastes this into the card description and presses Tab. B checks the same text. Keep the literal revision prefix and space.

> R1 An incident responder writes a note without connectivity. Queue it locally and send it when the connection returns. Show whether it has reached the incident timeline.

Under **Delegate work** both select **Offline incident notes · v1**. Assign once each. The two jobs intentionally share the same brief.

| Who | Agent | Objective to paste |
| --- | --- | --- |
| A | Agent Alpha | Design pending and sent feedback. Specify what the responder sees after an uncertain send and one observable UI test. |
| B | Agent Beta | Design safe retries. Specify how the server identifies the same note, how long to retain that identity and one failure test. |

The second assignment starts both workers as it replicates. Keep talking about what “sent” should mean. Have the next text ready. **Once both rows show running**, A replaces the entire description and presses Tab. The runner waits up to 45 seconds from each running report for the `R2 ` prefix before releasing that worker to read context.

> R2 Queue offline incident notes. The server can save a note but lose its acknowledgement. On reconnect, retry without duplicates. Two intentionally identical notes must still appear twice.

B confirms R2 arrived. Record whether both jobs were still running at the change. If the timing window is missed, record the miss. Restart both role commands with fresh profiles for a new attempt. Each host runs its agent only once.

## 15–22 minutes · Review together

- Both people locate two completed rows under **Delegate work**, each with its attributed summary. Compare the first-visible times. Check the two **Persisted view** panels below **Work list**.
- A explains Beta’s retry rule. B explains Alpha’s feedback. Ask what happens if the app restarts after the server commits but before the response arrives. Can the design distinguish a retry from two intentional identical notes?
- Record each recommendation as accepted, amended or rejected, with a reason. Record whether the content addresses the changed requirement. A label saying R2 alone is insufficient.
- Wait for both terminals to say **exited with review and view**. Keep the hosts running. In a generated table, change status to **in progress**. Verify the card, primary work list and peer reflect it.

## 22–30 minutes · Break the connection and recover

1. Both click gateway **Stop** and peer **Disconnect**. A changes the title in the generated table to **Offline incident notes · reviewed**. B sets the card status to **done**. Confirm neither sees the other edit yet.
2. Wait for **Saved locally** on both sides. Reload the same URLs with the hosts still serving assets. Check the two reviews, generated tables and each local edit. This tests disconnected data persistence while the app is served locally.
3. Leave both gateways stopped. Repeat the offer/answer exchange with fresh signals. Time convergence. Both people must see the reviewed title and done status. Wait for local save, disconnect and reload again. Check both fields and edit a generated row to confirm it still updates the card.
4. Stop each host with Ctrl+C. Close the temporary profiles. Record missing checks as untested. Compare the hardest interruption, the least clear permission and the first change each person would make.

## Handoff

The coordinator records sanitized results on `mob-nco.9`. File each reproducible problem in Beads with its actual steps and impact. Link the resulting IDs in the scorecard. Keep raw notes, personal identifiers, tokens, SDP and model transcripts out of Git.

```sh
bd create "Observed problem" -d "Steps, expected and observed behavior, impact" --acceptance "Repeatable verification" --deps discovered-from:mob-nco.9
bd update mob-nco.9 --append-notes "Sanitized timings, outcomes, decisions and follow-up IDs"
```

Keep the issue open until the participants have supplied real evidence. The optional `npm run test:rehearsal` uses both local logins and real inference to check the two-host path automatically on Linux. It cannot assess the human experience.
