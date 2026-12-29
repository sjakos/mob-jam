# Caption timing validation

## Finding

The [Live event reference](https://developers.openai.com/api/reference/resources/live/primary-websocket#session.input_transcript.delta) documents `start_ms` and `end_ms` on input transcript deltas as milliseconds from the beginning of the Live session. It describes fragments in delivery order without complete turns or a transcript-done event. Appended context can have equal start and end. These fields provide a provider timeline, but the reference does not establish a bounded mapping to the browser's audio graph clock or a participant identity.

The application creates a GPT-Live-1.2 WebRTC session in `src/live-session.js`. `src/live-media.js` forwards parsed data channel events unchanged. `src/live-panel.js` consumes the delta text and does not use its timing. `src/voice-graph.js` mixes tracks into a destination and clones the destination track for Live. It does not expose timed per-source speech intervals or a session-clock anchor. A `session.started` receipt time includes transport delay and cannot by itself establish that anchor. The existing synthetic attribution experiment assumes alignment and does not validate it.

## Verification limits

The environment check found no `OPENAI_API_KEY` in the process environment. No credential values were printed and no model request or real audio was sent. A live WebRTC timing test was therefore not performed. The documented fields have not been confirmed on this deployment's data channel. The [Live guide](https://developers.openai.com/api/docs/guides/live) describes the browser and trusted-server session setup.

## Controlled validation protocol

1. With a configured server key, use a local synthetic audio source in place of real microphones and exclude screen capture. Keep the key on the server. Use a fresh session for each run.
2. Generate isolated, alternating and overlapping tones or synthetic speech with known sample positions on the audio graph clock. Include silence, rapid alternation, mute and track replacement. Use synthetic speech if the provider produces no transcript for tones.
3. Collect only event type, numeric start/end, local monotonic receipt time, audio graph clock samples, source generation and known synthetic interval boundaries. Avoid transcript, SDP, credentials and media in logs. Confirm finite, ordered, nonzero ranges for candidate speech fragments. Reject missing, zero-length or stale ranges.
4. Establish the relationship between the session timeline and graph time using known synthetic boundaries across repeated runs. Measure offset, drift and worst observed residual under varying network delay and browser load. A receipt timestamp alone is insufficient. Account for media buffering and timestamp granularity. If the mapping or error bound cannot be established, retain unknown attribution.
5. Test held-out synthetic intervals with overlap and boundary uncertainty expanded by the measured bound. Require continuous coverage by one current, consented, unmuted source and abstain when evidence is ambiguous. Report correct, wrong and unknown separately. Do not enable automatic ownership from timing alone without validating contamination and echo handling.

Until these checks succeed, keep mixed-caption attribution unknown. A provider timestamp is useful evidence for an experiment and does not establish a speaker.
