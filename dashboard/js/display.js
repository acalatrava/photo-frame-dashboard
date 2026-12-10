// Screen policy: brightness, presence/activity wake-up and the sleep timer.
// Priority when deciding whether the screen may sleep: real Home Assistant presence, then the light-sensor
// "activity" inference, then the inactivity schedule. A touch always wins (manual).
(function () {
  'use strict';
  var D = window.DATA, N = App.native;
  var S = App.display = { screen: 'on', dimmed: false, lastActive: Date.now(), lastLightActivity: 0, lastHaPresence: 0, lux: null, brightness: null };

  function cfg() { return (App.backend.cfg && App.backend.cfg.device_config) || {}; }
  function dsp() { return cfg().display || { brightness_mode: 'automatic', brightness_min: 15, brightness_max: 100, brightness_level: 80, rest_dim: false, rest_brightness: 10, inactivity_timeout: 60, screen_off: 'black', night_mode: true, night_start: '22:00', night_end: '07:00', night_brightness: 5 }; }
  function prs() { return cfg().presence || { enabled: true, provider: 'light_sensor', activity_hold_s: 45, ha_hold_seconds: 120 }; }

  function hm(s) { var p = (s || '00:00').split(':'); return (+p[0]) * 60 + (+p[1]); }
  App.isNight = function () {
    var d = dsp();
    if (d.night_mode === false) return false;
    var now = App.now(), m = now.getHours() * 60 + now.getMinutes(), a = hm(d.night_start), b = hm(d.night_end);
    return a > b ? (m >= a || m < b) : (m >= a && m < b);
  };

  // ------------------------------------------------------------ brightness
  function target() {
    var d = dsp();
    if (S.screen !== 'on') return 1;
    if (S.boosted) return Math.max(d.brightness_max, 60);
    var b;
    if (App.isNight() && d.night_mode) b = d.night_brightness;
    else if (d.brightness_mode === 'manual') b = d.brightness_level != null ? d.brightness_level : d.brightness_max;
    else {
      var lux = S.lux == null ? 120 : S.lux;
      var k = Math.max(0, Math.min(1, Math.log(lux + 1) / Math.log(400)));
      b = Math.round(d.brightness_min + (d.brightness_max - d.brightness_min) * k);
    }
    // A screen that stays on while nobody is around may be turned down, never up.
    if (S.dimmed && d.screen_off === 'never' && d.rest_dim) b = Math.min(b, d.rest_brightness);
    return b;
  }
  // Resting with the screen still on: the lowered brightness lasts until somebody touches the frame or it wakes.
  function setDim(on) {
    if (S.dimmed === on) return;
    S.dimmed = on;
    lastSent = null; applyBrightness();
  }
  var lastSent = null;
  // An alert that has to be seen shows at full brightness, whatever the hour or the light in the room.
  S.boost = function (on) {
    if (S.boosted === !!on) return;
    S.boosted = !!on;
    lastSent = null; applyBrightness();
  };
  function applyBrightness() {
    var b = target();
    if (b === lastSent) return;
    lastSent = b;
    S.brightness = b;
    N.setBrightness(b);
  }
  // Sent again every minute: a request that was lost on the way (or undone by Android) must not outlast it.
  App.on('minute', function () { lastSent = null; applyBrightness(); });

  // ------------------------------------------------------------ black-out / sleep / wake
  function overlay() {
    var el = document.getElementById('blackout');
    if (!el) {
      el = document.createElement('div');
      el.id = 'blackout';
      document.getElementById('stage').appendChild(el);
    }
    if (!el.dataset.bound) {
      el.dataset.bound = '1';
      el.addEventListener('pointerdown', function (e) { e.preventDefault(); S._wakeTouch = Date.now(); S.wake('touch'); });
    }
    return el;
  }
  S.sleep = function (how) {
    if (S.screen !== 'on') return;
    S.dimmed = false;
    how = how || dsp().screen_off;
    if (how === 'never') return;
    var done = how === 'off' ? N.sleep('off') : false;
    S.screen = done ? 'off' : 'black';
    overlay().classList.add('is-on');
    lastSent = null; applyBrightness();
    App.emit('screen', S.screen);
  };
  // After waking, taps that arrive while the page is still catching up are dropped instead of pressing whatever
  // appears under the finger a moment later (they may have been queued during a long task).
  var settling = false, settleTimer = 0;
  function settle() {
    settling = true;
    clearTimeout(settleTimer);
    settleTimer = setTimeout(function () { settling = false; }, 3000);
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        clearTimeout(settleTimer);
        settleTimer = setTimeout(function () { settling = false; }, 400);
      });
    });
  }
  ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'mousedown', 'mouseup', 'click'].forEach(function (type) {
    document.addEventListener(type, function (e) {
      if (settling) { e.stopPropagation(); e.preventDefault(); }
    }, true);
  });

  // The screen is lit first; the rest of the work follows once it is visible.
  S.wake = function (why) {
    S.lastActive = Date.now();
    if (S.dimmed) setDim(false);
    if (S.screen === 'on') return;
    var was = S.screen;
    S.screen = 'on';
    if (was === 'off') N.wake();
    overlay().classList.remove('is-on');
    lastSent = null; applyBrightness();
    if (why === 'touch') settle();
    if (was !== 'off') setTimeout(N.wake, 0);
    if (why !== 'touch' && App.mode === 'day') { App.setMode(App.isNight() ? 'night' : 'ambient'); }
    App.emit('screen', 'on');
  };

  // The frame goes to rest the way the settings say; a screen set to stay on dims if it can, and only otherwise goes dark.
  S.sleepNow = function () {
    var d = dsp();
    if (d.screen_off === 'never' && d.rest_dim && S.screen === 'on') { setDim(true); return; }
    S.sleep(d.screen_off === 'never' ? 'black' : d.screen_off);
  };

  // ------------------------------------------------------------ presence inputs
  function usesLight() { var p = prs(); return p.enabled !== false && (p.provider === 'light_sensor' || p.provider === 'combined'); }
  function usesHa() { var p = prs(); return p.enabled !== false && (p.provider === 'homeassistant' || p.provider === 'combined'); }

  App.on('native:activity', function (p) {
    if (!usesLight()) return;
    S.lastLightActivity = Date.now();
    App.emit('activity', p);
    S.wake('activity');
  });
  App.on('presence', function () {
    if (!usesHa()) return;
    if (D.presence.ha_active === true) { S.lastHaPresence = Date.now(); S.wake('ha'); }
  });
  // A knock on a frame whose screen is really off: that state reports no touches, the accelerometer does.
  App.on('native:tap', function () {
    if (S.screen === 'off' && dsp().wake_on_tap !== false) S.wake('touch');
  });
  // A sharp drop to almost no light means the room light was switched off: nobody needs the screen.
  App.on('native:lights_off', function () {
    if (prs().sleep_on_lights_off === false) return;
    if (Date.now() - (S.lastTouch || 0) < 10000 || (App.alerts && App.alerts.active)) return;
    S.sleepNow();
  });
  App.on('native:lux', function (p) {
    S.lux = p.lux;
    var now = Date.now();
    if (!S._bt || now - S._bt > 2000) { S._bt = now; applyBrightness(); }
  });

  document.addEventListener('pointerdown', function () { S.lastActive = S.lastTouch = Date.now(); if (S.dimmed) setDim(false); }, true);

  // The touch that wakes the screen must not also press whatever is under the finger.
  document.addEventListener('click', function (e) {
    if (S._wakeTouch && Date.now() - S._wakeTouch < 800) { e.stopPropagation(); e.preventDefault(); S._wakeTouch = 0; }
  }, true);

  // ------------------------------------------------------------ sleep timer
  function resting(d, now) {
    if (now - S.lastActive < d.inactivity_timeout * 1000) return false;
    var p = prs();
    if (usesHa() && (D.presence.ha_active === true || now - S.lastHaPresence < (p.ha_hold_seconds || 120) * 1000)) return false;
    if (usesLight() && now - S.lastLightActivity < (p.activity_hold_s || 45) * 1000) return false;
    return true;
  }
  App.on('second', function () {
    if (S.screen !== 'on') return;
    var d = dsp();
    if (App.mode === 'day') return;
    if (d.screen_off === 'never') { if (d.rest_dim && resting(d, Date.now())) setDim(true); return; }
    if (resting(d, Date.now())) S.sleep(d.screen_off);
  });

  // A page that reloads while the shell has the screen really off must not believe it is lit: it could never be woken.
  App.on('ready', function () {
    if (N.screenState() !== 'off') return;
    S.screen = 'off';
    overlay().classList.add('is-on');
    lastSent = null; applyBrightness();
    App.emit('screen', 'off');
  });

  // ------------------------------------------------------------ configuration + remote commands
  App.on('config', function (c) {
    var dc = c.device_config || {};
    if (dc.layout) { App.idle.home = dc.layout.home_after_s; App.idle.ambient = dc.layout.ambient_after_s; }
    N.applyConfig(dc);
    lastSent = null; applyBrightness();
    if (dc.layout && dc.layout.default_view && !S._startView) { S._startView = true; if (App.views[dc.layout.default_view]) App.go(dc.layout.default_view); }
  });
  App.on('command', function (type) {
    if (type === 'wake') S.wake('command');
    else if (type === 'sleep') S.sleepNow();
    else if (type === 'reload') { N.available ? N.reload() : location.reload(); }
    else if (type === 'restart') { N.available ? N.restart('remote') : location.reload(); }
    else if (type === 'identify') App.toast(App.t('identify_toast', { name: App.esc((App.backend.cfg && App.backend.cfg.device.name) || '') }), { icon: 'bell', ms: 8000 });
  });
})();
