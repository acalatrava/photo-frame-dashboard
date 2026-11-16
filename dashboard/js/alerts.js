// Things that make noise or take over the screen: the chime on the hour, alarms, and triggers sent from outside
// (Home Assistant opening a camera when the doorbell rings, an announcement from the panel...).
(function () {
  'use strict';
  var $ = App.$, N = App.native;
  var A = App.alerts = { active: null };
  var fired = {}, snoozed = [], lastTouch = 0, appliedVolume = null;

  function dc() { return (App.backend.cfg && App.backend.cfg.device_config) || {}; }
  function sounds() { return dc().sounds || {}; }
  function alarms() { return (App.backend.cfg && App.backend.cfg.alarms) || []; }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function hm(s) { var p = (s || '00:00').split(':'); return (+p[0]) * 60 + (+p[1]); }
  function ymd(n) { return n.getFullYear() + '-' + two(n.getMonth() + 1) + '-' + two(n.getDate()); }

  document.addEventListener('pointerdown', function () { lastTouch = Date.now(); }, true);

  // ------------------------------------------------------------ the alert card
  function layer() { return $('#alert'); }

  function close() {
    var a = A.active;
    if (!a) return;
    clearInterval(a.loop); clearTimeout(a.stop); clearInterval(a.keep);
    if (a.handle) a.handle.stop();
    App.audio.stopSpeaking();
    App.display.boost(false);
    A.active = null;
    layer().classList.remove('is-open');
    layer().innerHTML = '';
  }

  // o: { title, message, sound, speak, say (what is read aloud when it is not the message), volume, duration_s,
  // snooze_min, kicker, onSnooze, action: { label, run }, full (takes the whole screen) }
  function show(o) {
    close();
    App.magic.stop();
    App.display.boost(true);
    App.display.wake('alert');
    App.resetIdle();
    var a = A.active = { o: o };
    var snooze = o.snooze_min > 0;
    var el = layer();
    el.classList.toggle('is-full', !!o.full);
    el.innerHTML = '<div class="al-card">' +
      '<div class="al-kicker">' + App.icon('bell', 30, 'al-bell') + '<span>' + App.esc(o.kicker || '') + '</span></div>' +
      '<div class="al-title serif">' + App.esc(o.title || '') + '</div>' +
      (o.message && o.message !== o.title ? '<div class="al-msg">' + App.esc(o.message) + '</div>' : '') +
      '<div class="al-actions">' +
      (o.action ? '<button class="al-btn al-btn--solid" data-act>' + App.esc(o.action.label) + '</button>' : '') +
      (snooze ? '<button class="al-btn" data-snooze>' + App.t('al_snooze', { n: o.snooze_min }) + '</button>' : '') +
      '<button class="al-btn' + (o.action ? '' : ' al-btn--solid') + '" data-stop>' + App.t(snooze && !o.action ? 'al_stop' : 'al_close') + '</button></div></div>';
    el.classList.add('is-open');
    el.querySelector('[data-stop]').onclick = close;
    if (o.action) el.querySelector('[data-act]').onclick = function () {
      o.action.run();
      close();
    };
    if (snooze) el.querySelector('[data-snooze]').onclick = function () {
      if (o.onSnooze) o.onSnooze();
      close();
    };

    var vol = o.volume || 80, name = o.sound && o.sound !== 'none' ? o.sound : null;
    function ring() { if (name) { if (a.handle) a.handle.stop(); a.handle = App.audio.play(name, vol); } }
    var spoken = o.say || o.message;
    function say() { if (o.speak && spoken) App.audio.speak(spoken, vol); }
    ring(); say();
    if (name) a.loop = setInterval(ring, Math.max(2500, (App.audio.seconds(name) + 1.5) * 1000));
    if (o.speak && spoken) a.say = setInterval(say, 20000);
    // The frame must not drift off to sleep or fall back to Today while the alert is on.
    a.keep = setInterval(function () { App.display.lastActive = Date.now(); App.resetIdle(); }, 1000);
    if (o.duration_s > 0) a.stop = setTimeout(close, o.duration_s * 1000);
  }
  A.show = show;
  A.close = close;

  // ------------------------------------------------------------ chime on the hour
  function quiet(n, c) {
    if (!c.quiet) return false;
    var m = n.getHours() * 60 + n.getMinutes(), a = hm(c.quiet_start), b = hm(c.quiet_end);
    return a > b ? (m >= a || m < b) : (m >= a && m < b);
  }

  // The three parts are independent: the chime sound (or the spoken time), the strikes of the bell (one per hour on the
  // 12-hour dial, a single one on the half hour) and, on the hour, the scene on the screen. c: { enabled, sound,
  // strikes, scene }
  function chime(hour, minute, c) {
    var name = c.sound, handle = null, lead = 0.3;
    if (c.enabled) {
      if (name === 'speak' && App.audio.speaks()) {
        App.audio.speak(App.t('chime_say', { h: hour, m: minute }), 70);
        lead = 4.5;
      } else {
        if (name === 'speak') name = 'chime';
        handle = App.audio.play(name, 70);
        lead = Math.max(1, handle.seconds - 0.8);
      }
    }
    var count = c.strikes ? (minute === 0 ? (hour % 12 || 12) : 1) : 0;
    if (c.scene && minute === 0) App.magic.start({ hour: hour, count: count, lead: lead, volume: 70, bell: handle });
    else if (count) App.audio.strikes(count, { volume: 70, delay: lead });
  }
  A.chime = chime;

  // ------------------------------------------------------------ chores that have a time
  // A chore with a time takes over the screen when that time comes, unless somebody has ticked it already. A frame
  // that was busy (an alarm, the hourly show) or has just reloaded still reminds within the next few minutes.
  var CHORE_GRACE = 5;
  function choreCfg() {
    return Object.assign({ enabled: true, sound: 'task', volume: 85, duration_s: 15, snooze_min: 10, speak: false }, sounds().chore_alert);
  }
  function personName(id) { return id ? App.person(id).name : ''; }

  function remindChores(items, time) {
    var c = choreCfg(), by = {}, groups = [];
    items.forEach(function (i) {
      if (!by[i.id]) { by[i.id] = { title: i.title, who: [] }; groups.push(by[i.id]); }
      if (i.person) by[i.id].who.push(personName(i.person));
    });
    function line(g) { return g.title + (g.who.length ? ' (' + g.who.join(', ') + ')' : ''); }
    var one = groups.length === 1, title = one ? groups[0].title : App.t('ch_alert_many', { n: groups.length });
    var message = one ? groups[0].who.join(', ') : groups.map(line).join(' · ');
    show({
      kicker: App.t('ch_alert_kicker', { t: time }), title: title, message: message || title,
      full: true, say: one ? line(groups[0]).replace(/[()]/g, '') : title + '. ' + message,
      sound: c.sound, speak: c.speak, volume: c.volume, duration_s: c.duration_s, snooze_min: c.snooze_min,
      action: { label: App.t('ch_alert_done'), run: function () { items.forEach(function (i) { if (!i.test) App.backend.chore(i.id, i.person, true); }); } },
      onSnooze: function () {
        var ids = items.map(function (i) { return i.id + '|' + i.person; });
        setTimeout(function () { againChores(ids, time); }, c.snooze_min * 60000);
      }
    });
  }

  function againChores(ids, time) {
    if (A.active || App.magic.active) { setTimeout(function () { againChores(ids, time); }, 30000); return; }
    var left = window.DATA.chores.items.filter(function (i) { return !i.done && ids.indexOf(i.id + '|' + i.person) >= 0; });
    if (left.length) remindChores(left, time);
  }

  function checkChores(n, stamp) {
    var c = choreCfg(), D = window.DATA.chores;
    if (!c.enabled || D.day !== ymd(n) || A.active || App.magic.active) return;
    var nowMin = n.getHours() * 60 + n.getMinutes(), due = {};
    D.items.forEach(function (i) {
      if (i.done || (i.overdue && !i.mandatory) || !/^\d\d:\d\d$/.test(i.time || '')) return;
      var age = nowMin - hm(i.time);
      if (age >= 0 && age < CHORE_GRACE && !fired['k ' + D.day + ' ' + i.id + ' ' + i.person + ' ' + i.time]) (due[i.time] = due[i.time] || []).push(i);
    });
    var times = Object.keys(due).sort();
    if (!times.length) return;
    due[times[0]].forEach(function (i) { fired['k ' + D.day + ' ' + i.id + ' ' + i.person + ' ' + i.time] = 1; });
    remindChores(due[times[0]], times[0]);
  }
  A.remindChores = remindChores;

  // ------------------------------------------------------------ alarms
  function due(a, n) {
    if (a.time !== two(n.getHours()) + ':' + two(n.getMinutes())) return false;
    if (a.date) return a.date === ymd(n);
    var wd = (n.getDay() + 6) % 7;
    return !a.days || !a.days.length || a.days.indexOf(wd) >= 0;
  }

  function ring(a, n) {
    show({
      kicker: App.t('al_alarm') + ' · ' + a.time, title: a.name || a.message || App.t('al_alarm'), message: a.message,
      sound: a.sound, speak: a.speak, volume: a.volume, duration_s: a.duration_s, snooze_min: a.snooze_min,
      onSnooze: function () { snoozed.push({ alarm: a, at: Date.now() + a.snooze_min * 60000 }); }
    });
  }

  App.on('second', function (n) {
    var stamp = ymd(n) + ' ' + two(n.getHours()) + ':' + two(n.getMinutes()), key;
    var c = sounds().chime;
    if (c && (c.enabled || c.strikes || c.scene) && !A.active && !App.magic.active && (n.getMinutes() === 0 || (c.every === 'half' && n.getMinutes() === 30))) {
      key = 'c ' + stamp;
      if (!fired[key]) { fired[key] = 1; if (!quiet(n, c)) chime(n.getHours(), n.getMinutes(), c); }
    }
    checkChores(n, stamp);
    alarms().forEach(function (a) {
      key = 'a ' + a.id + ' ' + stamp;
      if (!fired[key] && due(a, n)) { fired[key] = 1; ring(a, n); }
    });
    for (var i = snoozed.length - 1; i >= 0; i--) {
      if (Date.now() >= snoozed[i].at) { var s = snoozed.splice(i, 1)[0]; ring(s.alarm, n); }
    }
    var keys = Object.keys(fired);
    if (keys.length > 200) keys.slice(0, 100).forEach(function (k) { delete fired[k]; });
  });

  // ------------------------------------------------------------ triggers from outside
  function showView(p) {
    App.display.wake('trigger');
    App.setMode('day');
    App.closeSheet();
    App.go(p.view, { sync: true });
    if (p.view === 'cameras' && p.camera && App.cameras) App.cameras.open(p.camera);
    App.resetIdle();
    var shownAt = Date.now(), ms = p.duration_s > 0 ? p.duration_s * 1000 : 0;
    App.pin(ms || Infinity);
    if (!ms) return;
    // Back to what the frame was doing once the time is up, unless somebody has started using it.
    setTimeout(function () {
      if (lastTouch > shownAt) return;
      App.pin(0);
      if (App.current === p.view) App.go('home');
      App.resetIdle();
    }, ms);
  }

  App.on('command', function (type, p) {
    if (type !== 'trigger' || !p) return;
    if (p.action === 'wake') App.display.wake('trigger');
    else if (p.action === 'sleep') App.display.sleepNow();
    else if (p.action === 'show_view') showView(p);
    else if (p.action === 'chime') {
      // A test from the panel plays the whole show whatever is switched on, so it can be seen and heard beforehand.
      var now = App.now(), cc = Object.assign({ sound: 'chime' }, sounds().chime, { enabled: true, strikes: true, scene: true });
      chime(p.hour == null ? now.getHours() : p.hour, 0, cc);
    }
    else if (p.action === 'chore') {
      var sample = [{ id: 'test', title: App.t('ch_alert_test'), person: '', time: '', test: true }];
      remindChores(sample, (function (d) { return two(d.getHours()) + ':' + two(d.getMinutes()); })(App.now()));
    }
    else if (p.action === 'alert') {
      show({ kicker: App.t('al_notice'), title: p.message || '', message: p.message, sound: p.sound, speak: !!p.speak,
        volume: p.volume, duration_s: p.duration_s, snooze_min: 0 });
    }
  });

  // ------------------------------------------------------------ volume of the frame
  App.on('config', function () {
    var v = sounds().volume;
    if (v != null && v !== appliedVolume) { appliedVolume = v; N.setVolume(v); }
  });

  App.on('ready', function () {
    layer().addEventListener('click', function (e) { e.stopPropagation(); });
  });
})();
