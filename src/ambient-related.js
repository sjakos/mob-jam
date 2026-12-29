const stop = new Set(`about after again also another around because been before being between both could does doing each even first from have here into just like more most must need only other over same should some such than that their them then there these they this those through under using very want were what when where which while will with would your yours note notes topic shared should make help work team idea ideas`.split(/\s+/));

function terms(value) {
  return new Set((String(value || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .filter(word => word.length >= 4 && !stop.has(word)));
}

// Only compare note text. Topic names alone can produce misleading matches.
export function relatedNotes(text, notes) {
  const query = terms(text);
  if (query.size < 2 || !Array.isArray(notes)) return [];
  const candidates = notes.filter(note => note && typeof note.text === 'string' && note.text !== text);
  const documents = candidates.map(note => ({ note, words: terms(note.text) }));
  const frequency = new Map();
  for (const { words } of documents) {
    for (const word of words) frequency.set(word, (frequency.get(word) || 0) + 1);
  }
  return documents.map(({ note, words }) => {
    const overlap = [...query].filter(word => words.has(word))
      .sort((a, b) => frequency.get(a) - frequency.get(b) || a.localeCompare(b, 'en'));
    const score = overlap.reduce((sum, word) => sum + Math.log(1 + (documents.length + 1) / frequency.get(word)), 0);
    return { note, overlap, score };
  }).filter(({ overlap }) => overlap.length >= 2)
    .sort((a, b) => b.score - a.score || String(a.note.id).localeCompare(String(b.note.id), 'en'))
    .slice(0, 3)
    .map(({ note, overlap }) => ({ note, reason: 'Shared terms: ' + overlap.slice(0, 3).join(', ') }));
}
