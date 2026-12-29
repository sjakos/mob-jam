import './room-shell.css';

export function mountShell(floor) {
  const button = floor.querySelector('[data-focus-stage]');
  const rail = floor.querySelector('#rail');
  function focusStage(active) {
    floor.classList.toggle('focused', active);
    rail.hidden = active;
    button.setAttribute('aria-pressed', String(active));
    button.textContent = active ? 'Exit focus' : 'Focus';
  }
  button.onclick = () => focusStage(!rail.hidden);
  document.querySelector('a[href="#notebook"]').addEventListener('click', () => focusStage(false));
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || !rail.hidden ||
        document.querySelector('dialog[open]') || event.target.closest('input,textarea,select,[contenteditable]')) return;
    focusStage(false);
    button.focus();
  });
  return { focusStage };
}
