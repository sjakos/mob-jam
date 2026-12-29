import './theme.css';

const preferenceKey = 'mob-presentation-theme-v1';

export function mountTheme(button) {
  let theme = 'light';
  try {
    if (localStorage.getItem(preferenceKey) === 'dark') theme = 'dark';
  } catch {}

  const apply = () => {
    document.documentElement.dataset.theme = theme;
    button.setAttribute('aria-pressed', String(theme === 'dark'));
    button.textContent = 'Dark theme';
  };
  const toggle = () => {
    theme = theme === 'light' ? 'dark' : 'light';
    apply();
    try { localStorage.setItem(preferenceKey, theme); } catch {}
  };
  button.type = 'button';
  apply();
  button.addEventListener('click', toggle);
  return () => button.removeEventListener('click', toggle);
}
