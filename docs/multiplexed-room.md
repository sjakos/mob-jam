# Two engineers, two screens, one notebook

Use this 20-minute rehearsal for mob-39u.14. The goal is to keep a conversation moving through several design questions while the agents work in parallel. At the end, either engineer should be able to explain a decision from the surviving notebook.

## Set up both seats

Use Node.js 24, Git and a fresh Chromium profile and headphones per person. Each engineer runs a local host in their checkout. Authenticate the workers you intend to use locally. The rehearsal needs Hermes on seat A and Codex on seat B. Real worker calls can use provider quota.

```sh
npm ci
npm run build
npm run facilitate
```

For a second host on one machine, run `PORT=5174 npm run facilitate` from another terminal. Each person opens their own printed browser URL. Use fresh profiles because earlier room data in IndexedDB can merge into a session. Keep host terminals, credentials and private investigations out of the captured window.

1. Open **Connect**. In **Local agent gateway**, keep the local host URL and paste only your own human bridge token. Click **Connect** and wait for **Bridge connected**. Never exchange gateway or worker tokens.
2. In **Peer connection**, A clicks **Offer** and privately sends the outgoing signal to B. B pastes it into **Received signal**, clicks **Answer** and returns the new signal. A pastes that answer and clicks **Accept**. Wait for both peers to connect. Signals can reveal network details. Direct WebRTC requires a reachable path between browsers. There is no relay fallback.
3. Return to **Stage**. Both choose **Join voice** and verify two-way audio and mute. Use a synthetic app or whiteboard. Everyone connected can read and edit the shared replica and can independently capture what they see. Only pair with a trusted collaborator. The voice call and stage can run without GPT-Live. [Live facilitation](facilitator.md) has separate capture controls and requires a server key for model access.

## Walk through a risky invite flow

A team lead wants to invite eight contractors to one project. Two addresses already have accounts and one belongs to the wrong company. The current design has a single **Invite all** button. Decide how to prevent accidental access while letting the lead finish the five straightforward invitations. Agree on what happens if one send fails.

| Minutes | Seat A | Seat B |
| --- | --- | --- |
| 0–4 | Share the current invite form or a sketch using **Share screen**. | Share a competing review screen. Swap the thumbnail locally. Point, draw an arrow and react. Check that A's layout stays put. |
| 4–7 | Hold the form still. Inspect the requested pin with **Preview frame**. Discard once, then preview and **Approve attachment** if safe. | **Freeze view**, choose **Place pin**, click the ambiguous control and **Add pin** with a concrete question. Confirm the pin text arrives before the image. |
| 7–11 | Add a note on partial failure. Use **Ask agent** and **Document the approach** with Hermes. | On the pin, ask Codex to **Explore alternatives**. Review the selection and choose whether to include the approved frame. Start while Hermes is working. |
| 11–15 | Branch from the question to explore per-row confirmation. Keep a draft open while switching topics. | Branch to explore batch review. Ask a separate public question about accessible error messages. Continue discussing recovery while the workers run. |
| 15–18 | Choose **Include as finding** and **Merge selected findings**. Check the original evidence and both branches remain accessible. | Try **Private investigation** off screen, edit an excerpt, then publish it to the intended topic. Request **Prototype an interaction**, promote the preview and comment on that version. |
| 18–20 | Stop sharing and disconnect after results arrive. | Reload the same profile. Use **Catch up** under Activity to reopen evidence, results and the merged decision. Explain the chosen behavior and one rejected alternative. |

A frozen view is local. The presenter approves a preview of their current frame, which may differ from the frozen view. Check alignment before saving. Pointers, sketches and reactions expire. Approved images and shared notes persist. Stopping a stream cannot retract a saved copy.

## Control what reaches agents

- The human bridge syncs the shared room to each connected local host. The note picker previews the text for a scoped assignment. Select up to eight notes and 12,000 characters. A saved JPEG needs a separate opt-in for the job. If sync is pending, wait and reopen the note before sending.
- Public research sends the separately typed question to Codex with web search enabled. Keep internal details out. Open the returned links and check that they support the claims.
- A private thread sends the question and recent history to the chosen provider. Clear it before changing providers if you want to keep the histories separate. Reload clears the tab history. Only the edited excerpt is published to the current topic.
- Prototypes are constrained two-state previews. Review the copy and interaction before promoting a version. They do not run arbitrary agent code.

## Record the human results

For each check record **pass / fail / blocked**, elapsed time, what interrupted the conversation and a proposed fix. Put a sanitized summary on mob-39u.14. Keep signals, credentials, transcripts and images out of Beads.

- [ ] Record devices, browsers, network, time to first shared frame and every permission or connection retry.
- [ ] Check cursor, arrow and pin placement at two window sizes. Count missed targets, stale frames and unexpected layout changes.
- [ ] Time the presenter handoff. Confirm one person stopping leaves the other feed live.
- [ ] Record overlapping worker start and finish times, topic changes and how often someone had to pause to manage an agent.
- [ ] Confirm discarded frames and private turns stayed out of the other notebook. Check the published excerpt and version comment.
- [ ] Rate each finding as useful, misleading or redundant. Record which source changed a decision and verify cited pages.
- [ ] Time recovery after departure. Identify any lost notes, drafts, evidence or agent results. Check both branches and the merged finding.

## Repeatable checks

Run `npm run build`, `npm test` and `TEST_WEBRTC=1 npm run test:browser` for local checks with synthetic capture and fixture workers. Use `npm run test:mob` for authenticated synthetic tasks with real workers and public search. Automated tests use Chromium on one machine. Native picker behavior, different networks, audio conversation and human usefulness require the two-person run. Direct mode supports two peers. For larger groups, use the [optional LiveKit setup](livekit-rooms.md).
