import { createCueDetector } from './ambient-cues.js';
import { relatedNotes } from './ambient-related.js';
import { mountInbox } from './ambient-inbox.js';
import { askFromNote } from './ask-from-note.js';

export function mountAmbient(container, notebook) {
  let liveTopic, manualCount = 0;
  function suggest(cue, topic) {
    const related = relatedNotes(cue.context || cue.text, notebook.notes());
    inbox.add({ ...cue, topicId: topic.id, topicTitle: topic.title, related });
  }
  const live = createCueDetector(cue => suggest(cue, liveTopic));
  const manual = createCueDetector(cue => {
    manualCount++;
    suggest(cue, notebook.currentTopic());
  });
  function reset() {
    live.reset();
    manual.reset();
    liveTopic = undefined;
  }
  const inbox = mountInbox(container, {
    onClear: reset,
    onOpen: notebook.focus,
    onManual(text) {
      manual.reset();
      manualCount = 0;
      manual.push(text);
      manual.flush();
      return manualCount > 0;
    },
    onApprove(cue) {
      const label = cue.mode ? 'Action' : { decision: 'Decision', park: 'Parked', recall: 'Question' }[cue.kind];
      const id = notebook.add({ text: cue.text, topic: cue.topicId, parentId: cue.relatedId, label });
      if (cue.mode) {
        const notes = notebook.notes();
        askFromNote(notes.find(n => n.id === id), notes, cue);
      }
    },
  });
  notebook.onTopicChange(() => {
    live.flush();
    reset();
    inbox.forgetContext();
  });
  return {
    push(delta) {
      const topic = notebook.currentTopic();
      liveTopic = topic;
      live.push(delta);
    },
    pause() { reset(); inbox.forgetContext(); },
    clear() { inbox.clear(); },
  };
}
