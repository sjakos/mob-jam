# GPT-Live facilitator · mob-38x

Use one trusted presenter’s machine for this opt-in experiment. The presenter controls what reaches the shared board and which local agents run. The ordinary host, fixture clients and rehearsal commands do not enable the facilitator.

## Start in WSL

Use Node 24, Git and a current Chromium browser with microphone, display capture and H.264 WebRTC support. Install dependencies with `npm ci` on a fresh checkout. Use the existing Hermes and Codex logins if requesting reviews. Live media requires separate OpenAI API access to `gpt-live-1.2`. Both media sessions and worker inference can incur charges.

Set `OPENAI_API_KEY` in the host environment or a private, ignored project-root `.env` file. Never use a Vite-prefixed key. Keep the terminal, token and configuration out of screen shares.

```sh
npm run build
npm run facilitate
```

Open the printed loopback URL and connect **Local agent gateway** with the human bridge token. Treat that token as permission to start paid sessions, publish cards and run workers. Keep it private. Without an API key, **Draft manually** still exercises review and dispatch.

## Room conversations

1. Connect over direct WebRTC or [LiveKit](livekit-rooms.md). Each speaker chooses **Join voice** on **Stage**. Verify that everyone can hear one another. **Mute** silences your microphone for both the room and the facilitator.
2. One host runs the facilitator-enabled server above or the group host with `OPENAI_API_KEY` and connects their local gateway under **Connect**. Only this host needs the key. Leave the screen option off for audio alone. To include a visual, select **Include a tab or window I select** before requesting consent. Watching a shared stage does not automatically send it to OpenAI.
3. **Request consent** counts as the host’s agreement. Everyone else, including muted participants and those outside voice, must choose **Allow for this session**. A decline cancels the request. Pending requests expire after 90 seconds.
4. The host chooses **Start facilitator** and, if requested, selects a tab or window. OpenAI receives one mix of all unmuted room microphones, without system audio or reliable speaker attribution. Captions and suggestions appear privately on the host. Check names and ownership before publishing or dispatching anything to agents.
5. Choose **Withdraw consent** or **Stop facilitator** to end AI while continuing the call. The host stops on receipt. Network delays and data already sent still matter. Mute locally to silence your mic immediately. Grants renew every three seconds and expire after 12 seconds without renewal, checked on pulses. Leaving voice, a roster change or a lost connection ends facilitation. Restarting requires fresh agreement. Votes are never saved.

Use trusted participants. Mob controls its own capture and cannot prevent another participant from recording independently.

## Ambient suggestions

Start with **Suggestion inbox** under the stage. It works without an API key. Put a note about “invitation retries” in Overview, switch to Questions and try **Check text** with “Document the invitation retries.” The inbox should propose Hermes and show the earlier note with the matching terms.

| Cue | Suggested next step |
| --- | --- |
| “We agreed to use a preview.” | Review a decision |
| “Let's park the permission question.” | Save a parked note |
| “Didn't we already decide the invitation retries?” | Revisit related notes |
| “Document the invitation retries.” | Ask Hermes to document the approach |
| “What if we tried batch review?” | Ask Codex to explore alternatives |
| “Critique this layout.” | Ask Codex for a critique and test |
| “Check whether keyboard access is required.” | Review a separate public search question |

With consent and a live session, the browser checks incoming human caption fragments after a 700 ms pause. Quiet mode starts with the assistant's audio muted. This does not mute the microphone or stop provider processing. Assistant replies and screen text do not feed the local cue detector. In a standalone walkthrough only the presenter’s microphone is captured.

The detector uses English phrases and shared word overlap locally. It may miss paraphrases or misread negation. The collapsed inbox holds six suggestions in this tab. Review the destination, edit the text and optionally pick a related note. **Open note** changes focus only when clicked. The proposed destination stays on the topic where the cue was heard.

