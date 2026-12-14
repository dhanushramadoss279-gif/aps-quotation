// Runs before the page is drawn (blocking script in <head>), so there is no white flash in dark mode.
// Choice: localStorage "aps-theme" = "light" | "dark" | "system" (default "system" = follow the device).
(function () {
  var choice = 'system';
  try { var v = localStorage.getItem('aps-theme'); if (v === 'light' || v === 'dark' || v === 'system') choice = v; } catch (e) { /* storage blocked */ }
  var dark = choice === 'dark' || (choice === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
})();
