// Search only visible shared records and local navigation commands.
export function mountCommands(button, { shell, inspector, notebook, activity }) {
  const dialog = document.createElement('dialog');
  dialog.id = 'commands';
  dialog.setAttribute('aria-label', 'Room commands');
  dialog.innerHTML = `<div class="row">
    <input aria-label="Find a person, topic or shared item" placeholder="Search room or jump to…">
    <button type="button">Close</button></div>
    <div class="command-results"></div>`;
  document.body.append(dialog);
  const input = dialog.querySelector('input');
  const list = dialog.querySelector('.command-results');
  let origin;
  const jump = target => {
    shell.focusStage(false);
    if (!document.querySelector('#inspector').hidden) document.querySelector('#inspector [data-back]').click();
    target.focus();
  };
  function render() {
    const items = [
      ['Stage · Toggle focus', () => {
        const focus = document.querySelector('[data-focus-stage]');
        focus.click();
        focus.focus();
      }],
      ['Notebook · Compose', () => jump(document.querySelector('[data-nb-text]'))],
      ['Activity · Shared updates', () => jump(document.querySelector('.mob-feed-viewport'))],
    ];
    for (const chip of document.querySelectorAll('.people-chip')) {
      items.push(['People · ' + chip.querySelector('strong').textContent, () => {
        if (chip.getAttribute('aria-expanded') !== 'true') chip.click();
        chip.focus();
      }]);
    }
    for (const topic of notebook.topics()) {
      items.push(['Topic · ' + topic.title, () => {
        notebook.switchTopic(topic.id);
        jump(document.querySelector('[data-nb-text]'));
      }]);
    }
    for (const e of activity().all) {
      const kind = ({'agent-alpha':'Hermes', 'agent-beta':'Codex'})[e.agentId] || e.kind;
      items.push([kind + ' · ' + e.title, () => inspector.inspect(e.id, origin)]);
    }
    const query = input.value.trim().toLowerCase();
    const matches = items.filter(([name]) => name.toLowerCase().includes(query));
    list.replaceChildren();
    for (const [name, choose] of matches.slice(0, 60)) {
      const option = document.createElement('button');
      option.type = 'button';
      option.textContent = name;
      option.onclick = () => { dialog.close(); choose(); };
      list.append(option);
    }
    if (!matches.length) list.textContent = 'No matches in this room.';
    else if (matches.length > 60) list.append('Refine your search to see more.');
    list.scrollTop = 0;
  }
  function open() {
    origin = document.activeElement === document.body ? button : document.activeElement;
    input.value = '';
    render();
    dialog.showModal();
    input.focus();
  }
  button.onclick = open;
  dialog.querySelector('button').onclick = () => dialog.close();
  input.oninput = render;
  dialog.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.target === input && event.key === 'Enter') {
      event.preventDefault();
      list.querySelector('button')?.click();
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const options = [input, ...list.querySelectorAll('button')];
      const i = options.indexOf(document.activeElement);
      options[(i + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length].focus();
    }
  });
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey ||
        !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k' ||
        event.target.closest('input,textarea,select,[contenteditable]') || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    open();
  });
}
