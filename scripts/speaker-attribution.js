// Synthetic experiment only. Times are milliseconds on one capture clock.
import { pathToFileURL } from 'node:url';

export function attribute(caption, intervals) {
  if (!caption.aligned || !Number.isFinite(caption.start) || !Number.isFinite(caption.end)
    || caption.end <= caption.start || caption.uncertain || caption.echo || caption.noise) return null;
  const hits = intervals.filter(i => !i.muted && i.generation === caption.generation
    && i.start < caption.end && i.end > caption.start);
  if (hits.some(i => !i.consent)) return null;
  const sources = new Set(hits.map(i => i.source));
  if (sources.size !== 1 || hits.some(i => i.echo || i.noise)) return null;
  // Require continuous speech coverage throughout the caption interval.
  let covered = caption.start;
  for (const i of hits.sort((a, b) => a.start - b.start)) {
    if (i.start > covered) return null;
    covered = Math.max(covered, i.end);
  }
  return covered >= caption.end ? hits[0].source : null;
}

const interval = (source, start, end, extra = {}) => ({
  source, start, end, consent: true, muted: false, generation: 1, ...extra,
});
const caption = (start, end, extra = {}) => ({
  start, end, aligned: true, generation: 1, arrival: end + 300, ...extra,
});

export function fixtures() {
  return [
    { name: 'clean turns', intervals: [interval('A', 0, 900), interval('B', 1000, 1900)],
      captions: [[caption(100, 800), 'A'], [caption(1100, 1800), 'B']] },
    { name: 'delayed arrival', intervals: [interval('A', 0, 900), interval('B', 1000, 1900)],
      captions: [[caption(100, 800, { arrival: 1600 }), 'A'], [caption(1100, 1800, { arrival: 3100 }), 'B']] },
    { name: 'arrival only', intervals: [interval('A', 0, 900), interval('B', 1000, 1900)],
      captions: [[caption(100, 800, { aligned: false, arrival: 1600 }), 'A']] },
    { name: 'overlap', intervals: [interval('A', 0, 900), interval('B', 400, 1100)],
      captions: [[caption(450, 800), null]] },
    { name: 'echo', intervals: [interval('A', 0, 900), interval('B', 100, 900, { echo: true })],
      captions: [[caption(200, 700, { echo: true }), 'A']] },
    { name: 'silence', intervals: [], captions: [[caption(100, 700), null]] },
    { name: 'noise', intervals: [interval('A', 0, 900, { noise: true })],
      captions: [[caption(100, 700, { noise: true }), null]] },
    { name: 'rapid alternation', intervals: [interval('A', 0, 300), interval('B', 300, 600), interval('A', 600, 900)],
      captions: [[caption(100, 250), 'A'], [caption(350, 550), 'B'], [caption(250, 650), null]] },
    { name: 'muted sources', intervals: [interval('A', 0, 900, { muted: true }), interval('B', 0, 900, { consent: false })],
      captions: [[caption(100, 700), null]] },
    { name: 'stale generation', intervals: [interval('A', 0, 900, { generation: 0 })],
      captions: [[caption(100, 700), null]] },
  ];
}

export function run() {
  return fixtures().map(f => {
    const counts = { correct: 0, wrong: 0, unknown: 0 };
    for (const [c, truth] of f.captions) {
      const result = attribute(c, f.intervals);
      counts[result === null ? 'unknown' : result === truth ? 'correct' : 'wrong']++;
    }
    return { name: f.name, ...counts };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.table(run());
}
