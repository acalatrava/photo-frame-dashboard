// The little show that goes with the chime on the hour: the frame lights up if it was resting, paints a scene that is
// different for each of the 24 hours, counts the strikes of the bell with lights and sparkles, and goes back to sleep.
// Scenes are drawn on a small canvas (640x400) that is scaled up, so they stay cheap enough for the frame.
(function () {
  'use strict';
  var $ = App.$;
  var W = 640, H = 400, TAU = Math.PI * 2;

  // ------------------------------------------------------------ drawing helpers
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function hex(h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }
  function mix(a, b, p) {
    var x = hex(a), y = hex(b);
    return 'rgb(' + Math.round(x[0] + (y[0] - x[0]) * p) + ',' + Math.round(x[1] + (y[1] - x[1]) * p) + ',' + Math.round(x[2] + (y[2] - x[2]) * p) + ')';
  }
  function canvasOf(w, h) { var cv = document.createElement('canvas'); cv.width = w; cv.height = h; return cv; }
  function stops(g, list) { list.forEach(function (s, i) { g.addColorStop(i / (list.length - 1), s); }); return g; }
  function bgOf(list) {
    var cv = canvasOf(W, H), c = cv.getContext('2d');
    c.fillStyle = stops(c.createLinearGradient(0, 0, 0, H), list);
    c.fillRect(0, 0, W, H);
    return cv;
  }
  function sky(c, list) { c.fillStyle = stops(c.createLinearGradient(0, 0, 0, H), list); c.fillRect(0, 0, W, H); }
  function glow(r, g, b, size) {
    var cv = canvasOf(size * 2, size * 2), c = cv.getContext('2d'), rgb = r + ',' + g + ',' + b;
    var gr = c.createRadialGradient(size, size, 0, size, size, size);
    gr.addColorStop(0, 'rgba(' + rgb + ',1)'); gr.addColorStop(0.35, 'rgba(' + rgb + ',.35)'); gr.addColorStop(1, 'rgba(' + rgb + ',0)');
    c.fillStyle = gr; c.fillRect(0, 0, size * 2, size * 2);
    return cv;
  }
  function light(c, sprite, x, y, scale, alpha) {
    var s = sprite.width * (scale || 1);
    c.globalCompositeOperation = 'lighter';
    c.globalAlpha = alpha == null ? 1 : alpha;
    c.drawImage(sprite, x - s / 2, y - s / 2, s, s);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
  }
  function makeStars(n, ymax) {
    var a = [];
    for (var i = 0; i < n; i++) a.push({ x: rnd(0, W), y: rnd(0, ymax || H), r: Math.random() < 0.15 ? 2.4 : 1.4, tw: rnd(0, 6), sp: rnd(1, 3.5) });
    return a;
  }
  function drawStars(c, list, t, alpha) {
    c.fillStyle = '#fff';
    list.forEach(function (s) {
      var a = Math.pow(0.5 + 0.5 * Math.sin(t * s.sp + s.tw), 2) * 0.85 + 0.15;
      c.globalAlpha = a * (alpha == null ? 1 : alpha);
      c.fillRect(s.x, s.y, s.r, s.r);
    });
    c.globalAlpha = 1;
  }
  function hill(c, y, amp, f, ph, color, off) {
    c.fillStyle = color;
    c.beginPath(); c.moveTo(0, H);
    for (var x = 0; x <= W; x += 8) c.lineTo(x, y + Math.sin((x + (off || 0)) * f + ph) * amp + Math.sin((x + (off || 0)) * f * 2.3 + ph * 1.7) * amp * 0.35);
    c.lineTo(W, H); c.closePath(); c.fill();
  }
  function disc(c, x, y, r, color) { c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); }
  function ellipse(c, x, y, rx, ry, color, rot) {
    c.fillStyle = color; c.beginPath(); c.ellipse(x, y, rx, ry, rot || 0, 0, TAU); c.fill();
  }
  function cloud(c, x, y, s, color, shade) {
    var puffs = [[0, 0, 22], [24, -8, 26], [52, 0, 22], [26, 8, 24], [-14, 8, 16], [66, 8, 16]];
    [shade, color].forEach(function (col, k) {
      if (!col) return;
      c.fillStyle = col; c.beginPath();
      puffs.forEach(function (p) { var cx = x + p[0] * s, cy = y + p[1] * s + (k === 0 ? 5 * s : 0); c.moveTo(cx + p[2] * s, cy); c.arc(cx, cy, p[2] * s, 0, TAU); });
      c.fill();
    });
  }
  function moon(c, x, y, r) {
    disc(c, x, y, r, '#fdf6d8');
    c.fillStyle = 'rgba(190,175,130,.22)';
    [[-0.3, -0.25, 0.22], [0.25, 0.1, 0.3], [-0.1, 0.4, 0.15], [0.35, -0.4, 0.12]].forEach(function (k) {
      c.beginPath(); c.arc(x + k[0] * r, y + k[1] * r, k[2] * r, 0, TAU); c.fill();
    });
  }
  function sunRays(c, x, y, r1, r2, n, rot, color) {
    c.fillStyle = color;
    for (var i = 0; i < n; i++) {
      var a = rot + i * TAU / n, w = TAU / n * 0.28;
      c.beginPath();
      c.moveTo(x + Math.cos(a - w) * r1, y + Math.sin(a - w) * r1);
      c.lineTo(x + Math.cos(a) * r2, y + Math.sin(a) * r2);
      c.lineTo(x + Math.cos(a + w) * r1, y + Math.sin(a + w) * r1);
      c.fill();
    }
  }
  function bird(c, x, y, s, f) {
    c.beginPath();
    c.moveTo(x - s, y - f * s * 0.6);
    c.quadraticCurveTo(x - s * 0.5, y - f * s * 0.9 - s * 0.25, x, y);
    c.quadraticCurveTo(x + s * 0.5, y - f * s * 0.9 - s * 0.25, x + s, y - f * s * 0.6);
    c.stroke();
  }
  function star4(c, x, y, r, rot) {
    c.beginPath();
    for (var i = 0; i < 8; i++) {
      var a = rot + i * Math.PI / 4, rr = i % 2 ? r * 0.3 : r;
      c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    c.closePath(); c.fill();
  }
  function shooter() {
    var s = null, wait = rnd(2, 5);
    return function (c, dt) {
      wait -= dt;
      if (!s && wait <= 0) { s = { x: rnd(W * 0.2, W), y: rnd(0, H * 0.3), vx: -rnd(260, 380), vy: rnd(110, 170), life: 0 }; wait = rnd(4, 8); }
      if (!s) return;
      s.life += dt; s.x += s.vx * dt; s.y += s.vy * dt;
      var a = 1 - s.life / 1.1;
      if (a <= 0) { s = null; return; }
      var g = c.createLinearGradient(s.x, s.y, s.x - s.vx * 0.22, s.y - s.vy * 0.22);
      g.addColorStop(0, 'rgba(255,255,255,' + a + ')'); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.strokeStyle = g; c.lineWidth = 2;
      c.beginPath(); c.moveTo(s.x, s.y); c.lineTo(s.x - s.vx * 0.22, s.y - s.vy * 0.22); c.stroke();
    };
  }

  // ------------------------------------------------------------ the 24 scenes
  // Each one is a function that prepares what it needs and returns draw(c, t, dt); an optional draw.tap(x, y, burst).
  var SCENES = [];

  // 0 · midnight: full moon, bats and shooting stars
  SCENES[0] = function () {
    var st = makeStars(80, H * 0.8), bg = bgOf(['#04061a', '#0e1740', '#2a1d52']), mg = glow(255, 244, 200, 170), shoot = shooter(), bats = [];
    for (var i = 0; i < 5; i++) bats.push({ x: rnd(0, W), y: rnd(50, 230), v: rnd(40, 80), ph: rnd(0, 6), s: rnd(0.8, 1.3) });
    return function (c, t, dt) {
      c.drawImage(bg, 0, 0); drawStars(c, st, t);
      light(c, mg, W * 0.66, 120, 1, 0.9); moon(c, W * 0.66, 120, 56);
      shoot(c, dt);
      c.fillStyle = '#05050d';
      bats.forEach(function (b) {
        b.x += b.v * dt; if (b.x > W + 30) { b.x = -30; b.y = rnd(50, 230); }
        var y = b.y + Math.sin(t * 2 + b.ph) * 14, f = Math.sin(t * 14 + b.ph), s = b.s;
        c.beginPath(); c.moveTo(b.x, y);
        c.quadraticCurveTo(b.x - 9 * s, y - 12 * s * f, b.x - 20 * s, y + 2 * s);
        c.quadraticCurveTo(b.x - 10 * s, y + 1 * s, b.x, y + 5 * s);
        c.quadraticCurveTo(b.x + 10 * s, y + 1 * s, b.x + 20 * s, y + 2 * s);
        c.quadraticCurveTo(b.x + 9 * s, y - 12 * s * f, b.x, y); c.fill();
        c.beginPath(); c.arc(b.x, y + 2 * s, 4 * s, 0, TAU); c.fill();
      });
      hill(c, H - 40, 12, 0.012, 1, '#04040b');
    };
  };

  // 1 · constellations drawing themselves
  SCENES[1] = function () {
    var st = makeStars(60, H), bg = bgOf(['#030617', '#0b1740', '#16235e']), pts = [], edges = [], gl = glow(190, 215, 255, 26);
    for (var i = 0; i < 36; i++) pts.push({ x: rnd(40, W - 40), y: rnd(30, H - 60), seen: false });
    var at = 0.5;
    for (var chain = 0; chain < 5; chain++) {
      var cur = pick(pts.filter(function (p) { return !p.seen; })); if (!cur) break; cur.seen = true;
      for (var k = 0; k < 6; k++) {
        var best = null, bd = 1e9;
        pts.forEach(function (q) { var d = Math.hypot(q.x - cur.x, q.y - cur.y); if (!q.seen && d < bd && d < 150) { bd = d; best = q; } });
        if (!best) break;
        edges.push({ a: cur, b: best, at: at }); at += 0.9; best.seen = true; cur = best;
      }
    }
    return function (c, t) {
      c.drawImage(bg, 0, 0); drawStars(c, st, t, 0.7);
      c.lineWidth = 1.4;
      edges.forEach(function (e) {
        if (t < e.at) return;
        var p = clamp((t - e.at) / 1.1, 0, 1);
        c.strokeStyle = 'rgba(170,200,255,' + (0.35 + 0.3 * p) + ')';
        c.beginPath(); c.moveTo(e.a.x, e.a.y); c.lineTo(e.a.x + (e.b.x - e.a.x) * p, e.a.y + (e.b.y - e.a.y) * p); c.stroke();
      });
      pts.forEach(function (p, i) { light(c, gl, p.x, p.y, 0.5 + 0.12 * Math.sin(t * 2 + i), 0.9); disc(c, p.x, p.y, 2.4, '#fff'); });
    };
  };

  // 2 · fireflies in the grass
  SCENES[2] = function () {
    var bg = bgOf(['#030d12', '#0a2a2a', '#10402f']), gl = glow(210, 255, 120, 22), flies = [], blades = [];
    for (var i = 0; i < 48; i++) flies.push({ x: rnd(0, W), y: rnd(120, H - 30), ax: rnd(20, 70), ay: rnd(10, 40), sx: rnd(0.2, 0.7), sy: rnd(0.2, 0.7), ph: rnd(0, 6), f: rnd(0.6, 1.6) });
    for (var j = 0; j < 90; j++) blades.push({ x: rnd(-10, W + 10), h: rnd(40, 100), ph: rnd(0, 6) });
    return function (c, t) {
      c.drawImage(bg, 0, 0);
      hill(c, H - 70, 14, 0.01, 0.4, '#06241c');
      c.fillStyle = '#04170f';
      blades.forEach(function (b) {
        var sw = Math.sin(t * 1.3 + b.ph) * 6;
        c.beginPath(); c.moveTo(b.x - 3, H); c.quadraticCurveTo(b.x, H - b.h * 0.6, b.x + sw, H - b.h); c.quadraticCurveTo(b.x + 1, H - b.h * 0.6, b.x + 3, H); c.fill();
      });
      flies.forEach(function (f) {
        var a = Math.pow(0.5 + 0.5 * Math.sin(t * f.f * 2 + f.ph), 3);
        light(c, gl, f.x + Math.sin(t * f.sx + f.ph) * f.ax, f.y + Math.sin(t * f.sy + f.ph * 2) * f.ay, 0.9, 0.15 + a * 0.85);
      });
    };
  };

  // 3 · owl on a branch, watching the moon
  SCENES[3] = function () {
    var st = makeStars(50, H * 0.6), bg = bgOf(['#07131f', '#12304a', '#1b4a5a']), mg = glow(255, 244, 210, 150);
    var nextBlink = 2, blink = 0;
    return function (c, t, dt) {
      c.drawImage(bg, 0, 0); drawStars(c, st, t, 0.8);
      light(c, mg, 120, 90, 1, 0.8); moon(c, 120, 90, 46);
      c.strokeStyle = '#2a1c12'; c.lineCap = 'round'; c.lineWidth = 16;
      c.beginPath(); c.moveTo(-10, H - 90); c.quadraticCurveTo(W * 0.4, H - 120, W + 10, H - 70); c.stroke();
      c.lineWidth = 7; c.beginPath(); c.moveTo(W * 0.78, H - 88); c.quadraticCurveTo(W * 0.86, H - 150, W * 0.96, H - 170); c.stroke();
      c.fillStyle = '#1d4a2c';
      for (var i = 0; i < 9; i++) ellipse(c, W * 0.8 + i * 14 + Math.sin(t + i) * 2, H - 140 - (i % 3) * 14, 14, 6, '#1d4a2c', -0.6 + i * 0.1);
      var ox = 340, oy = H - 140, tilt = Math.sin(t * 0.6) * 0.08;
      c.save(); c.translate(ox, oy + 40); c.rotate(tilt); c.translate(-ox, -(oy + 40));
      ellipse(c, ox, oy + 30, 62, 78, '#6b4a2e');
      ellipse(c, ox, oy + 48, 38, 56, '#caa77a');
      c.strokeStyle = 'rgba(90,60,35,.6)'; c.lineWidth = 2;
      for (var r = 0; r < 4; r++) for (var q = -1; q <= 1; q++) { c.beginPath(); c.arc(ox + q * 18, oy + 30 + r * 16, 8, 0.2, Math.PI - 0.2); c.stroke(); }
      ellipse(c, ox, oy - 44, 64, 52, '#7b5636');
      c.fillStyle = '#7b5636';
      c.beginPath(); c.moveTo(ox - 58, oy - 70); c.lineTo(ox - 40, oy - 112); c.lineTo(ox - 20, oy - 84); c.fill();
      c.beginPath(); c.moveTo(ox + 58, oy - 70); c.lineTo(ox + 40, oy - 112); c.lineTo(ox + 20, oy - 84); c.fill();
      nextBlink -= dt; if (nextBlink <= 0) { blink = 0.16; nextBlink = rnd(2.5, 6); }
      blink = Math.max(0, blink - dt);
      var open = blink > 0 ? 0.08 : 1, lx = Math.sin(t * 0.5) * 7, ly = Math.cos(t * 0.37) * 3;
      [-26, 26].forEach(function (dx) {
        disc(c, ox + dx, oy - 46, 24, '#e9d9a8'); disc(c, ox + dx, oy - 46, 18, '#f1b020');
        c.save(); c.translate(ox + dx + lx, oy - 46 + ly); c.scale(1, open); disc(c, 0, 0, 9, '#0b0b0b'); disc(c, -3, -3, 3, '#fff'); c.restore();
      });
      c.fillStyle = '#e48a1c'; c.beginPath(); c.moveTo(ox - 8, oy - 32); c.lineTo(ox + 8, oy - 32); c.lineTo(ox, oy - 16); c.fill();
      c.restore();
      c.fillStyle = '#e48a1c';
      [-20, 20].forEach(function (dx) { c.fillRect(ox + dx - 8, oy + 100, 16, 7); });
    };
  };

  // 4 · soft storm with the odd flash
  SCENES[4] = function () {
    var bg = bgOf(['#1b2432', '#34465c', '#52677d']), drops = [], ripples = [], flash = 0, wait = rnd(4, 7), bolt = null;
    for (var i = 0; i < 140; i++) drops.push({ x: rnd(-40, W), y: rnd(0, H), l: rnd(10, 22), v: rnd(380, 560) });
    return function (c, t, dt) {
      c.drawImage(bg, 0, 0);
      wait -= dt;
      if (wait <= 0) {
        flash = 1; wait = rnd(6, 10);
        var x = rnd(100, W - 100), pts = [[x, 0]], y = 0;
        while (y < H - 60) { y += rnd(20, 40); x += rnd(-26, 26); pts.push([x, y]); }
        bolt = pts;
      }
      flash = Math.max(0, flash - dt * 2.2);
      c.fillStyle = '#0b1018'; c.fillRect(0, H - 70, W, 70);
      c.strokeStyle = 'rgba(175,200,230,.55)'; c.lineWidth = 1.3; c.beginPath();
      drops.forEach(function (d) {
        d.x -= d.v * 0.18 * dt; d.y += d.v * dt;
        if (d.y > H - 70) {
          if (Math.random() < 0.4) ripples.push({ x: d.x, y: rnd(H - 62, H - 8), r: 1, a: 0.7 });
          d.y = -20; d.x = rnd(0, W + 40);
        }
        c.moveTo(d.x, d.y); c.lineTo(d.x + d.l * 0.18, d.y - d.l);
      });
      c.stroke();
      if (ripples.length > 60) ripples.splice(0, ripples.length - 60);
      ripples = ripples.filter(function (r) { return r.a > 0; });
      ripples.forEach(function (r) {
        r.r += dt * 26; r.a -= dt * 0.9;
        c.strokeStyle = 'rgba(190,210,235,' + Math.max(0, r.a) + ')'; c.lineWidth = 1;
        c.beginPath(); c.ellipse(r.x, r.y, r.r, r.r * 0.3, 0, 0, TAU); c.stroke();
      });
      if (flash > 0) {
        c.fillStyle = 'rgba(235,240,255,' + flash * 0.45 + ')'; c.fillRect(0, 0, W, H);
        if (bolt && flash > 0.4) {
          c.strokeStyle = 'rgba(255,255,255,' + flash + ')'; c.lineWidth = 3; c.beginPath();
          bolt.forEach(function (p, i) { i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]); }); c.stroke();
        }
      }
    };
  };

  // 5 · dawn: the sky changes colour while the sun climbs
  SCENES[5] = function () {
    var st = makeStars(70, H * 0.6), sg = glow(255, 200, 120, 220), off = Math.random() * 100;
    return function (c, t) {
      var p = clamp(t / 40, 0, 1), q = Math.pow(p, 0.8);
      sky(c, [mix('#0b1030', '#5a8bd0', q), mix('#3a2b64', '#f2a6a0', q), mix('#a2476a', '#ffd9a0', q), mix('#e0743c', '#fff0c8', q)]);
      drawStars(c, st, t, 1 - clamp(p * 2, 0, 1));
      var sy = H * 0.84 - q * H * 0.32;
      light(c, sg, W * 0.5, sy, 1 + q * 0.4, 0.6 + 0.4 * q);
      disc(c, W * 0.5, sy, 38, mix('#ffb25a', '#fff2b8', q));
      hill(c, H * 0.8, 16, 0.008, 1, mix('#1a1030', '#4a5a7a', q), off);
      hill(c, H * 0.88, 14, 0.011, 3, mix('#0e0a1e', '#2c3a52', q), off + 40);
    };
  };

  // 6 · a cup of coffee with steam and the odd heart
  SCENES[6] = function () {
    var bg = bgOf(['#f7e9d0', '#e8c999', '#c99a62']), puff = glow(255, 255, 255, 30), parts = [], hearts = [], acc = 0, hacc = 0;
    return function (c, t, dt) {
      c.drawImage(bg, 0, 0);
      var cx = W * 0.5, cy = H * 0.7;
      ellipse(c, cx, cy + 46, 150, 26, 'rgba(90,55,25,.25)');
      ellipse(c, cx, cy + 36, 138, 24, '#fbf6ee'); ellipse(c, cx, cy + 32, 112, 17, '#eadfce');
      c.fillStyle = '#fffaf2'; c.beginPath(); c.moveTo(cx - 90, cy - 40); c.lineTo(cx + 90, cy - 40); c.quadraticCurveTo(cx + 84, cy + 40, cx, cy + 42); c.quadraticCurveTo(cx - 84, cy + 40, cx - 90, cy - 40); c.fill();
      c.strokeStyle = '#fffaf2'; c.lineWidth = 16; c.beginPath(); c.arc(cx + 100, cy - 6, 30, -1.3, 1.3); c.stroke();
      ellipse(c, cx, cy - 40, 90, 17, '#e6d9c5'); ellipse(c, cx, cy - 38, 80, 13, '#5a3419'); ellipse(c, cx, cy - 40, 52, 6, 'rgba(160,110,70,.5)');
      acc += dt; hacc += dt;
      while (acc > 0.07) { acc -= 0.07; parts.push({ x: cx + rnd(-40, 40), y: cy - 46, a: 0.5, s: 0.5, ph: rnd(0, 6) }); }
      if (hacc > 3) { hacc = 0; hearts.push({ x: cx + rnd(-20, 20), y: cy - 60, ph: rnd(0, 6), a: 1 }); }
      parts = parts.filter(function (p) { return p.a > 0; });
      parts.forEach(function (p) {
        p.y -= 46 * dt; p.x += Math.sin(t * 2.2 + p.ph) * 18 * dt; p.s += dt * 0.5; p.a -= dt * 0.17;
        light(c, puff, p.x, p.y, p.s, Math.max(0, p.a) * 0.5);
      });
      hearts = hearts.filter(function (h) { return h.a > 0; });
      c.fillStyle = '#e05a7a';
      hearts.forEach(function (h) {
        h.y -= 40 * dt; h.a -= dt * 0.22; h.x += Math.sin(t * 2 + h.ph) * 16 * dt;
        c.globalAlpha = Math.max(0, h.a);
        c.beginPath(); c.moveTo(h.x, h.y + 6); c.bezierCurveTo(h.x - 14, h.y - 6, h.x - 6, h.y - 16, h.x, h.y - 8); c.bezierCurveTo(h.x + 6, h.y - 16, h.x + 14, h.y - 6, h.x, h.y + 6); c.fill();
      });
      c.globalAlpha = 1;
    };
  };

  // 7 · flocks of birds crossing a morning sky
  SCENES[7] = function () {
    var bg = bgOf(['#7cc4f2', '#bfe3f2', '#ffe3c4']), sg = glow(255, 230, 170, 200), flocks = [{ x: -60, y: 120, v: 52, n: 9, s: 9 }, { x: -380, y: 250, v: 38, n: 6, s: 7 }, { x: -200, y: 60, v: 66, n: 5, s: 6 }];
    return function (c, t, dt) {
      c.drawImage(bg, 0, 0); light(c, sg, W * 0.82, 70, 1, 0.9); disc(c, W * 0.82, 70, 30, '#fff7d6');
      c.strokeStyle = '#2b3a55'; c.lineWidth = 2.4; c.lineCap = 'round';
      flocks.forEach(function (f, fi) {
        f.x += f.v * dt; if (f.x > W + 200) f.x = -300;
        for (var i = 0; i < f.n; i++) {
          var k = Math.ceil(i / 2), side = i % 2 ? 1 : -1;
          bird(c, f.x - k * f.s * 2.2, f.y + side * k * f.s * 1.2 + Math.sin(t * 0.8 + fi) * 8, f.s, Math.sin(t * 7 + i * 0.7 + fi));
        }
      });
      hill(c, H - 30, 10, 0.01, 2, '#5a9a5a'); hill(c, H - 14, 8, 0.014, 4, '#3d7a47');
    };
  };

  // 8 · sunny clouds and a little plane drawing a line
  SCENES[8] = function () {
    var bg = bgOf(['#4ea9ee', '#9fd4f7', '#e2f4ff']), cl = [], trail = [], plane = { x: -40, y: 90 };
    for (var i = 0; i < 8; i++) cl.push({ x: rnd(0, W), y: rnd(40, H - 90), s: rnd(0.7, 1.7), v: rnd(6, 24) });
    return function (c, t, dt) {
      c.drawImage(bg, 0, 0);
      c.save(); c.translate(70, 70); sunRays(c, 0, 0, 44, 90, 14, t * 0.2, 'rgba(255,240,170,.35)'); c.restore();
      disc(c, 70, 70, 36, '#ffe680');
      cl.forEach(function (k) { k.x += k.v * dt; if (k.x > W + 40) k.x = -140 * k.s; cloud(c, k.x, k.y, k.s, '#fff', 'rgba(170,200,232,.7)'); });
      plane.x += 70 * dt; plane.y = 90 + Math.sin(t * 0.6) * 20;
      if (plane.x > W + 60) { plane.x = -60; trail = []; }
      trail.push([plane.x, plane.y]); if (trail.length > 140) trail.shift();
      c.lineWidth = 3;
      for (var j = 1; j < trail.length; j++) { c.strokeStyle = 'rgba(255,255,255,' + j / trail.length * 0.8 + ')'; c.beginPath(); c.moveTo(trail[j - 1][0], trail[j - 1][1]); c.lineTo(trail[j][0], trail[j][1]); c.stroke(); }
      c.fillStyle = '#e74c3c'; c.beginPath(); c.moveTo(plane.x + 18, plane.y); c.lineTo(plane.x - 14, plane.y - 7); c.lineTo(plane.x - 8, plane.y); c.lineTo(plane.x - 14, plane.y + 7); c.fill();
      c.fillStyle = '#f5f5f5'; c.beginPath(); c.moveTo(plane.x - 2, plane.y); c.lineTo(plane.x - 12, plane.y - 16); c.lineTo(plane.x - 6, plane.y - 16); c.lineTo(plane.x + 6, plane.y); c.fill();
    };
  };

  // 9 · butterflies over a meadow
  SCENES[9] = function () {
    var bg = bgOf(['#aee0ff', '#dff7d0', '#f4ffd6']), flowers = [], bf = [], cols = ['#ff7aa8', '#ffd24a', '#ffffff', '#b38cff', '#ff9a4a'];
    for (var i = 0; i < 30; i++) flowers.push({ x: rnd(0, W), h: rnd(40, 110), c: pick(cols), ph: rnd(0, 6) });
    for (var j = 0; j < 9; j++) bf.push({ cx: rnd(60, W - 60), cy: rnd(80, 260), rx: rnd(40, 160), ry: rnd(20, 70), a: rnd(0.2, 0.5), b: rnd(0.3, 0.6), ph: rnd(0, 6), c: pick(['#ff8a3d', '#ffd23d', '#6ec1ff', '#ff7aa8', '#b38cff']), s: rnd(0.8, 1.4) });
    return function (c, t) {
      c.drawImage(bg, 0, 0);
      hill(c, H - 90, 16, 0.008, 1, '#8ccf6a'); hill(c, H - 60, 14, 0.011, 3, '#62b650');
      flowers.sort(function (a, b) { return a.h - b.h; });
      flowers.forEach(function (f) {
        var sw = Math.sin(t * 1.5 + f.ph) * 6, top = H - f.h;
        c.strokeStyle = '#3a8a3a'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(f.x, H); c.quadraticCurveTo(f.x, top + f.h * 0.5, f.x + sw, top); c.stroke();
        c.fillStyle = f.c; for (var k = 0; k < 5; k++) { var a = k * TAU / 5; c.beginPath(); c.arc(f.x + sw + Math.cos(a) * 6, top + Math.sin(a) * 6, 5, 0, TAU); c.fill(); }
        disc(c, f.x + sw, top, 3.5, '#f7b500');
      });
      bf.forEach(function (b) {
        var x = b.cx + Math.sin(t * b.a + b.ph) * b.rx, y = b.cy + Math.sin(t * b.b + b.ph * 2) * b.ry, w = Math.abs(Math.cos(t * 12 + b.ph)) * 12 * b.s + 2;
        ellipse(c, x - w * 0.5, y - 5 * b.s, w, 9 * b.s, b.c, -0.4); ellipse(c, x + w * 0.5, y - 5 * b.s, w, 9 * b.s, b.c, 0.4);
        ellipse(c, x - w * 0.4, y + 4 * b.s, w * 0.7, 6 * b.s, b.c, 0.3); ellipse(c, x + w * 0.4, y + 4 * b.s, w * 0.7, 6 * b.s, b.c, -0.3);
        c.fillStyle = '#3a2a22'; c.fillRect(x - 1, y - 8 * b.s, 2, 16 * b.s);
      });
    };
  };

  // 10 · balloons rising; a tap pops one
  SCENES[10] = function () {
    var bg = bgOf(['#8ed4ff', '#cdeaff', '#fff3dc']), cols = ['#ff5a6a', '#ffc23d', '#4cc3ff', '#7ae06a', '#c27aff', '#ff8ad0'], bal = [], burst = null;
    function make(y) { return { x: rnd(40, W - 40), y: y, r: rnd(22, 34), v: rnd(22, 46), c: pick(cols), ph: rnd(0, 6) }; }
    for (var i = 0; i < 13; i++) bal.push(make(rnd(0, H + 100)));
    var draw = function (c, t, dt) {
      c.drawImage(bg, 0, 0);
      cloud(c, 80, 90, 1, 'rgba(255,255,255,.9)'); cloud(c, 420, 150, 1.3, 'rgba(255,255,255,.8)');
      bal.forEach(function (b) {
        b.y -= b.v * dt; if (b.y < -b.r * 2.5) { Object.assign(b, make(H + b.r * 2)); }
        var x = b.x + Math.sin(t * 0.9 + b.ph) * 16;
        c.strokeStyle = 'rgba(80,80,80,.55)'; c.lineWidth = 1; c.beginPath(); c.moveTo(x, b.y + b.r * 1.15); c.quadraticCurveTo(x + Math.sin(t * 1.5 + b.ph) * 8, b.y + b.r * 2.2, x, b.y + b.r * 3); c.stroke();
        ellipse(c, x, b.y, b.r, b.r * 1.18, b.c);
        c.fillStyle = b.c; c.beginPath(); c.moveTo(x, b.y + b.r * 1.15); c.lineTo(x - 5, b.y + b.r * 1.4); c.lineTo(x + 5, b.y + b.r * 1.4); c.fill();
        ellipse(c, x - b.r * 0.35, b.y - b.r * 0.4, b.r * 0.18, b.r * 0.3, 'rgba(255,255,255,.55)', 0.5);
        b.dx = x;
      });
    };
    draw.tap = function (x, y, boom) {
      bal.forEach(function (b) {
        if (Math.hypot(x - b.dx, y - b.y) < b.r * 1.3) { boom(x, y, 22, b.c); Object.assign(b, make(H + b.r * 2)); }
      });
    };
    return draw;
  };

  // 11 · flowers growing, with bees
  SCENES[11] = function () {
    var bg = bgOf(['#9fd6ff', '#e5f6c8', '#fff3c4']), fl = [], bees = [], cols = ['#ff6f91', '#ffcf3a', '#ff9a4a', '#c27aff', '#ff5a5a', '#ffffff'];
    for (var i = 0; i < 9; i++) fl.push({ x: 50 + i * 68 + rnd(-14, 14), h: rnd(110, 230), c: pick(cols), at: i * 1.6, ph: rnd(0, 6) });
    for (var j = 0; j < 3; j++) bees.push({ f: j * 3, r: rnd(24, 42), sp: rnd(2.5, 4), ph: rnd(0, 6) });
    return function (c, t) {
      c.drawImage(bg, 0, 0);
      c.save(); c.translate(560, 60); sunRays(c, 0, 0, 30, 60, 12, t * 0.15, 'rgba(255,235,150,.4)'); c.restore(); disc(c, 560, 60, 26, '#ffe36b');
      c.fillStyle = '#6a4425'; c.fillRect(0, H - 40, W, 40); hill(c, H - 40, 6, 0.03, 1, '#7b5030');
      var ct = t % 30;
      fl.forEach(function (f) {
        var g = ct < 26 ? clamp((ct - f.at) / 3.5, 0, 1) : clamp((30 - ct) / 4, 0, 1) * clamp((26 - f.at) / 3.5, 0, 1);
        if (g <= 0) return;
        var sw = Math.sin(t * 1.4 + f.ph) * 7 * g, top = H - 40 - f.h * g;
        c.strokeStyle = '#3f8f3f'; c.lineWidth = 4; c.beginPath(); c.moveTo(f.x, H - 40); c.quadraticCurveTo(f.x, H - 40 - f.h * g * 0.5, f.x + sw, top); c.stroke();
        ellipse(c, f.x - 12, H - 40 - f.h * g * 0.35, 14 * g, 6 * g, '#4fa84f', -0.5);
        var s = clamp((g - 0.6) / 0.4, 0, 1);
        if (s > 0) {
          c.fillStyle = f.c; for (var k = 0; k < 8; k++) { var a = k * TAU / 8 + t * 0.1; ellipse(c, f.x + sw + Math.cos(a) * 17 * s, top + Math.sin(a) * 17 * s, 11 * s, 7 * s, f.c, a); }
          disc(c, f.x + sw, top, 9 * s, '#8a5a1a');
        }
      });
      bees.forEach(function (b) {
        var f = fl[Math.floor(((t * 0.1 + b.f) % 9 + 9) % 9)] || fl[0], g = clamp((ct - f.at) / 3.5, 0, 1);
        var x = f.x + Math.cos(t * b.sp + b.ph) * b.r, y = H - 40 - f.h * g + Math.sin(t * b.sp * 1.3 + b.ph) * b.r * 0.6 - 10;
        ellipse(c, x, y, 7, 5, '#ffcc1c'); c.fillStyle = '#222'; c.fillRect(x - 2, y - 5, 2, 10); c.fillRect(x + 2, y - 4, 2, 8);
        ellipse(c, x - 2, y - 7, 5, 3, 'rgba(255,255,255,' + (0.5 + 0.4 * Math.sin(t * 60 + b.ph)) + ')');
      });
    };
  };

  // 12 · noon: the sun at its highest and golden confetti
  SCENES[12] = function () {
    var bg = bgOf(['#fff6c8', '#ffe08a', '#ffc65a']), sg = glow(255, 238, 160, 260), conf = [], flares = [0.25, 0.4, 0.55, 0.8];
    for (var i = 0; i < 90; i++) conf.push({ x: rnd(0, W), y: rnd(-H, H), v: rnd(24, 60), r: rnd(0, 6), vr: rnd(-3, 3), w: rnd(4, 8), c: pick(['#ffffff', '#ffd35a', '#ff9f3a', '#fff0a0']) });
    return function (c, t, dt) {
      c.drawImage(bg, 0, 0);
      var sx = W * 0.5, sy = H * 0.34;
      light(c, sg, sx, sy, 1.3 + Math.sin(t * 1.3) * 0.05, 0.9);
      sunRays(c, sx, sy, 60, 190, 18, t * 0.25, 'rgba(255,250,200,.35)'); sunRays(c, sx, sy, 60, 150, 12, -t * 0.35, 'rgba(255,230,150,.35)');
      disc(c, sx, sy, 64, '#fff7c2'); disc(c, sx, sy, 50, '#ffe36b');
      flares.forEach(function (f, i) { light(c, sg, sx + (W * 0.9 - sx) * f, sy + (H - sy) * f * 0.9, 0.12 + i * 0.05, 0.5); });
      hill(c, H - 50, 10, 0.012, 1, '#e8a640'); hill(c, H - 24, 8, 0.016, 2, '#c98424');
      conf.forEach(function (p) {
        p.y += p.v * dt; p.r += p.vr * dt; p.x += Math.sin(t + p.w) * 10 * dt;
        if (p.y > H + 10) { p.y = -10; p.x = rnd(0, W); }
        c.save(); c.translate(p.x, p.y); c.rotate(p.r); c.fillStyle = p.c; c.fillRect(-p.w / 2, -2, p.w, 4); c.restore();
      });
    };
  };

  // 13 · soap bubbles that pop when touched
  SCENES[13] = function () {
    var bg = bgOf(['#1c8aa6', '#6fd0d8', '#d6fbff']), bub = [];
    function make(y) { return { x: rnd(20, W - 20), y: y, r: rnd(8, 36), v: rnd(14, 44), ph: rnd(0, 6) }; }
    for (var i = 0; i < 26; i++) bub.push(make(rnd(0, H + 50)));
    var draw = function (c, t, dt) {
      c.drawImage(bg, 0, 0);
      bub.forEach(function (b) {
        b.y -= b.v * dt; if (b.y < -b.r * 2) Object.assign(b, make(H + b.r * 2));
        var x = b.x + Math.sin(t * 1.1 + b.ph) * 14, wob = 1 + Math.sin(t * 3 + b.ph) * 0.04; b.dx = x;
        c.fillStyle = 'rgba(255,255,255,.1)'; c.beginPath(); c.ellipse(x, b.y, b.r * wob, b.r / wob, 0, 0, TAU); c.fill();
        c.lineWidth = 1.6; c.strokeStyle = 'rgba(255,255,255,.75)'; c.stroke();
        c.lineWidth = 3; c.strokeStyle = 'hsla(' + ((x * 0.5 + t * 50) % 360) + ',90%,70%,.35)';
        c.beginPath(); c.ellipse(x, b.y, b.r * wob * 0.9, b.r / wob * 0.9, 0, 0.2, 2.2); c.stroke();
        c.strokeStyle = 'rgba(255,255,255,.9)'; c.lineWidth = 2; c.beginPath(); c.arc(x - b.r * 0.35, b.y - b.r * 0.35, b.r * 0.45, 3.5, 4.6); c.stroke();
      });
    };
    draw.tap = function (x, y, boom) {
      bub.forEach(function (b) { if (Math.hypot(x - b.dx, y - b.y) < b.r * 1.2) { boom(x, y, 12, '#ffffff'); Object.assign(b, make(H + b.r * 2)); } });
    };
    return draw;
  };

  // 14 · the rain stops and a rainbow appears
  SCENES[14] = function () {
    var drops = [], cols = ['#ff4b4b', '#ff9a3c', '#ffd93c', '#5ed05e', '#4cb6ff', '#5a6cff', '#a05cff'], gl = glow(255, 255, 255, 14), acc = 0;
    for (var i = 0; i < 100; i++) drops.push({ x: rnd(0, W), y: rnd(0, H), v: rnd(300, 460) });
    return function (c, t, dt) {
      var p = clamp(t / 10, 0, 1), clear = clamp((t - 4) / 14, 0, 1);
      sky(c, [mix('#52667d', '#7cc4f2', clear), mix('#8aa0b5', '#cfeaff', clear)]);
      cloud(c, 20 - t * 1.5, 70, 1.5, mix('#6d7d90', '#ffffff', clear), mix('#4d5b6c', '#bcd4ea', clear));
      cloud(c, 470 + t * 1.2, 100, 1.3, mix('#6d7d90', '#ffffff', clear), mix('#4d5b6c', '#bcd4ea', clear));
      c.lineCap = 'butt';
      cols.forEach(function (col, i) {
        c.strokeStyle = col; c.globalAlpha = 0.85; c.lineWidth = 12;
        c.beginPath(); c.arc(W / 2, H + 60, 300 - i * 11.5, Math.PI, Math.PI + Math.PI * p); c.stroke();
      });
      c.globalAlpha = 1;
      if (p < 1) { acc += dt; while (acc > 0.05) { acc -= 0.05; var a = Math.PI + Math.PI * p; light(c, gl, W / 2 + Math.cos(a) * 262, H + 60 + Math.sin(a) * 262, 1.2, 0.9); } }
      hill(c, H - 40, 10, 0.01, 1, '#5aa05a'); hill(c, H - 18, 8, 0.015, 3, '#3d8247');
      c.strokeStyle = 'rgba(190,210,235,' + 0.55 * (1 - clear) + ')'; c.lineWidth = 1.2; c.beginPath();
      if (clear < 1) drops.forEach(function (d) { d.y += d.v * dt; d.x -= 40 * dt; if (d.y > H) { d.y = -20; d.x = rnd(0, W + 40); } c.moveTo(d.x, d.y); c.lineTo(d.x + 3, d.y - 14); });
      c.stroke();
    };
  };

  // 15 · autumn leaves in the wind
  SCENES[15] = function () {
    var bg = bgOf(['#f9dda0', '#f2b46a', '#d9803a']), cols = ['#c0392b', '#e67e22', '#f1c40f', '#a04000', '#d35400', '#b7950b'], lv = [];
    function make(y) { return { x: rnd(-40, W + 40), y: y, r: rnd(0, 6), vr: rnd(-2, 2), v: rnd(30, 70), s: rnd(8, 15), c: pick(cols), ph: rnd(0, 6) }; }
    for (var i = 0; i < 46; i++) lv.push(make(rnd(-20, H)));
    return function (c, t, dt) {
      c.drawImage(bg, 0, 0);
      c.fillStyle = '#4a2a14'; c.fillRect(W - 130, 0, 36, H); c.fillRect(W - 200, 70, 90, 12);
      hill(c, H - 40, 8, 0.02, 1, '#9a5a24');
      var wind = Math.sin(t * 0.4) * 50 + 30;
      lv.forEach(function (l) {
        l.y += l.v * dt; l.x += (wind + Math.sin(t * 1.5 + l.ph) * 30) * dt; l.r += l.vr * dt + Math.sin(t * 2 + l.ph) * 0.03;
        if (l.y > H - 20 || l.x > W + 60) Object.assign(l, make(-20));
        c.save(); c.translate(l.x, l.y); c.rotate(l.r); c.fillStyle = l.c;
        c.beginPath(); c.moveTo(-l.s, 0); c.quadraticCurveTo(0, -l.s * 0.9, l.s, 0); c.quadraticCurveTo(0, l.s * 0.9, -l.s, 0); c.fill();
        c.strokeStyle = 'rgba(60,30,10,.5)'; c.lineWidth = 1; c.beginPath(); c.moveTo(-l.s - 3, 0); c.lineTo(l.s * 0.8, 0); c.stroke();
        c.restore();
      });
    };
  };

  // 16 · kites with long tails
  SCENES[16] = function () {
    var bg = bgOf(['#6cc0ff', '#bfe6ff', '#f0faff']), kites = [{ ax: 130, ph: 0, c: '#ff5a6a', y: 90 }, { ax: 330, ph: 2, c: '#ffc23d', y: 140 }, { ax: 520, ph: 4, c: '#7a6cff', y: 80 }];
    return function (c, t) {
      c.drawImage(bg, 0, 0);
      cloud(c, 60, 60, 0.9, 'rgba(255,255,255,.9)'); cloud(c, 400, 200, 1.1, 'rgba(255,255,255,.85)');
      hill(c, H - 70, 18, 0.008, 1, '#79c85a'); hill(c, H - 36, 14, 0.011, 3, '#4ea84a');
      kites.forEach(function (k) {
        var x = k.ax + Math.sin(t * 0.5 + k.ph) * 90, y = k.y + Math.sin(t * 0.37 + k.ph * 1.3) * 40, vx = Math.cos(t * 0.5 + k.ph) * 0.5;
        c.strokeStyle = 'rgba(60,60,60,.6)'; c.lineWidth = 1; c.beginPath(); c.moveTo(k.ax, H - 40); c.quadraticCurveTo((k.ax + x) / 2 + 20, (H + y) / 2 + 40, x, y + 20); c.stroke();
        for (var i = 1; i <= 9; i++) {
          var tx = x - vx * i * 10 + Math.sin(t * 4 - i * 0.8) * 7, ty = y + 22 + i * 12;
          c.fillStyle = i % 2 ? '#fff' : k.c; c.beginPath(); c.moveTo(tx - 6, ty - 3); c.lineTo(tx + 6, ty - 3); c.lineTo(tx, ty + 4); c.fill();
        }
        c.save(); c.translate(x, y); c.rotate(vx * 0.6);
        c.fillStyle = k.c; c.beginPath(); c.moveTo(0, -26); c.lineTo(20, 0); c.lineTo(0, 26); c.lineTo(-20, 0); c.fill();
        c.fillStyle = 'rgba(255,255,255,.35)'; c.beginPath(); c.moveTo(0, -26); c.lineTo(20, 0); c.lineTo(0, 0); c.fill();
        c.strokeStyle = 'rgba(0,0,0,.25)'; c.beginPath(); c.moveTo(0, -26); c.lineTo(0, 26); c.moveTo(-20, 0); c.lineTo(20, 0); c.stroke();
        c.restore();
      });
    };
  };

  // 17 · sunset over the sea
  SCENES[17] = function () {
    var sg = glow(255, 190, 110, 230), boat = { x: -80 };
    return function (c, t, dt) {
      var p = clamp(t / 45, 0, 1), hz = H * 0.66, sy = H * 0.46 + p * (hz - H * 0.46 + 24);
      var g = c.createLinearGradient(0, 0, 0, hz);
      stops(g, [mix('#3a2a74', '#2b1b57', p), mix('#d65a8a', '#a53a7a', p), mix('#ff9a4a', '#ff7a3a', p), '#ffd88a']);
      c.fillStyle = g; c.fillRect(0, 0, W, hz);
      light(c, sg, W * 0.5, sy, 1.2, 0.9); disc(c, W * 0.5, sy, 44, '#ffe3a0');
      c.fillStyle = stops(c.createLinearGradient(0, hz, 0, H), ['#c8606a', '#5a2a6a', '#1f1240']); c.fillRect(0, hz, W, H - hz);
      c.fillStyle = 'rgba(255,214,130,.55)';
      for (var i = 0; i < 16; i++) { var w = (110 - i * 5) * (0.65 + 0.35 * Math.sin(t * 3 + i)); c.fillRect(W * 0.5 - w / 2 + Math.sin(t * 2 + i) * 6, hz + 4 + i * 11, w, 3); }
      boat.x += 12 * dt; if (boat.x > W + 80) boat.x = -80;
      var by = hz + 30 + Math.sin(t * 1.2) * 2; c.fillStyle = '#120a1e';
      c.beginPath(); c.moveTo(boat.x - 22, by); c.lineTo(boat.x + 22, by); c.lineTo(boat.x + 14, by + 9); c.lineTo(boat.x - 14, by + 9); c.fill();
      c.beginPath(); c.moveTo(boat.x, by - 42); c.lineTo(boat.x + 18, by - 3); c.lineTo(boat.x, by - 3); c.fill();
      c.beginPath(); c.moveTo(boat.x - 2, by - 34); c.lineTo(boat.x - 16, by - 3); c.lineTo(boat.x - 2, by - 3); c.fill();
      c.strokeStyle = '#1a1030'; c.lineWidth = 2;
      for (var k = 0; k < 5; k++) bird(c, 80 + k * 38 + Math.sin(t + k) * 5, 70 + (k % 3) * 18, 7, Math.sin(t * 6 + k));
    };
  };

  // 18 · swallows at dusk, some perched on a wire
  SCENES[18] = function () {
    var bg = bgOf(['#35266a', '#9a4f9a', '#e58bb0', '#ffcf9b']), sw = [];
    for (var i = 0; i < 7; i++) sw.push({ cx: rnd(120, W - 120), cy: rnd(80, 230), rx: rnd(80, 220), ry: rnd(30, 80), a: rnd(0.3, 0.7), b: rnd(0.4, 0.9), ph: rnd(0, 6) });
    function swallow(c, x, y, dir, f, s) {
      c.save(); c.translate(x, y); c.scale(dir * s, s); c.fillStyle = '#0d0a18';
      ellipse(c, 0, 0, 12, 4.5, '#0d0a18', 0);
      c.beginPath(); c.moveTo(-2, 0); c.quadraticCurveTo(-4, -16 * f, -14, -12 * f - 2); c.quadraticCurveTo(-6, -2, 4, 0); c.fill();
      c.beginPath(); c.moveTo(-12, 0); c.lineTo(-24, -3); c.lineTo(-18, 0); c.lineTo(-24, 3); c.fill();
      c.restore();
    }
    return function (c, t) {
      c.drawImage(bg, 0, 0);
      [[40, 90, 210, 10], [330, 130, 260, 12], [150, 190, 300, 9]].forEach(function (k, i) { ellipse(c, k[0] + k[2] / 2 + Math.sin(t * 0.1 + i) * 14, k[1], k[2] / 2, k[3], 'rgba(255,170,190,.5)'); });
      sw.forEach(function (b) {
        var x = b.cx + Math.sin(t * b.a + b.ph) * b.rx, y = b.cy + Math.sin(t * b.b + b.ph * 2) * b.ry, dx = Math.cos(t * b.a + b.ph);
        swallow(c, x, y, dx >= 0 ? -1 : 1, 0.4 + 0.6 * Math.sin(t * 10 + b.ph), 1);
      });
      c.strokeStyle = '#0d0a18'; c.lineWidth = 2; c.beginPath(); c.moveTo(0, H - 90); c.quadraticCurveTo(W / 2, H - 70, W, H - 100); c.stroke();
      [[140, 0], [190, 1], [440, 2]].forEach(function (b) {
        var s = b[0] / W, y = (1 - s) * (1 - s) * (H - 90) + 2 * s * (1 - s) * (H - 70) + s * s * (H - 100) - 2, bob = Math.max(0, Math.sin(t * 2 + b[1] * 2)) * 2;
        ellipse(c, b[0], y - 9 + bob, 7, 10, '#0d0a18', 0.1); disc(c, b[0] - 2, y - 21 + bob, 5, '#0d0a18');
        c.beginPath(); c.moveTo(b[0] + 3, y - 4); c.lineTo(b[0] + 16, y + 6); c.lineTo(b[0] + 8, y - 2); c.fill();
      });
    };
  };

  // 19 · a comet crossing the first stars
  SCENES[19] = function () {
    var bg = bgOf(['#080a28', '#241a58', '#6a2e6c']), st = makeStars(90, H * 0.8), gl = glow(180, 230, 255, 40), tail = [], hg = glow(255, 255, 255, 26);
    st.forEach(function (s, i) { s.at = i * 0.4; });
    return function (c, t, dt) {
      c.drawImage(bg, 0, 0);
      c.fillStyle = '#fff';
      st.forEach(function (s) { var a = clamp((t - s.at) / 2, 0, 1) * (0.5 + 0.5 * Math.sin(t * s.sp + s.tw)); c.globalAlpha = a; c.fillRect(s.x, s.y, s.r, s.r); });
      c.globalAlpha = 1;
      var k = (t % 14) / 12, x = -50 + k * (W + 100), y = 20 + k * 150 + Math.sin(k * 4) * 40;
      if (k <= 1) {
        for (var i = 0; i < 3; i++) tail.push({ x: x + rnd(-3, 3), y: y + rnd(-3, 3), a: 1, vx: rnd(-30, -10), vy: rnd(-10, 14) });
        light(c, gl, x, y, 1.1, 0.9); disc(c, x, y, 5, '#fff');
      }
      tail = tail.filter(function (p) { return p.a > 0; });
      tail.forEach(function (p) { p.a -= dt * 0.9; p.x += p.vx * dt; p.y += p.vy * dt; light(c, hg, p.x, p.y, 0.35 * p.a + 0.1, p.a * 0.8); });
      hill(c, H - 36, 12, 0.012, 1, '#12091f');
    };
  };

  // 20 · northern lights
  SCENES[20] = function () {
    var st = makeStars(90, H * 0.7), bg = bgOf(['#02040c', '#07122a', '#0c1f3a']), strips = [];
    [['#2dff9a', '#00c89a'], ['#5cf0ff', '#2d7bff'], ['#b36cff', '#ff6cd9']].forEach(function (cols) {
      var cv = canvasOf(2, 256), c = cv.getContext('2d'), g = c.createLinearGradient(0, 0, 0, 256);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.5, cols[0]); g.addColorStop(0.85, cols[1]); g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g; c.fillRect(0, 0, 2, 256); strips.push(cv);
    });
    return function (c, t) {
      c.drawImage(bg, 0, 0); drawStars(c, st, t, 0.8);
      c.globalCompositeOperation = 'lighter';
      strips.forEach(function (sp, k) {
        c.globalAlpha = 0.5 - k * 0.1;
        for (var x = 0; x < W; x += 6) {
          var top = 50 + k * 28 + Math.sin(x * 0.014 + t * 0.5 + k * 2) * 38 + Math.sin(x * 0.04 - t * 0.9) * 16, len = 120 + Math.sin(x * 0.02 + t * 0.7 + k) * 50 + Math.sin(x * 0.09 + t * 1.6) * 20;
          c.drawImage(sp, x, top, 6, len);
        }
      });
      c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
      hill(c, H - 60, 14, 0.01, 1, '#e8f0ff'); hill(c, H - 30, 10, 0.014, 3, '#b8c8e4');
      c.fillStyle = '#2a1a12'; c.fillRect(W * 0.72, H - 74, 44, 30); c.fillStyle = '#1c120c'; c.beginPath(); c.moveTo(W * 0.72 - 6, H - 74); c.lineTo(W * 0.72 + 22, H - 98); c.lineTo(W * 0.72 + 50, H - 74); c.fill();
      c.fillStyle = 'rgba(255,200,90,' + (0.85 + 0.15 * Math.sin(t * 5)) + ')'; c.fillRect(W * 0.72 + 14, H - 66, 14, 12);
    };
  };

  // 21 · fireworks over the roofs; touch to launch one
  SCENES[21] = function () {
    var bg = bgOf(['#03030c', '#0c0f2c', '#1a1a48']), rockets = [], sparks = [], wait = 0.3, blds = [], x = 0, gl = glow(255, 255, 255, 12);
    while (x < W) { var w = rnd(30, 70), h = rnd(50, 130); blds.push({ x: x, w: w, h: h, win: Math.random() }); x += w + 2; }
    function launch(tx) { rockets.push({ x: tx, y: H - 60, ty: rnd(60, 190), v: rnd(220, 300), hue: rnd(0, 360), heart: Math.random() < 0.18 }); }
    function boom(r) {
      var n = r.heart ? 70 : 70;
      for (var i = 0; i < n; i++) {
        var a = i * TAU / n, sp = rnd(70, 130), vx, vy;
        if (r.heart) { var hx = 16 * Math.pow(Math.sin(a), 3), hy = -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)); vx = hx * 5.2; vy = hy * 5.2; }
        else { vx = Math.cos(a) * sp * (Math.random() < 0.5 ? 1 : 0.65); vy = Math.sin(a) * sp * (Math.random() < 0.5 ? 1 : 0.65); }
        sparks.push({ x: r.x, y: r.y, vx: vx, vy: vy, life: 1, hue: r.heart ? 340 : r.hue + rnd(-20, 20) });
      }
    }
    var draw = function (c, t, dt) {
      c.drawImage(bg, 0, 0);
      wait -= dt; if (wait <= 0) { launch(rnd(80, W - 80)); wait = rnd(0.8, 1.6); }
      c.fillStyle = '#05050f';
      blds.forEach(function (b) {
        c.fillRect(b.x, H - b.h, b.w, b.h);
        c.fillStyle = 'rgba(255,210,110,.55)';
        for (var wy = H - b.h + 8; wy < H - 8; wy += 14) for (var wx = b.x + 5; wx < b.x + b.w - 7; wx += 11) if (((wx * 7 + wy * 3) | 0) % 5 < 2 + b.win * 2) c.fillRect(wx, wy, 4, 6);
        c.fillStyle = '#05050f';
      });
      rockets = rockets.filter(function (r) {
        r.y -= r.v * dt; r.v *= 0.992;
        light(c, gl, r.x, r.y, 0.9, 0.9);
        sparks.push({ x: r.x, y: r.y, vx: rnd(-8, 8), vy: rnd(10, 30), life: 0.35, hue: 40, tiny: true });
        if (r.y <= r.ty) { boom(r); return false; }
        return true;
      });
      if (sparks.length > 520) sparks.splice(0, sparks.length - 520);
      sparks = sparks.filter(function (s) { return s.life > 0; });
      c.globalCompositeOperation = 'lighter';
      sparks.forEach(function (s) {
        s.life -= dt * (s.tiny ? 1.2 : 0.75); s.vy += 55 * dt; s.vx *= 0.985; s.x += s.vx * dt; s.y += s.vy * dt;
        c.fillStyle = 'hsla(' + s.hue + ',100%,' + (s.tiny ? 80 : 62) + '%,' + clamp(s.life, 0, 1) + ')';
        c.fillRect(s.x - 1.2, s.y - 1.2, s.tiny ? 2 : 2.8, s.tiny ? 2 : 2.8);
      });
      c.globalCompositeOperation = 'source-over';
    };
    draw.tap = function (x) { launch(clamp(x, 40, W - 40)); };
    return draw;
  };

  // 22 · snowfall and a snowman
  SCENES[22] = function () {
    var bg = bgOf(['#0a1632', '#1c3a6a', '#3a5f94']), st = makeStars(40, H * 0.5), flakes = [], blink = 0, nb = 3;
    for (var i = 0; i < 130; i++) flakes.push({ x: rnd(0, W), y: rnd(0, H), s: rnd(1, 3.6), ph: rnd(0, 6) });
    return function (c, t, dt) {
      c.drawImage(bg, 0, 0); drawStars(c, st, t, 0.6); moon(c, 90, 70, 26);
      hill(c, H - 70, 12, 0.009, 1, '#dfe9fa'); hill(c, H - 40, 9, 0.013, 4, '#f6faff');
      var sx = W * 0.72, sy = H - 62, wave = Math.sin(t * 3) * 6;
      nb -= dt; if (nb <= 0) { blink = 0.15; nb = rnd(2, 5); } blink = Math.max(0, blink - dt);
      disc(c, sx, sy, 44, '#fff'); disc(c, sx, sy - 62, 32, '#fff'); disc(c, sx, sy - 108, 22, '#fff');
      c.fillStyle = '#c0392b'; c.fillRect(sx - 24, sy - 92, 48, 9);
      c.beginPath(); c.moveTo(sx + 14, sy - 88); c.lineTo(sx + 30 + wave, sy - 66); c.lineTo(sx + 38 + wave, sy - 70); c.lineTo(sx + 22, sy - 90); c.fill();
      c.fillStyle = '#222'; c.fillRect(sx - 17, sy - 138, 34, 6); c.fillRect(sx - 11, sy - 154, 22, 18);
      c.fillStyle = '#111'; var ey = sy - 114; blink > 0 ? c.fillRect(sx - 11, ey, 6, 1.5) : disc(c, sx - 8, ey, 2.6, '#111'); blink > 0 ? c.fillRect(sx + 5, ey, 6, 1.5) : disc(c, sx + 8, ey, 2.6, '#111');
      c.fillStyle = '#e8801c'; c.beginPath(); c.moveTo(sx, sy - 108); c.lineTo(sx + 18, sy - 104); c.lineTo(sx, sy - 101); c.fill();
      [-1, 0, 1].forEach(function (k) { disc(c, sx, sy - 50 + k * 14, 2.6, '#222'); });
      c.fillStyle = '#fff';
      flakes.forEach(function (f) {
        f.y += (18 + f.s * 14) * dt; f.x += Math.sin(t * 0.8 + f.ph) * 14 * dt + 6 * dt;
        if (f.y > H) { f.y = -6; f.x = rnd(0, W); } if (f.x > W) f.x = 0;
        c.globalAlpha = 0.55 + f.s * 0.12; c.beginPath(); c.arc(f.x, f.y, f.s, 0, TAU); c.fill();
      });
      c.globalAlpha = 1;
    };
  };

  // 23 · a slowly turning galaxy of stardust
  SCENES[23] = function () {
    var bg = bgOf(['#000005', '#06061a', '#000005']), cg = glow(255, 230, 190, 120), groups = [[], [], [], [], []], cols = ['#fff3d8', '#ffd9a0', '#c9d8ff', '#9db4ff', '#b79cff'], tw = makeStars(40, H);
    for (var i = 0; i < 820; i++) {
      var r = Math.pow(Math.random(), 0.65) * 190, arm = Math.floor(Math.random() * 3), a = arm * TAU / 3 + r * 0.03 + rnd(-0.3, 0.3) * (0.3 + r / 190);
      groups[Math.min(4, Math.floor(r / 190 * 5))].push({ r: r, a: a, s: Math.random() < 0.1 ? 2.2 : 1.2 });
    }
    return function (c, t) {
      c.drawImage(bg, 0, 0); drawStars(c, tw, t, 0.6);
      c.save(); c.translate(W / 2, H / 2); c.rotate(-0.35);
      light(c, cg, 0, 0, 1.4 + Math.sin(t) * 0.04, 0.9);
      c.globalCompositeOperation = 'lighter';
      groups.forEach(function (g, gi) {
        c.fillStyle = cols[gi]; c.globalAlpha = 0.9;
        g.forEach(function (p) {
          var a = p.a + t * 0.5 / (1 + p.r * 0.02);
          c.fillRect(Math.cos(a) * p.r * 1.5 - p.s / 2, Math.sin(a) * p.r * 0.62 - p.s / 2, p.s, p.s);
        });
      });
      c.restore(); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    };
  };

  // ------------------------------------------------------------ the show
  var M = App.magic = { active: null, scenes: SCENES };
  var DOTS = 12;
  // Without the bell strikes there is no sound to time the show by, so it simply lasts this long.
  var QUIET_SHOW_S = 30;

  function layer() { return $('#magic'); }

  function two(n) { return (n < 10 ? '0' : '') + n; }

  function stop(quick, natural) {
    var a = M.active;
    if (!a) return;
    M.active = null;
    cancelAnimationFrame(a.raf); clearTimeout(a.end); clearInterval(a.keep);
    if (a.strikes) a.strikes.stop();
    if (a.bell) a.bell.stop();
    var el = layer();
    el.classList.remove('is-open');
    setTimeout(function () { if (!M.active) el.innerHTML = ''; }, quick ? 50 : 900);
    if (App.mode === 'ambient' && App.display.screen === 'on') App.emit('screen', 'on');
    if (natural && a.wasAsleep && !a.touched && (App.display.lastTouch || 0) < a.started) App.display.sleepNow();
  }
  M.stop = function () { stop(true); };

  // o: { hour, count (strikes), lead (s before the first strike), volume, bell (handle of the sound that opened the hour) }
  M.start = function (o) {
    stop(true);
    // Only a frame that was asleep (dark or dimmed) goes back to sleep afterwards; one that was lit stays as it was.
    var wasAsleep = App.display.screen !== 'on' || App.display.dimmed;
    var a = M.active = { started: Date.now(), wasAsleep: wasAsleep, touched: false, bell: o.bell, raf: 0 };
    App.display.wake('alert');
    App.resetIdle();
    var count = o.count || 0, hour = o.hour;
    var total = count ? o.lead + (count - 1) * App.audio.STRIKE_GAP + App.audio.STRIKE_TAIL : Math.max(QUIET_SHOW_S, o.lead + 6);
    var el = layer(), dots = '';
    for (var i = 0; i < Math.min(count, DOTS); i++) dots += '<i></i>';
    el.innerHTML = '<canvas class="mg-cv" width="' + W + '" height="' + H + '"></canvas><div class="mg-flash"></div>' +
      '<div class="mg-text"><div class="mg-time serif">' + two(hour) + ':00</div><div class="mg-msg">' + App.esc(App.t('chime_h_' + hour)) + '</div></div>' +
      '<div class="mg-bells">' + dots + '</div>' +
      '<button class="mg-close" aria-label="' + App.esc(App.t('al_close')) + '">' + App.icon('x', 34) + '</button>';
    el.classList.add('is-open');
    var cv = el.querySelector('.mg-cv'), c = cv.getContext('2d');
    a.total = total;
    var scene;
    try { scene = SCENES[hour](); } catch (e) { scene = SCENES[1](); }
    var parts = [], pulse = 0, last = performance.now(), t = 0, gap = 0.031, cost = 0, litDots = el.querySelectorAll('.mg-bells i'), timeEl = el.querySelector('.mg-time');

    function burst(x, y, n, color) {
      for (var k = 0; k < n; k++) {
        var ang = rnd(0, TAU), sp = rnd(40, 170);
        parts.push({ x: x, y: y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 40, life: 1, r: rnd(3, 7), rot: rnd(0, 6), color: color || pick(['#ffe27a', '#fff', '#ffd1f0', '#b8f0ff']) });
      }
    }
    function onStrike(i) {
      pulse = 1;
      if (litDots[i]) litDots[i].classList.add('is-on');
      timeEl.classList.remove('is-hit'); void timeEl.offsetWidth; timeEl.classList.add('is-hit');
      burst(rnd(W * 0.25, W * 0.75), rnd(H * 0.2, H * 0.55), 16);
    }
    function frame(now) {
      a.raf = requestAnimationFrame(frame);
      var dt = (now - last) / 1000;
      if (dt < gap) return;
      dt = Math.min(dt, 0.1); last = now; t += dt;
      var began = performance.now();
      scene(c, t, dt);
      // A slow tablet gets fewer frames rather than a starved sound: the gap follows how long a frame really takes.
      cost = cost * 0.8 + (performance.now() - began) * 0.2;
      gap = cost > 24 ? 0.2 : cost > 14 ? 0.1 : cost > 8 ? 0.055 : 0.031;
      pulse = Math.max(0, pulse - dt * 1.6);
      if (pulse > 0) { c.fillStyle = 'rgba(255,248,220,' + pulse * 0.22 + ')'; c.fillRect(0, 0, W, H); }
      parts = parts.filter(function (p) { return p.life > 0; });
      c.globalCompositeOperation = 'lighter';
      parts.forEach(function (p) {
        p.life -= dt * 0.9; p.vy += 90 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += dt * 3;
        c.globalAlpha = clamp(p.life, 0, 1); c.fillStyle = p.color; star4(c, p.x, p.y, p.r, p.rot);
      });
      c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    }
    a.raf = requestAnimationFrame(frame);

    if (count) a.strikes = App.audio.strikes(count, { volume: o.volume, delay: o.lead, onStrike: onStrike });
    a.keep = setInterval(function () { App.display.lastActive = Date.now(); App.resetIdle(); }, 1000);
    a.end = setTimeout(function () { stop(false, true); }, total * 1000);

    el.onpointerdown = function (e) {
      a.touched = true;
      var r = cv.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * W, y = (e.clientY - r.top) / r.height * H;
      if (e.target.closest && e.target.closest('.mg-close')) return;
      burst(x, y, 14);
      if (scene.tap) scene.tap(x, y, burst);
    };
    el.querySelector('.mg-close').onclick = function () { a.touched = true; stop(true); };
  };
})();
