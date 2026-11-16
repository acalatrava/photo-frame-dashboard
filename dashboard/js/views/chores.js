// Tareas: one column per person (plus one for shared chores). Tapping a chore ticks it on or off for today. A row of
// days above lets anybody look back over the last week to see what was done and what was missed (read only).
(function () {
  'use strict';
  var D = window.DATA, V = { el: null, sel: 0, hist: null, histAt: 0, histDay: '' };

  function groups(items) {
    var out = [], byId = {};
    items.forEach(function (i) {
      var key = byId[i.person] == null ? (byId[i.person] = out.push({ id: i.person, items: [] }) - 1) : byId[i.person];
      out[key].items.push(i);
    });
    var order = D.people.map(function (p) { return p.id; });
    out.sort(function (a, b) {
      var ia = a.id ? order.indexOf(a.id) : 999, ib = b.id ? order.indexOf(b.id) : 999;
      return ia - ib;
    });
    return out;
  }

  function plainItem(i) {
    var note = i.done ? (i.done_on ? App.t('ch_done_late', { d: dayNum(i.done_on) }) : i.time || '') : App.t('ch_missed');
    return '<div class="ch-item is-past' + (i.done ? ' is-done' : ' is-miss') + '">' +
      '<span class="ch-ic">' + App.icon(i.done ? 'check' : 'x', 34) + '</span>' +
      '<span class="ch-tx"><b>' + App.esc(i.title) + '</b>' + (note ? '<small' + (i.done ? '' : ' class="ch-late"') + '>' + App.esc(note) + '</small>' : '') + '</span></div>';
  }

  // The small line under a task: its time, or that it is a one-off or a mandatory one.
  function tag(i) {
    var parts = [];
    if (i.time) parts.push(App.esc(i.time));
    else if (i.once) parts.push(App.t('ch_once'));
    if (i.mandatory) parts.push(App.t('ch_mandatory'));
    return parts.length ? '<small>' + parts.join(' · ') + '</small>' : '';
  }

  function column(g, past) {
    var p = g.id ? App.person(g.id) : D.family;
    var done = g.items.filter(function (i) { return i.done; }).length, all = done === g.items.length;
    return '<section class="ch-col' + (all ? ' is-all' : '') + '" style="' + App.pstyle(p) + '">' +
      '<header class="ch-colhead">' + App.avatar(p, 46) + '<b>' + (g.id ? App.esc(p.name) : App.t('ch_shared')) + '</b>' +
      '<span class="ch-count num">' + done + '/' + g.items.length + '</span></header>' +
      '<div class="ch-list">' + g.items.map(function (i) {
        if (past) return plainItem(i);
        return '<button class="ch-item' + (i.done ? ' is-done' : '') + '" data-chore="' + App.esc(i.id) + '" data-person="' + App.esc(i.person) + '">' +
          '<span class="ch-ic">' + App.icon(i.done ? 'check' : i.icon, 34) + '</span>' +
          '<span class="ch-tx"><b>' + App.esc(i.title) + '</b>' +
          (i.overdue ? '<small class="ch-late">' + App.t('ch_overdue') + '</small>' : tag(i)) + '</span></button>';
      }).join('') + (all ? '<div class="ch-all serif">' + App.t('ch_all_done') + '</div>' : '') + '</div></section>';
  }

  function dateOf(day) { var p = day.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function dayNum(day) { var d = dateOf(day); return App.fmt.dayShort(d) + ' ' + d.getDate(); }

  function counts(items) { return { done: items.filter(function (i) { return i.done; }).length, total: items.length }; }

  function chips() {
    var t = counts(D.chores.items), out = [{ k: 0, label: App.t('ch_hist_today'), c: t }];
    if (V.hist) V.hist.days.forEach(function (d, k) { out.push({ k: k + 1, label: dayNum(d.day), c: { done: d.done, total: d.total } }); });
    return '<nav class="ch-days">' + out.map(function (o) {
      var state = !o.k || !o.c.total ? '' : o.c.done === o.c.total ? ' is-all' : o.c.done ? ' is-part' : ' is-none';
      return '<button class="ch-day' + (o.k === V.sel ? ' is-on' : '') + state + '" data-day="' + o.k + '"><span>' + App.esc(o.label) + '</span>' +
        (o.c.total ? '<b class="num">' + o.c.done + '/' + o.c.total + '</b>' : '') + '</button>';
    }).join('') + '</nav>';
  }

  function html() {
    var past = V.sel > 0 && V.hist ? V.hist.days[V.sel - 1] : null, now = past ? dateOf(past.day) : App.now();
    var items = past ? past.items.map(function (i) { return Object.assign({}, i, { person: i.person_id || '' }); }) : D.chores.items;
    var gs = groups(items), c = counts(items);
    var head = '<header class="ch-head"><div><div class="label">' + App.fmt.day(now) + ' ' + App.fmt.dayMonth(now) + '</div><h1 class="serif">' + App.t('nav_chores') + '</h1></div>' +
      (V.hist ? chips() : '') +
      (c.total ? '<div class="ch-total">' + App.ring(c.done, c.total, 76) + '<b class="num">' + c.done + '/' + c.total + '</b></div>' : '') + '</header>';
    if (V.sel > 0 && !V.hist) return '<div class="ch">' + head + '<div class="ch-empty serif">' + App.t('ch_hist_off') + '</div></div>';
    if (!gs.length) return '<div class="ch">' + head + '<div class="ch-empty serif">' + (past ? App.t('ch_hist_none') : App.t('ch_none') + '<br><i>' + App.t('ch_none2') + '</i>') + '</div></div>';
    return '<div class="ch">' + head + '<div class="ch-cols" style="grid-template-columns:repeat(' + Math.min(gs.length, 4) + ',1fr)">' + gs.map(function (g) { return column(g, !!past); }).join('') + '</div></div>';
  }

  // The last week is fetched when the screen opens and again when it has gone stale or the day has changed.
  function loadHistory() {
    if (!App.backend.choreHistory) return;
    if (V.hist && V.histDay === D.chores.day && Date.now() - V.histAt < 60000) return;
    App.backend.choreHistory(7).then(function (r) {
      V.histAt = Date.now(); V.histDay = D.chores.day;
      if (r) V.hist = r;
      if (App.current === 'chores') paint();
    });
  }

  function paint() {
    if (!V.el) return;
    var sc = V.el.querySelector('.ch-cols'), tops = [];
    if (sc) tops = App.$$('.ch-list', V.el).map(function (l) { return l.scrollTop; });
    V.el.innerHTML = html();
    App.$$('.ch-list', V.el).forEach(function (l, i) { l.scrollTop = tops[i] || 0; });
  }

  App.register('chores', {
    minutely: true,
    resume: function () {
      if (V.sel) { V.sel = 0; paint(); }
      loadHistory();
    },
    show: function (el) {
      V.sel = 0;
      if (App.current === 'chores') loadHistory();
      if (!V.el) {
        V.el = el;
        el.addEventListener('click', function (e) {
          var d = e.target.closest('[data-day]');
          if (d) { V.sel = +d.dataset.day; paint(); return; }
          var b = e.target.closest('[data-chore]');
          if (!b) return;
          var item = D.chores.items.filter(function (i) { return i.id === b.dataset.chore && i.person === b.dataset.person; })[0];
          if (item) App.backend.chore(item.id, item.person, !item.done);
        });
      }
      paint();
    }
  });
  App.on('chores', function () { if (App.current === 'chores') paint(); else if (App.views.chores) App.views.chores._dirty = true; });
})();
