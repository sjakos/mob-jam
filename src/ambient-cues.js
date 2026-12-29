// Captions are streamed as deltas. Wait for a pause so a later fragment can
// qualify or negate an earlier phrase before it triggers an action.
const PAUSE = 700;
const LIMIT = 1200;
const rules = [
  ['decision', /\b(?:we(?:'ve| have)? (?:decided|agreed)|(?:the|our) decision is|let'?s go with|we(?:'ll| will) go with)\b/i],
  ['park', /\b(?:let'?s (?:park|table|defer)|(?:park|table|defer) (?:this|that|it)|come back to (?:this|that|it))\b/i],
  ['recall', /\b(?:recall|remember|didn't we (?:already )?(?:decide|agree)|what did we (?:decide|agree)|what have we (?:decided|agreed))\b/i],
  ['document', /\b(?:document (?:this|that|it|the)|write (?:this|that|it) down|capture (?:this|that|it)|draft (?:a |the )?(?:document|doc|spec|memo))\b/i],
  ['research', /\b(?:research|look (?:this|that|it) up|investigate|find out|check (?:if|whether)|figure out how)\b/i],
  ['options', /\b(?:explore (?:the )?options|(?:give|show|list|compare|generate) (?:us )?(?:some |the )?options|brainstorm|compare (?:the )?alternatives|what if we (?:did|try|tried|used|changed|moved))\b/i],
  ['critique', /\b(?:critique|challenge (?:this|that|it)|review (?:this|that|it)|poke holes)\b/i]
];
const followUp = /^(?:please\s+)?(?:let'?s (?:park|table|defer) (?:this|that|it)|document (?:this|that|it)|(?:research|critique|review|challenge) (?:this|that|it)|(?:compare|explore) (?:the )?options|what if we (?:did|try|tried|used|changed|moved) (?:the )?opposite)[.!?]*$/i;
const modes = new Set(['document', 'research', 'options', 'critique']);
const negation = /\b(?:not|never|don't|doesn't|didn't|won't|can't|cannot|shouldn't|wouldn't|no need to|do not)\b/i;

export function createCueDetector(onCue) {
  let subject = 0;
  let buffer = '', timer = null, contextTimer = null, previous = '';
  const seen = new Set();
  function clearContext() {
    if (contextTimer !== null) clearTimeout(contextTimer);
    contextTimer = null;
    previous = '';
  }
  function rememberSentence(text) {
    clearContext();
    subject++;
    previous = text.slice(-400);
    contextTimer = setTimeout(clearContext, 15000);
  }
  function flush() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const input = buffer;
    buffer = '';
    for (const sentence of input.split(/(?<=[.!?;])\s+|\n+/)) {
      const text = sentence.trim().replaceAll('’', "'");
      if (!text) continue;
      const context = previous;
      const ambiguous = followUp.test(text);
      // A second short request can still refer to the same subject.
      if (!ambiguous) rememberSentence(text);
      if (negation.test(text.replace(/^didn't we (?:already )?(?:decide|agree)/i, ''))) continue;
      const key = (ambiguous && context ? subject + ':' : '') + text.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ');
      if (seen.has(key)) continue;
      const rule = rules.find(([, pattern]) => pattern.test(text));
      if (!rule) continue;
      const kind = rule[0], mode = modes.has(kind) ? kind : null;
      seen.add(key);
      if (seen.size > 64) seen.delete(seen.values().next().value);
      onCue({ text, kind, mode, agent: mode ? (mode === 'document' ? 'agent-alpha' : 'agent-beta') : null,
        ...(ambiguous && context ? { context } : {}) });
    }
  }
  function push(delta) {
    if (typeof delta !== 'string' || !delta) return;
    buffer = (buffer + delta).slice(-LIMIT);
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(flush, PAUSE);
  }
  function reset() {
    clearContext();
    if (timer !== null) clearTimeout(timer);
    timer = null;
    buffer = '';
    seen.clear();
  }
  return { push, flush, reset };
}
