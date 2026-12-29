# Mixed caption attribution experiment

Run `node scripts/speaker-attribution.js` and `node --test tests/speaker-attribution.test.js`.

## Current path

The room voice graph connects local and remote tracks to one Web Audio bus. Its
`mix()` returns a clone of the destination audio track. Live sends this track
through one WebRTC sender. The data channel forwards parsed events unchanged to
the panel. The panel appends `session.input_transcript.delta` to a text buffer
and passes deltas to the ambient detector. This path does not associate input
deltas with a capture-clock interval or participant track. Event receipt time
includes unknown transport and transcription delay. Output transcript deltas
are facilitator speech and cannot identify a human requester.

Per-track activity before mixing could provide candidate intervals, subject to
consent, mute state and track generation. Activity alone cannot establish which
part of the mixed transcript corresponds to an interval. The current event
handler does not consume a reliable alignment clock. No provider requests or
real audio were used in this experiment.

## Controlled results

Each row counts caption segments. Correct means the suggested source matches
the fixture's source. Wrong means a different source was suggested. Unknown
includes deliberate abstention even when the fixture has a known source.

| Fixture | Correct | Wrong | Unknown |
| --- | ---: | ---: | ---: |
| Clean turns | 2 | 0 | 0 |
| Delayed arrival | 2 | 0 | 0 |
| Arrival only | 0 | 0 | 1 |
| Overlap | 0 | 0 | 1 |
| Echo | 0 | 0 | 1 |
| Silence | 0 | 0 | 1 |
| Noise | 0 | 0 | 1 |
| Rapid alternation | 2 | 0 | 1 |
| Muted sources | 0 | 0 | 1 |
| Stale generation | 0 | 0 | 1 |
| Total | 6 | 0 | 8 |

The experiment assumes an aligned caption start and end on the same clock as
speech intervals, trustworthy speech and contamination labels, and that muted
tracks are excluded from the mix. It requires one source with continuous
coverage and abstains on overlap, gaps, unconsented audible sources, echo,
noise and stale evidence. Clean-turn coverage is 2/2. Delayed arrivals have
2/2 coverage with alignment; changing arrival time alone never changes the
result. Rapid alternation has 2/3 coverage because the crossing segment is
ambiguous. These synthetic cases cannot establish real-world error rates or
validate the assumed alignment and contamination labels.

## Integration decision

Return unknown for the current mixed Live captions unless a verified provider
clock and segment boundaries can be mapped to the capture clock with bounded
uncertainty. Do not assign from receipt time, loudest track, endpoint identity
or text. Preserve unknown through request detection and require explicit
human selection before proposing an owned worker. In a future aligned path,
account for clock uncertainty at boundaries, echo, dropped samples, consent
withdrawal and generation changes, then validate against recorded or controlled
replays before integration. Separate per-source transcription is an alternative
requiring explicit privacy and cost review because it changes what is sent and
how many streams are processed.
