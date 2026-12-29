import test from 'node:test';
import assert from 'node:assert/strict';
import { createCueDetector } from '../src/ambient-cues.js';

test('recognizes fragmented captions and routes workers', () => {
  const cues = [], detector = createCueDetector(cue => cues.push(cue));
  detector.push('Please docu');
  detector.push('ment this.');
  detector.flush();
  detector.push('Compare options.');
  detector.flush();
  assert.deepEqual(cues, [
    { text: 'Please document this.', kind: 'document', mode: 'document', agent: 'agent-alpha' },
    { text: 'Compare options.', kind: 'options', mode: 'options', agent: 'agent-beta' }
  ]);
  detector.reset();
});

test('ignores negation and repeats and resets deduplication', () => {
  const cues = [], detector = createCueDetector(cue => cues.push(cue));
  for (const text of ["Don't research this.", "Let's park this.", "Let's park this."]) {
    detector.push(text); detector.flush();
  }
  assert.equal(cues.length, 1);
  assert.equal(cues[0].kind, 'park');
  assert.equal(cues[0].agent, null);
  detector.reset();
  detector.push("Let's park this."); detector.flush();
  assert.equal(cues.length, 2);
  detector.reset();
});

test('reset discards pending captions', () => {
  const cues = [], detector = createCueDetector(cue => cues.push(cue));
  detector.push('Research this');
  detector.reset(); detector.flush();
  assert.deepEqual(cues, []);
});

test('recognizes decision, recall, research and critique', () => {
  const cues = [], detector = createCueDetector(cue => cues.push(cue));
  for (const text of ['We agreed.', 'What did we decide?', 'Research this.', 'Critique this.']) {
    detector.push(text); detector.flush();
  }
  assert.deepEqual(cues.map(c => c.kind), ['decision', 'recall', 'research', 'critique']);
  detector.reset();
});

test('recognizes indirect questions and keeps negated tasks private', () => {
  const cues = [], detector = createCueDetector(cue => cues.push(cue.kind));
  detector.push("Didn’t we already decide this? What if we did the opposite? We should check whether that's accessible. Don’t research this.");
  detector.flush();
  assert.deepEqual(cues, ['recall', 'options', 'research']);
  detector.reset();
});

test('attaches only the preceding sentence to short cues', () => {
  const cues = [], detector = createCueDetector(cue => cues.push(cue));
  detector.push('The migration is risky. Document this.'); detector.flush();
  assert.equal(cues[0].context, 'The migration is risky.');
  assert.equal(cues[0].text, 'Document this.');
  detector.push("Let's park that."); detector.flush();
  assert.equal(cues[1].context, 'The migration is risky.');
  detector.push('Contractor access expires. Docu');
  detector.push('ment this.'); detector.flush();
  assert.equal(cues[2].context, 'Contractor access expires.');
  detector.reset();
});

test('context expires and reset clears its timer', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const cues = [], detector = createCueDetector(cue => cues.push(cue));
  detector.push('The migration is risky.'); detector.flush();
  t.mock.timers.tick(15001);
  detector.push('What if we did the opposite?'); detector.flush();
  assert.equal(cues[0].context, undefined);
  detector.reset();
  detector.push('Document this.'); detector.flush();
  assert.equal(cues[1].context, undefined);
  detector.reset();
});

test('bounds context to 400 characters', () => {
  const cues = [], detector = createCueDetector(cue => cues.push(cue));
  detector.push('x'.repeat(500) + '. Document this.'); detector.flush();
  assert.equal(cues[0].context.length, 400);
  detector.reset();
});
