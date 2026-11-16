// Keeping a frame that never gets switched off in good shape. A page that has been running for days slowly gets
// heavier (images, sounds, redraws), so once a night, when nobody is around, it is reloaded: a fresh page is what
// "restarting the app" did by hand, without anybody having to remember it.
(function () {
  'use strict';
  var BORN = Date.now();
  var MIN_AGE_MS = 6 * 3600 * 1000, QUIET_MS = 10 * 60 * 1000;

  App.health = {
    // Numbers that show whether the page grows over time; they travel with the heartbeat.
    report: function () {
      var out = { page_age_s: Math.round((Date.now() - BORN) / 1000), dom_nodes: document.getElementsByTagName('*').length };
      if (performance && performance.memory) out.heap_mb = Math.round(performance.memory.usedJSHeapSize / 1048576);
      return out;
    }
  };

  App.on('minute', function (n) {
    if (n.getHours() < 3 || n.getHours() >= 5) return;
    if (Date.now() - BORN < MIN_AGE_MS) return;
    if ((App.alerts && App.alerts.active) || (App.magic && App.magic.active)) return;
    if (Date.now() - (App.display.lastTouch || 0) < QUIET_MS) return;
    if (App.native.available) App.native.reload(); else location.reload();
  });
})();
