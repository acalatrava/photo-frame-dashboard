// Main-thread health. Long tasks are what make a touch screen feel dead, so they are counted and reported with the
// heartbeat; the admin panel shows them next to the frame and a stall can be traced to a time of day.
(function () {
  'use strict';
  var WINDOW_MS = 10 * 60 * 1000, tasks = [];

  function record(ms) {
    var now = Date.now();
    tasks.push([now, ms]);
    while (tasks.length && now - tasks[0][0] > WINDOW_MS) tasks.shift();
  }

  try {
    if (window.PerformanceObserver) {
      new PerformanceObserver(function (list) {
        list.getEntries().forEach(function (e) { record(e.duration); });
      }).observe({ entryTypes: ['longtask'] });
    }
  } catch (e) { /* longtask is not offered by this WebView: the timer below still catches stalls */ }

  // A timer that fires late means the page was busy; this works even where long-task entries do not exist.
  var expected = Date.now() + 1000, lateMax = 0;
  setInterval(function () {
    var late = Date.now() - expected;
    if (late > 250) lateMax = Math.max(lateMax, late);
    expected = Date.now() + 1000;
  }, 1000);

  // Which work is slow: every event and timer callback that takes long is noted by name, and the worst are reported
  // with the heartbeat, so a stall can be traced to the code that caused it instead of guessed at.
  var slow = {};
  function note(label, ms) {
    if (ms < 40) return;
    var s = slow[label] || (slow[label] = { n: 0, max: 0 });
    s.n++;
    if (ms > s.max) s.max = ms;
  }
  function nameOf(fn) { return fn.name || String(fn).replace(/\s+/g, ' ').slice(0, 70); }
  ['setTimeout', 'setInterval'].forEach(function (kind) {
    var original = window[kind];
    window[kind] = function (fn) {
      if (typeof fn !== 'function') return original.apply(window, arguments);
      var args = Array.prototype.slice.call(arguments);
      args[0] = function () {
        var t0 = performance.now();
        try { return fn.apply(this, arguments); } finally { note(kind + ' ' + nameOf(fn), performance.now() - t0); }
      };
      return original.apply(window, args);
    };
  });
  if (App.emit) {
    var emit = App.emit;
    App.emit = function (e) {
      var t0 = performance.now();
      try { return emit.apply(App, arguments); } finally { note('event ' + e, performance.now() - t0); }
    };
  }

  App.perf = {
    report: function () {
      var now = Date.now(), recent = tasks.filter(function (t) { return now - t[0] <= WINDOW_MS; });
      var max = recent.reduce(function (m, t) { return Math.max(m, t[1]); }, 0);
      var out = { long_tasks_10m: recent.length, longest_ms: Math.round(Math.max(max, lateMax)), timer_late_ms: Math.round(lateMax) };
      lateMax = 0;
      out.slow = Object.keys(slow).sort(function (x, y) { return slow[y].max - slow[x].max; }).slice(0, 6).map(function (k) {
        return k + ' x' + slow[k].n + ' max ' + Math.round(slow[k].max) + 'ms';
      });
      slow = {};
      return out;
    }
  };
})();
