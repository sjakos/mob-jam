// Workspace runs on its own origin. Never attach Local state or credentials to its URL.
export function workspaceDestination(value, localOrigin) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (!(url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) || url.hostname === new URL(localOrigin).hostname ||
      url.username || url.password || url.search || url.hash) return null;
    return url.href;
  } catch { return null; }
}
