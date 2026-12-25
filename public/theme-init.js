// Read the stored theme before first paint, so a start into dark mode does not
// flash white. A file rather than an inline script, so the app's CSP can stay
// strict (script-src 'self'). Keep the key in step with src/app/theme.tsx.
try {
  var t = localStorage.getItem('chess-p.theme');
  if (t === 'dark' || (!t && matchMedia('(prefers-color-scheme: dark)').matches)) {
    document.documentElement.dataset.theme = 'dark';
  }
} catch (e) {}