For a short follow-up like “Let's park that”, the inbox can show the preceding subject as a private hint and use it to find relevant notes. The browser keeps up to 400 characters of the recent subject for 15 seconds. Short follow-ups do not replace it. Each hint disappears after 15 seconds or when you change topics, pause or stop. A typed example must include both sentences in the same submission. Only the editable text is shared, so rewrite vague requests before sharing.

**Share to topic** copies the reviewed text into the shared notebook. **Share and review assignment** also opens the worker selection dialog. Cancelling that dialog leaves the shared note in place. Linking a note does not include its text in an assignment. Select extra evidence explicitly and check the preview before sending. Public research starts with an empty question. If the bridge is still syncing, wait and retry after confirming the note.

Pause retains suggestions and drops unfinished captions. Stop clears pending suggestions and manual input. Previously shared notes remain on connected replicas. Keep the inbox out of any captured window.

## Walk through a screen without a connected room

1. Explain the destinations under **Where the data goes** and get everyone's agreement. The checkbox records your confirmation in the UI only. There is no automatic consent check for new participants. Pause if anyone joins or withdraws permission.
2. Check consent and choose **Start sharing**. Select only a synthetic application tab or window. Allow the microphone. Use headphones. The presenter’s microphone and display go to OpenAI. Meeting audio, remote participants' microphones and system audio are not captured directly.
3. Try “Look at the invite form. Capture a requirement that repeated clicks must not send duplicate invitations. Ask Hermes and Codex for a test.”
4. Check the private draft. A client delegation supplies an ID, so Mob suggests recent caller and assistant transcript fragments. These may be partial, incorrect or include unrelated content. If needed, use **Draft manually**. Rewrite the text, choose the card type and related room object. Discard anything sensitive. Selecting a worker is optional and defaults to off.
5. **Publish card** shares the edited text with the local host and connected room replicas. Selecting workers changes the button to name the requested reviewers. Only this explicit submission starts the selected local CLIs. Check the related card and attributed summaries under **Delegate work**. A spoken request alone cannot start a worker.
6. **Pause** tears down media and clears the recent caption buffer while retaining private drafts. To resume, confirm consent and start a fresh session. **Stop & clear** also removes drafts. Neither action retracts prior publications or cancels approved work. Stop the host with Ctrl+C when finished.

## Data and limits

The host exchanges SDP with [OpenAI Live sessions](https://developers.openai.com/api/reference/resources/live/methods/create/). The browser streams media over WebRTC and receives speech plus [client delegation events](https://developers.openai.com/api/docs/guides/live-delegation). The host keeps the API key server-side. Mob does not record media or store unpublished drafts in Yjs. Provider data policies still apply. Anything visible in the shared window or audible through the mic can reach OpenAI.

Approved text becomes an editable room object linked to the design brief or shared board. Replicas persist shared data in IndexedDB. Each dispatch uses a temporary loopback MCP server with fresh scoped credentials, detached synthetic worktrees and a snapshot of the approved card. The selected CLIs send context to their own providers. They receive no media stream. Results sync to the board. Live receives publication status, not review content. The presenter's host runs both workers when both are selected. Separate participant machines still use the rehearsal workflow.

## Verification

The voice rehearsals in `TEST_WEBRTC=1 npm run test:browser` and `npm run test:group` use synthetic tones in Chromium and a local WebRTC receiver. They check the mix, mute, withdrawal, cancellation during screen selection and private cues. The group run also adds a third participant and requires renewed consent. These checks exercise media transport without testing real microphones or OpenAI transcription.

- `npm test` covers mocked API exchange, authentication, duplicate rejection and worker isolation.
- `npm run build && npm run test:browser` uses a local WebRTC peer, synthetic tracks and simulated Live events. No OpenAI media session is created.
- `npm run test:facilitator` after building uses the same local peer and real Hermes and Codex inference on synthetic feedback.
- For the remaining provider check, use the walkthrough with a synthetic window. Verify that the model describes a visible control, the delegation produces a correctable draft, the other replica sees nothing before approval, and both the microphone and screen indicators end on pause. Record only sanitized outcomes in Beads.
