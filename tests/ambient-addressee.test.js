import test from 'node:test';
import assert from 'node:assert/strict';
import { createCueDetector, resolveAddressee } from '../src/ambient-cues.js';

const people = [
  { participantId: 'sam', label: 'Sam' },
  { participantId: 'lee', label: 'Lee', local: true },
];

test('resolves explicit recipient and worker requests', () => {
  for (const text of [
    'Sam, please have Codex compare designs',
    'Sam, ask your Codex to explore alternatives',
    "Sam's Codex, research this",
    "Please ask Sam's Codex to research this",
  ]) {
    const address = resolveAddressee(text, people);
    assert.equal(address.targetId, 'sam');
    assert.equal(address.worker, 'Codex');
    const cues = [], detector = createCueDetector(cue => cues.push(cue));
    detector.push(text); detector.flush();
    assert.equal(cues.length, 1, text);
    detector.reset();
  }
});

test('my worker requires explicit speaker evidence and unique roster entries', () => {
  assert.equal(resolveAddressee('My worker, research this', people).targetId, null);
  assert.equal(resolveAddressee('My worker, research this', people, 'sam').targetId, 'sam');
  assert.equal(resolveAddressee('Sam, research this', [...people, { participantId: 'other', label: 'Sam' }]).targetId, null);
  assert.equal(resolveAddressee('Your Codex, research this', people, 'sam').targetId, null);
  assert.equal(resolveAddressee('Document this.', people), null);
  assert.equal(resolveAddressee('Sam said research this.', people), null);
  assert.equal(resolveAddressee('Please ask Sam to research this', people).targetId, 'sam');
  assert.equal(resolveAddressee('Sam, could you review this?', people).targetId, 'sam');
});

test('mixed and missing caption evidence cannot identify the speaker', () => {
  const cues = [], detector = createCueDetector(cue => cues.push(cue));
  detector.push('My worker, ', { speakerId: 'sam' });
  detector.push('research this.', { speakerId: 'lee' });
  detector.flush();
  assert.equal(cues[0].speakerId, undefined);
  detector.push('My agent, ', { speakerId: 'sam' });
  detector.push('document this.'); detector.flush();
  assert.equal(cues[1].speakerId, undefined);
  detector.push('My worker, critique this.', { speakerId: 'sam' }); detector.flush();
  assert.equal(cues[2].speakerId, 'sam');
  detector.reset();
});

test('quoted or reported instructions do not become proposals', () => {
  const cues = [], detector = createCueDetector(cue => cues.push(cue));
  detector.push('She said, “Sam, research this.”');
  detector.flush();
  detector.push('Sam said to research this.');
  detector.flush();
  assert.equal(cues.length,0);
  detector.reset();
});
