try {
  var pref = localStorage.appearance || 'dusk';
  var dark = matchMedia('(prefers-color-scheme: dark)').matches;
  var theme = pref === 'dawn' ? 'light' : pref === 'dusk' ? 'dark' : (dark ? 'dark' : 'light');
  document.documentElement.dataset.theme = theme;
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = theme === 'light' ? '#fff1e4' : '#2a1240';
} catch (e) {}
