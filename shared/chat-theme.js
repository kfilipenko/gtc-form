// Shared preference for the customer and administrative chat surfaces.
(() => {
  const key = 'chat:user:theme';
  const read = () => { try { return localStorage.getItem(key); } catch { return null; } };
  const apply = value => {
    const theme = value === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    window.dispatchEvent(new CustomEvent('gtc:theme', {detail: theme}));
    return theme;
  };
  const set = value => { const theme = apply(value); try { localStorage.setItem(key, theme); } catch {} return theme; };
  window.GTCChatTheme = Object.freeze({read, apply, set});
  apply(read());
  window.addEventListener('storage', event => { if (event.key === key) apply(event.newValue); });
})();
