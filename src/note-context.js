// Both the approval preview and the gateway use this exact projection.
export const objectives = {
  document: 'Document the approach, decisions, assumptions and unresolved questions.',
  options: 'Compare two concrete options, their trade-offs and a recommended next step.',
  critique: 'Critique the experience and propose a specific improvement and an observable test.',
  prototype: 'Design a two-state interactive preview. In the completed artifact include prototype with four short strings: title, description, action (button label), success (confirmation). No HTML or code.',
  research: 'Research an approved public question and cite primary sources.',
};
export function contextText(notes) {
  return notes.map(n => {
    const location = n.pin ? ' · pin ' + Math.round(n.pin.x * 100) + '% across, ' + Math.round(n.pin.y * 100) + '% down' : '';
    return '[' + (n.topicTitle || n.topic) + ' / ' + n.label + location + '] ' + n.text;
  }).join('\n\n');
}
