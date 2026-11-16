// Sounds, made on the fly with Web Audio so nothing has to be bundled or downloaded, plus text to speech.
(function () {
  'use strict';
  var N = App.native, ctx = null;

  function context() {
    if (!ctx) {
      var C = window.AudioContext || window.webkitAudioContext;
      if (!C) return null;
      try { ctx = new C(); } catch (e) { return null; }
    }
    if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
    return ctx;
  }
  // A running audio context keeps a thread busy rendering silence, which a small tablet feels all day. It is put to
  // sleep a little after the last sound and wakes up with the next one.
  var awakeUntil = 0, idleTimer = 0;
  function keepAwake(seconds) {
    awakeUntil = Math.max(awakeUntil, Date.now() + seconds * 1000 + 15000);
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function () {
      if (Date.now() < awakeUntil) { keepAwake(0); return; }
      if (ctx && ctx.state === 'running' && ctx.suspend) { try { ctx.suspend(); } catch (e) { /* stays on */ } }
    }, awakeUntil - Date.now() + 500);
  }
  // Browsers (not the kiosk) only allow sound after a touch.
  document.addEventListener('pointerdown', function () { if (!ctx) { context(); keepAwake(0); } }, true);

  var BELL = [[1, 1], [2.4, 0.55], [4.1, 0.28], [6.2, 0.12]];
  var SOFT = [[1, 1], [2, 0.25]];
  var DING = [[1, 1], [2.4, 0.4], [3.1, 0.12]];

  // A voice is [frequency, start (s), length (s), gain, partials, wave].
  var SOUNDS = {
    chime: function () {
      return [[784, 0, 2.2, 0.5, BELL], [659, 0.6, 2.2, 0.5, BELL], [523, 1.2, 2.2, 0.5, BELL], [392, 1.8, 3.2, 0.55, BELL]];
    },
    bell: function () {
      return [[587, 0, 3.2, 0.6, BELL], [587, 1.5, 3.2, 0.45, BELL]];
    },
    soft: function () {
      return [[523, 0, 1.4, 0.5, SOFT, 'triangle'], [784, 0.35, 1.8, 0.45, SOFT, 'triangle']];
    },
    beep: function () {
      return [[1000, 0, 0.16, 0.5, [[1, 1]], 'square'], [1000, 0.28, 0.16, 0.5, [[1, 1]], 'square'], [1000, 0.56, 0.16, 0.5, [[1, 1]], 'square']];
    },
    // The tune of a chore that is due: a quick climb, a bright ding, then a short answer.
    task: function () {
      var up = [[659, 0], [880, 0.16], [1175, 0.32]], v = up.map(function (n) { return [n[0], n[1], 0.24, 0.45, SOFT, 'triangle']; });
      v.push([1568, 0.5, 1.5, 0.5, DING]);
      v.push([1175, 1.45, 0.22, 0.4, SOFT, 'triangle'], [1568, 1.62, 1.6, 0.5, DING]);
      return v;
    },
    melody: function () {
      var n = [523, 659, 784, 1047, 784, 1047], v = [];
      n.forEach(function (f, i) { v.push([f, i * 0.28, i === n.length - 1 ? 1.6 : 0.5, 0.45, SOFT, 'triangle']); });
      return v;
    }
  };
  var LENGTH = { chime: 5, bell: 4.7, soft: 2.2, beep: 0.8, melody: 3.2, task: 3.3 };

  // Returns the moment (on the audio clock) the last partial dies away.
  function voice(c, out, v, t0) {
    var f = v[0], start = t0 + v[1], len = v[2], gain = v[3], parts = v[4], wave = v[5] || 'sine', last = start;
    parts.forEach(function (p) {
      var o = c.createOscillator(), g = c.createGain();
      o.type = wave;
      o.frequency.value = f * p[0];
      var peak = gain * p[1] * 0.5, end = start + len / (p[0] > 3 ? 2.5 : 1);
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(peak, start + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, end);
      o.connect(g); g.connect(out);
      o.start(start); o.stop(end + 0.05);
      last = Math.max(last, end + 0.05);
    });
    return last;
  }

  // Plays a named sound at a volume from 1 to 100 and returns a handle whose stop() fades it out.
  function play(name, volume) {
    var c = context();
    if (!c || !SOUNDS[name]) return { stop: function () {}, seconds: 0 };
    var out = c.createGain();
    out.gain.value = Math.max(0.02, Math.min(1, (volume == null ? 70 : volume) / 100));
    out.connect(c.destination);
    var t0 = c.currentTime + 0.05, ends = t0;
    SOUNDS[name]().forEach(function (v) { ends = Math.max(ends, voice(c, out, v, t0)); });
    // Nothing is left to hear once the last partial has ended, so the node leaves the graph by itself.
    var secs = ends - c.currentTime;
    keepAwake(secs);
    setTimeout(function () { try { out.disconnect(); } catch (e) { /* already gone */ } }, secs * 1000 + 600);
    return {
      seconds: LENGTH[name],
      stop: function () {
        try { out.gain.setTargetAtTime(0.0001, c.currentTime, 0.05); setTimeout(function () { out.disconnect(); }, 400); } catch (e) { /* already gone */ }
      }
    };
  }

  // ------------------------------------------------------------ bell strikes
  // Risset's classic bell: eleven inharmonic partials, the upper ones loud but short-lived and a couple of pairs a hertz
  // or two apart so the tone slowly beats. Each row is [frequency ratio, offset in Hz, amplitude, duration factor].
  // A clapper tick opens every strike and a small room closes it. The strikes are scheduled a little ahead
  // on the audio clock so a busy page cannot make them stutter.
  var PARTIALS = [[0.56, 0, 1, 1], [0.56, 1, 0.67, 0.9], [0.92, 0, 1, 0.65], [0.92, 1.7, 1.8, 0.55], [1.19, 0, 2.67, 0.325], [1.7, 0, 1.67, 0.35],
    [2, 0, 1.46, 0.25], [2.74, 0, 1.33, 0.2], [3, 0, 1.33, 0.15], [3.76, 0, 1, 0.1], [4.07, 0, 1.33, 0.075]];
  var PRIME = 349;
  var STRIKE_GAP = 2.6, STRIKE_TAIL = 8;
  var noise = null;

  function noiseBuffer(c) {
    if (!noise || noise.sampleRate !== c.sampleRate) {
      noise = c.createBuffer(1, Math.floor(c.sampleRate * 0.3), c.sampleRate);
      var d = noise.getChannelData(0);
      for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    return noise;
  }
  // A light stone room: three short delays that feed back on themselves. Far cheaper than a convolution reverb, which
  // is what a small tablet struggles with when the screen is busy as well.
  function roomSend(c, wet) {
    var input = c.createGain(), tone = c.createBiquadFilter();
    tone.type = 'lowpass'; tone.frequency.value = 3200;
    input.connect(tone);
    [0.037, 0.053, 0.071].forEach(function (d) {
      var line = c.createDelay(0.2), back = c.createGain();
      line.delayTime.value = d; back.gain.value = 0.58;
      tone.connect(line); line.connect(back); back.connect(line); line.connect(wet);
    });
    return input;
  }

  function strike(c, out, t, vel, long) {
    var bus = c.createGain();
    bus.gain.value = vel;
    bus.connect(out);
    var life = long ? 12 : 8;
    PARTIALS.forEach(function (p) {
      var o = c.createOscillator(), g = c.createGain(), end = t + life * p[3];
      o.type = 'sine';
      o.frequency.value = PRIME * p[0] + p[1];
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(p[2] * 0.08, t + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, end);
      o.connect(g); g.connect(bus);
      o.start(t); o.stop(end + 0.05);
    });
    var tick = c.createBufferSource(), bp = c.createBiquadFilter(), tg = c.createGain();
    tick.buffer = noiseBuffer(c);
    bp.type = 'bandpass'; bp.frequency.value = 2600; bp.Q.value = 1.2;
    tg.gain.setValueAtTime(0.35, t);
    tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    tick.connect(bp); bp.connect(tg); tg.connect(bus);
    tick.start(t); tick.stop(t + 0.08);
  }

  // opts: { volume (1-100), delay (s before the first strike), onStrike(i) }. The handle's stop() fades everything out.
  function strikes(count, opts) {
    opts = opts || {};
    var c = context();
    var total = (opts.delay || 0) + Math.max(0, count - 1) * STRIKE_GAP + STRIKE_TAIL;
    if (!c || count < 1) return { stop: function () {}, seconds: 0 };
    var out = c.createGain(), dry = c.createGain(), wet = c.createGain(), send = roomSend(c, wet);
    keepAwake(total);
    out.gain.value = Math.max(0.02, Math.min(1, (opts.volume == null ? 70 : opts.volume) / 100));
    dry.gain.value = 0.9; wet.gain.value = 0.22;
    out.connect(dry); out.connect(send);
    dry.connect(c.destination); wet.connect(c.destination);

    var start = c.currentTime + 0.1 + (opts.delay || 0), next = 0, timers = [], done = false;
    function schedule() {
      while (next < count) {
        var t = start + next * STRIKE_GAP + (next ? (Math.random() - 0.5) * 0.08 : 0);
        if (t - c.currentTime > 1.5) return;
        var i = next++;
        strike(c, out, Math.max(t, c.currentTime + 0.02), 0.85 + Math.random() * 0.15, i === count - 1);
        if (opts.onStrike) announce(i, Math.max(0, (t - c.currentTime) * 1000));
      }
      clearInterval(pump);
    }
    function announce(i, ms) { timers.push(setTimeout(function () { if (!done) opts.onStrike(i); }, ms)); }
    var pump = setInterval(schedule, 400);
    schedule();
    // The room's echoes feed back on themselves, so every node is taken out of the graph once the bell has rung out;
    // left connected they would keep being processed for as long as the page lives.
    function release() {
      [out, dry, wet, send].forEach(function (n) { try { n.disconnect(); } catch (e) { /* already gone */ } });
    }
    var gone = setTimeout(release, (total + 3) * 1000);
    return {
      seconds: total,
      stop: function () {
        done = true; clearInterval(pump); timers.forEach(clearTimeout); clearTimeout(gone);
        try { out.gain.setTargetAtTime(0.0001, c.currentTime, 0.12); } catch (e) { /* already gone */ }
        setTimeout(release, 1200);
      }
    };
  }

  // Text to speech: the Android engine when the frame has one, the browser's own otherwise (desktop preview).
  function speak(text, volume) {
    if (!text) return false;
    var lang = App.locale || 'es-ES';
    if (N.available && !N.ttsMissing()) { N.speak(text, lang, volume == null ? 80 : volume); return true; }
    if (window.speechSynthesis && window.SpeechSynthesisUtterance) {
      try {
        var u = new window.SpeechSynthesisUtterance(text);
        u.lang = lang; u.volume = Math.max(0.05, Math.min(1, (volume == null ? 80 : volume) / 100));
        window.speechSynthesis.cancel(); window.speechSynthesis.speak(u);
        return true;
      } catch (e) { /* no voice installed */ }
    }
    return false;
  }
  function stopSpeaking() {
    if (N.available) N.stopSpeaking();
    try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) { /* ignore */ }
  }

  App.audio = {
    names: Object.keys(SOUNDS), play: play, strikes: strikes, STRIKE_GAP: STRIKE_GAP, STRIKE_TAIL: STRIKE_TAIL, speak: speak, stopSpeaking: stopSpeaking,
    seconds: function (name) { return LENGTH[name] || 0; },
    speaks: function () { return N.available ? !N.ttsMissing() : !!window.speechSynthesis; }
  };

  // The engine takes a moment to start, so it is woken up early; a frame without one is then known to be silent.
  App.on('ready', function () { setTimeout(function () { if (N.available) N.ttsAvailable(); }, 4000); });
})();
