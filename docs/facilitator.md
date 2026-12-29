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

## Walk through a screen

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

- `npm test` covers mocked API exchange, authentication, duplicate rejection and worker isolation.
- `npm run build && npm run test:browser` uses a local WebRTC peer, synthetic tracks and simulated Live events. No OpenAI media session is created.
- `npm run test:facilitator` after building uses the same local peer and real Hermes and Codex inference on synthetic feedback.
- For the remaining provider check, use the walkthrough with a synthetic window. Verify that the model describes a visible control, the delegation produces a correctable draft, the other replica sees nothing before approval, and both the microphone and screen indicators end on pause. Record only sanitized outcomes in Beads.
