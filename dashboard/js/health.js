// Health of a frame that is never switched off. The shell restarts the whole app when this page stops answering (see
// Watchdog.java); the page's part is to say that it is alive, to acknowledge touches, and to report how heavy it has grown.
(function () {
  'use strict';
  var BORN = Date.now();

  App.health = {
    // Numbers that show whether the page grows over time; they travel with the heartbeat.
    report: function () {
      var out = { page_age_s: Math.round((Date.now() - BORN) / 1000), dom_nodes: document.getElementsByTagName('*').length };
      if (performance && performance.memory) out.heap_mb = Math.round(performance.memory.usedJSHeapSize / 1048576);
      return out;
    }
  };

  if (!App.native.available) return;
  // A touch that reaches the page is acknowledged before anything else can swallow it. If touches arrive in the
  // shell and never here, the shell knows the page is stuck.
  window.addEventListener('pointerdown', function () { App.native.touched(); }, true);
  setInterval(function () { App.native.alive(); }, 5000);
  App.native.alive();
})();
