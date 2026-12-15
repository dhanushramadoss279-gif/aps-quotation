// Runs before the page is drawn (blocking script in <head>), so there is no white flash in dark mode.
// Choice: localStorage "aps-theme" = "dark" turns dark mode on; anything else (or nothing) is light.
(function () {
  var dark = false;
  try { dark = localStorage.getItem('aps-theme') === 'dark'; } catch (e) { /* storage blocked */ }
  document.documentElement.classList.toggle('dark', dark);
})();
