import test from 'node:test';
import assert from 'node:assert/strict';
import { parseResearchEvents, researchPublic } from '../scripts/public-research.js';

const events = (searched, result) => [
  ...(searched ? [{ type: 'item.completed', item: { type: 'web_search', query: 'public' } }] : []),
  { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(result) } }
].map(e => JSON.stringify(e)).join('\n');

test('requires observed search and valid HTTPS sources', () => {
  const answer = { summary: 'Finding', sources: ['https://www.w3.org/'] };
  assert.deepEqual(parseResearchEvents(events(true, answer)), answer);
  assert.throws(() => parseResearchEvents(events(false, answer)), /not observed/);
  for (const sources of [[], ['http://example.org'], ['file:///etc/passwd'], ['https://user:pass@example.org']]) {
    assert.throws(() => parseResearchEvents(events(true, { ...answer, sources })), /invalid sources/);
  }
});

test('rejects invalid and aborted requests before spawning', async () => {
  await assert.rejects(researchPublic(''), /public query/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(researchPublic('public query', controller.signal), { name: 'AbortError' });
});
