// Meeting tab: the week at a glance, week-by-week trend, the CM's work, monthly goals, meeting actions,
// monthly reports (printable to PDF) and the PowerPoint for the weekly meeting with the direction.
// Reads the statistics through window.MR (set by the dashboard) and the app helpers through window.App.
(() => {
  const $ = (s) => document.querySelector(s);
  const DAY = 864e5;
  const D = (s) => new Date(s + 'T12:00:00Z');
  const iso = (t) => new Date(t).toISOString().slice(0, 10);
  const addDays = (s, n) => iso(D(s).getTime() + n * DAY);
  const fmt = (o) => new Intl.DateTimeFormat('fr-FR', { ...o, timeZone: 'UTC' });
  const fShort = fmt({ day: 'numeric', month: 'short' }), fLong = fmt({ weekday: 'long', day: 'numeric', month: 'long' }), fDay = fmt({ weekday: 'short', day: 'numeric' }), fFull = fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const sentence = (t) => (/[.!?]$/.test(t) ? t : t + '.'); // « 13 nov. » already ends with a period
  const nf = new Intl.NumberFormat('fr-FR');
  const int = (v) => (v == null ? '—' : nf.format(Math.round(v)));
  const hm = (m) => Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + String(m % 60).padStart(2, '0') : '');
  const pct = (a, b) => (b ? (a >= b ? '+' : '−') + nf.format(Math.round(Math.abs(a / b - 1) * 100)) + ' %' : '');
  const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
  const COLOR = { cessole: 'D6001C', netto: 'EE6A00' };
  const SHORT = { cessole: 'Intermarché Cessole', netto: 'Netto Temple' };

  let S = null; // state for the current render: data, week, meeting info, CM work, actions
  const el = (...a) => window.App.el(...a);

  // ---------- derived figures ----------
  // A meeting presents the full Monday → Sunday week before the week it falls in.
  function weekInfo(DATA, meeting) {
    const W = DATA.weeks || [];
    const end = addDays(meeting, -((D(meeting).getUTCDay() + 6) % 7) - 1); // the Sunday before the meeting's week
    const exact = W.find((w) => w.end === end);
    const cur = exact || W[W.length - 1]; // not updated yet: the latest complete week, flagged as such
    return { cur, prev: cur && W.find((w) => w.end === addDays(cur.end, -7)), list: W.filter((w) => !cur || w.end <= cur.end), expectedEnd: end, stale: !exact };
  }
  function nextMeeting(today, day) { // day 1 = Monday … 7 = Sunday
    const dow = (D(today).getUTCDay() + 6) % 7 + 1;
    return addDays(today, (day - dow + 7) % 7);
  }
  const monthOf = (d) => d.slice(0, 7);
  const prevMonth = (m) => iso(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 2, 15)).slice(0, 7);
  const monthEnd = (m) => iso(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0, 12));
  const curMonthEntry = (s) => (s.months || []).filter((m) => m.goals).slice(-1)[0];
  const goalFmt = (k, v) => (v == null ? '—' : k === 'watch' ? String(v).replace('.', ',') + ' s' : int(v));

  // ---------- render ----------
  async function open() {
    if (!window.MR) { $('#mt-when').textContent = 'Chargement des statistiques…'; document.addEventListener('mr-ready', open, { once: true }); return; }
    const { DATA } = window.MR;
    const me = window.App.user();
    let r;
    try {
      const info = await window.App.api('/api/meeting');
      const meeting0 = info.planned ? info.planned.date : nextMeeting(info.today, info.meetingDay);
      const w0 = weekInfo(DATA, meeting0);
      if (!w0.cur) { $('#mt-when').textContent = 'L\'historique des semaines n\'est pas encore disponible.'; return; }
      r = await window.App.api('/api/meeting?' + new URLSearchParams({ from: w0.cur.start, to: w0.cur.end }));
    } catch (x) { $('#mt-when').textContent = 'Impossible de charger la réunion : ' + x.message; return; }
    const meeting = r.planned ? r.planned.date : nextMeeting(r.today, r.meetingDay);
    const wk = weekInfo(DATA, meeting);
    const pm = prevMonth(monthOf(meeting));
    // the first meeting of a month adds the report of the month before; ?mois=AAAA-MM forces a given month
    const forced = new URLSearchParams(location.search).get('mois');
    const monthly = forced && DATA.reports && DATA.reports[forced] ? forced : +meeting.slice(8, 10) <= 7 && DATA.reports && DATA.reports[pm] ? pm : null;
    S = { DATA, wk, r, meeting, monthly, me, isDir: me.role === 'direction' };

    $('#mt-when').textContent = (r.planned ? 'Réunion planifiée : ' + fLong.format(D(meeting)) + ' à ' + r.planned.time.replace(':', ' h ') : 'Prochaine réunion : ' + fLong.format(D(meeting)) + ' (non planifiée)') + ' · semaine du ' + fShort.format(D(wk.cur.start)) + ' au ' + fShort.format(D(wk.cur.end));
    $('#mt-pptnote').textContent = sentence('À ouvrir sur ordinateur, avec les chiffres jusqu\'au ' + fShort.format(D(wk.cur.end)) + (monthly ? ' et le rapport ' + window.MR.of(monthly) : ''));
    const banner = [];
    if (wk.stale) banner.push('Les chiffres de la semaine du ' + fShort.format(D(addDays(wk.expectedEnd, -6))) + ' au ' + fShort.format(D(wk.expectedEnd)) + ' arriveront avec la prochaine mise à jour (le lundi) : en attendant, la semaine affichée est la dernière complète.');
    if (monthly) banner.push('Première réunion du mois : le rapport ' + window.MR.of(monthly) + ' est ajouté à la présentation.');
    if (!me.email) banner.push('Ajoute ton adresse e-mail (menu en haut à droite → Mon adresse e-mail) pour recevoir les invitations aux réunions.');
    $('#mt-banner').hidden = !banner.length;
    $('#mt-banner').textContent = banner.join(' ');
    $('#mt-plan').hidden = !S.isDir;
    $('#mt-plan').textContent = r.planned ? 'Modifier la réunion planifiée' : 'Planifier la réunion';
    const span = 'du lundi ' + fShort.format(D(wk.cur.start)).replace(/ .*/, '') + ' au dimanche ' + fShort.format(D(wk.cur.end));
    $('#mt-week-title').textContent = 'Semaine présentée : ' + span;
    $('#mt-cm-title').textContent = 'Travail du CM : ' + span;
    renderWeek(); renderTrend(); renderCm(); renderGoals(); renderActions(); renderReports(); renderSettings();
  }

  function storeHead(s) {
    const h = el('div', 'mt-name'); const dot = el('i', 'mt-dot'); dot.style.background = '#' + COLOR[s.id];
    h.append(dot, el('span', '', SHORT[s.id] || s.name)); return h;
  }
  function tile(l, v, sub) { const t = el('div', 'mt-tile'); t.append(el('div', 'l', l), el('div', 'v', v), el('div', 's', sub || '')); return t; }

  function renderWeek() {
    const { DATA, wk } = S;
    $('#mt-week').replaceChildren(...DATA.stores.map((s) => {
      const c = wk.cur.stores[s.id], p = wk.prev && wk.prev.stores[s.id];
      const card = el('section', 'mt-card'); card.append(storeHead(s));
      const tiles = el('div', 'mt-tiles');
      tiles.append(
        tile('Vues', int(c.views), p ? pct(c.views, p.views) + ' vs sem. préc.' : ''),
        tile('Abonnés', c.followersGained == null ? '—' : '+' + int(c.followersGained), int(c.followers) + ' au total'),
        tile('Posts', int(c.posts), c.reels ? 'dont ' + c.reels + ' Reel' + (c.reels > 1 ? 's' : '') : (p ? p.posts + ' sem. préc.' : '')),
      );
      card.append(tiles);
      const top = el('p', 'mt-top');
      if (c.topPost) { top.append('Meilleur post : '); top.append(el('b', '', c.topPost.title)); top.append(' · ' + int(c.topPost.views) + ' vues'); }
      else top.textContent = 'Aucune publication cette semaine-là.';
      card.append(top);
      return card;
    }));
  }

  function renderTrend() {
    const { DATA, wk } = S;
    const weeks = wk.list.slice(-8);
    $('#mt-trend').replaceChildren(...DATA.stores.map((s) => {
      const card = el('section', 'mt-card'); card.append(storeHead(s));
      const max = Math.max(1, ...weeks.map((w) => (w.stores[s.id] || {}).views || 0));
      const bars = el('div', 'mt-bars'); bars.style.setProperty('--mt-color', '#' + COLOR[s.id]);
      weeks.forEach((w, i) => {
        const v = (w.stores[s.id] || {}).views || 0;
        const b = el('div', 'mt-bar' + (i === weeks.length - 1 ? ' cur' : ''));
        const bar = el('i'); bar.style.height = Math.max(2, v / max * 88) + '%';
        b.title = fShort.format(D(w.start)) + ' – ' + fShort.format(D(w.end)) + ' : ' + int(v) + ' vues';
        b.append(el('b', '', v >= 1000 ? (Math.round(v / 100) / 10 + 'k').replace('.', ',') : String(v)), bar, el('small', '', fShort.format(D(w.end))));
        bars.append(b);
      });
      card.append(bars, el('p', 'mt-top', 'Vues par semaine de réunion (semaine finissant le jour indiqué).'));
      return card;
    }));
  }

  function renderCm() {
    const { r, wk } = S;
    if (!r.work.length) { $('#mt-cm').replaceChildren(el('p', 'empty', 'Aucun community manager inscrit sur cette semaine-là.')); return; }
    $('#mt-cm').replaceChildren(...r.work.map((w) => {
      const card = el('section', 'mt-card');
      card.append(el('div', 'mt-name', w.cm.firstName + (w.cm.removed ? ' (ancien compte)' : '')));
      const tiles = el('div', 'mt-tiles');
      tiles.append(tile('Heures', hm(w.minutes), w.shifts + ' shift' + (w.shifts > 1 ? 's' : '')), tile('Posts', String(w.posts || 0), w.postedDays + ' jour' + (w.postedDays > 1 ? 's' : '') + ' sur 7'), tile('Retours', String(w.feedbacks), 'de la direction'));
      card.append(tiles);
      const list = el('div', 'mt-cmrow');
      for (let i = 0; i < 7; i++) {
        const date = addDays(wk.cur.start, i), x = w.days.find((y) => y.date === date) || { minutes: 0 };
        const row = el('div', 'mt-day');
        row.append(el('b', '', cap(fDay.format(D(date)))), el('span', x.minutes || x.posted ? '' : 'm',
          (x.minutes ? hm(x.minutes) : 'Pas de shift') + (x.posted ? ' · ✓ ' + (x.post || 'posté') : x.post ? ' · ' + x.post : '')));
        for (const p of x.posts || []) if (p.feedback) row.append(el('div', 'fb', (p.feedbackBy || 'Direction') + ((x.posts.length > 1 && p.post) ? ' (' + p.post + ')' : '') + ' : ' + p.feedback));
        list.append(row);
      }
      card.append(list);
      return card;
    }));
  }

  function goalRows(s, m) {
    const { GOALS, reached } = window.MR;
    return GOALS.filter((g) => m.goals[g.k] != null).map((g) => ({ name: g.name, ok: reached(m.goals, m.actual, g.k), actual: goalFmt(g.k, m.actual[g.k]), goal: goalFmt(g.k, m.goals[g.k]) }));
  }
  function renderGoals() {
    const { DATA } = S;
    const m0 = curMonthEntry(DATA.stores[0]);
    $('#mt-goals-title').textContent = m0 ? 'Objectifs ' + window.MR.of(m0.month) : 'Objectifs du mois';
    $('#mt-goals').replaceChildren(...DATA.stores.map((s) => {
      const card = el('section', 'mt-card'); card.append(storeHead(s));
      const m = curMonthEntry(s);
      if (!m) { card.append(el('p', 'mt-top', 'Pas encore d\'objectifs.')); return card; }
      const n = window.MR.starsOf(m);
      const head = el('div', 'mt-top'); head.append(window.MR.starsEl(n, 'sm'), ' ' + n + '/5 au ' + fShort.format(D(m.through)));
      card.append(head);
      for (const g of goalRows(s, m)) {
        const row = el('div', 'mt-goal' + (g.ok ? ' ok' : ''));
        row.append(el('span', '', (g.ok ? '★ ' : '☆ ') + g.name), el('span', '', g.actual + ' / ' + g.goal)); card.append(row);
      }
      return card;
    }));
  }

  // ---------- actions ----------
  function renderActions() {
    const { r, isDir } = S;
    $('#mt-add').hidden = !isDir;
    if (!r.actions.length) { $('#mt-actions').replaceChildren(el('p', 'empty', isDir ? 'Aucune action pour l\'instant. Ajoute les décisions prises en réunion.' : 'Aucune action pour l\'instant.')); return; }
    $('#mt-actions').replaceChildren(...r.actions.map((a) => {
      const row = el('div', 'mt-act' + (a.done ? ' done' : ''));
      const cb = el('input'); cb.type = 'checkbox'; cb.checked = a.done; cb.disabled = !isDir && a.owner !== 'cm';
      cb.setAttribute('aria-label', 'Fait : ' + a.text);
      cb.addEventListener('change', async () => { try { await window.App.api('/api/meeting', { action: 'update', id: a.id, done: cb.checked }); open(); } catch (x) { window.App.toast(x.message); cb.checked = !cb.checked; } });
      const t = el('div', 't');
      t.append(el('span', '', a.text), el('small', '', 'Pour ' + (a.owner === 'cm' ? 'le CM' : 'la direction') + (a.store ? ' · ' + SHORT[a.store] : '') + ' · ' + a.createdBy + ', ' + fShort.format(new Date(a.createdAt)) + (a.done ? ' · fait' + (a.doneBy ? ' par ' + a.doneBy : '') : '')));
      row.append(cb, t);
      if (isDir) {
        const x = el('button', 'x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Supprimer l\'action');
        x.addEventListener('click', async () => { if (!confirm('Supprimer cette action ?')) return; try { await window.App.api('/api/meeting', { action: 'delete', id: a.id }); open(); } catch (e) { window.App.toast(e.message); } });
        row.append(x);
      }
      return row;
    }));
  }
  $('#mt-add').addEventListener('click', () => window.App.openSheet({
    title: 'Nouvelle action',
    fields: [['text', 'Action décidée', 'textarea'], ['owner', 'Pour', 'select', [['cm', 'Le community manager'], ['direction', 'La direction']]], ['store', 'Magasin', 'select', [['', 'Les deux'], ['cessole', 'Intermarché Cessole'], ['netto', 'Netto Temple']]]],
    okLabel: 'Ajouter',
    submit: async (v) => { await window.App.api('/api/meeting', { action: 'add', text: v.text, owner: v.owner, store: v.store || null }); window.App.toast('Action ajoutée.'); open(); },
  }));

  // ---------- planning the meeting: a prefilled Google Agenda event ----------
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = (date, mins) => { const t = D(date).getTime() - 12 * 36e5 + mins * 6e4, d = new Date(t); return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + 'T' + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + '00'; };
  function calendarUrl(p, guests) {
    const [h, m] = p.time.split(':').map(Number), start = h * 60 + m;
    const wk = weekInfo(S.DATA, p.date), mon = +p.date.slice(8, 10) <= 7 && S.DATA.reports && S.DATA.reports[prevMonth(monthOf(p.date))] ? prevMonth(monthOf(p.date)) : null;
    const details = ['Point hebdomadaire sur les réseaux sociaux d\'Intermarché Cessole et de Netto Temple.',
      sentence('Chiffres de la semaine du ' + fShort.format(D(addDays(wk.expectedEnd, -6))) + ' au ' + fShort.format(D(wk.expectedEnd)) + (mon ? ', avec le rapport ' + window.MR.of(mon) : '')),
      '', 'Présentation : ' + location.origin + '/ (onglet Réunion)'].join('\n');
    const q = new URLSearchParams({ action: 'TEMPLATE', text: 'Réunion réseaux sociaux', dates: stamp(p.date, start) + '/' + stamp(p.date, start + p.duration), ctz: 'Europe/Paris', details, vcon: 'meet' });
    if (guests.length) q.set('add', guests.join(','));
    return 'https://calendar.google.com/calendar/render?' + q;
  }
  $('#mt-plan').addEventListener('click', () => {
    const { r } = S;
    const p = r.planned || { date: S.meeting, time: '10:00', duration: 45 };
    const firstOfMonth = (d) => +d.slice(8, 10) <= 7;
    const dir = r.people.filter((u) => u.role === 'direction'), cms = r.people.filter((u) => u.role === 'cm');
    const names = (l) => l.map((u) => u.firstName).join(', ') || 'personne';
    const missing = r.people.filter((u) => !u.email).map((u) => u.firstName);
    window.App.openSheet({
      title: r.planned ? 'Modifier la réunion' : 'Planifier la réunion',
      sub: 'Google Agenda s\'ouvre avec la réunion préremplie : vérifie que Google Meet est ajouté, puis enregistre pour envoyer les invitations.\n\nDirection, invitée d\'office : ' + names(dir) + '.\nCommunity manager : ' + names(cms) + ' (proposé pour la première réunion du mois).'
        + (missing.length ? '\n\nSans adresse e-mail (pas invités) : ' + missing.join(', ') + '. Chacun l\'ajoute dans son menu → Mon adresse e-mail.' : ''),
      fields: [[['date', 'Date', 'date', null, p.date], ['time', 'Heure', 'time', null, p.time]],
        [['duration', 'Durée', 'select', [['30', '30 min'], ['45', '45 min'], ['60', '1 h'], ['90', '1 h 30']], String(p.duration)],
          ['withCm', 'Inviter le CM', 'select', [['1', 'Oui'], ['0', 'Non']], (r.planned ? r.planned.withCm : firstOfMonth(p.date)) ? '1' : '0']]],
      okLabel: 'Ouvrir Google Agenda', noFocus: true,
      remove: r.planned ? async () => { await window.App.api('/api/meeting', { action: 'unplan' }); window.App.toast('Réunion retirée de l\'appli (pense à la supprimer aussi dans Google Agenda).'); open(); } : null,
      submit: async (v) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) throw new Error('Choisis une date.');
        if (!/^\d{2}:\d{2}$/.test(v.time)) throw new Error('Choisis une heure.');
        if (v.date < r.today) throw new Error('Cette date est déjà passée.');
        const plan = { date: v.date, time: v.time, duration: +v.duration, withCm: v.withCm === '1' };
        const guests = dir.concat(plan.withCm ? cms : []).map((u) => u.email).filter(Boolean);
        // open the tab right away, inside the tap, so the browser does not block it
        const win = window.open(calendarUrl(plan, guests), '_blank');
        if (win) win.opener = null;
        await window.App.api('/api/meeting', Object.assign({ action: 'plan' }, plan));
        window.App.toast('Réunion planifiée le ' + fLong.format(D(plan.date)) + ' à ' + plan.time.replace(':', ' h ') + '.');
        if (!win) location.href = calendarUrl(plan, guests); // pop-up blocked: open it here
        open();
      },
    });    // the CM is proposed for the first meeting of a month: follow the chosen date until the choice is changed by hand
    const dateIn = document.querySelector('#sheet [name=date]'), cmIn = document.querySelector('#sheet [name=withCm]');
    let touched = !!r.planned;
    cmIn.addEventListener('change', () => { touched = true; });
    dateIn.addEventListener('change', () => { if (!touched && dateIn.value) cmIn.value = firstOfMonth(dateIn.value) ? '1' : '0'; });
  });

  // ---------- settings ----------
  function renderSettings() {
    const { r, isDir } = S;
    $('#mt-settings').hidden = !isDir;
    const sel = $('#mt-day');
    sel.replaceChildren(...DAYS.map((d, i) => { const o = el('option', '', cap(d)); o.value = i + 1; o.selected = i + 1 === r.meetingDay; return o; }));
  }
  $('#mt-day').addEventListener('change', async (e) => {
    try { await window.App.api('/api/meeting', { action: 'day', day: +e.target.value }); window.App.toast('Réunion le ' + DAYS[e.target.value - 1] + '.'); open(); }
    catch (x) { window.App.toast(x.message); }
  });

  // ---------- monthly reports ----------
  function renderReports() {
    const { DATA } = S;
    const months = Object.keys(DATA.reports || {}).sort().reverse();
    if (!months.length) { $('#mt-reports').replaceChildren(el('p', 'empty', 'Le premier rapport sera créé à la clôture du mois.')); return; }
    $('#mt-reports').replaceChildren(...months.map((m) => {
      const b = el('button', 'mt-rep'); b.type = 'button';
      const stars = DATA.stores.map((s) => { const e = (s.months || []).find((x) => x.month === m); return (SHORT[s.id] || s.name).split(' ')[0] + ' ' + (e && e.goals ? window.MR.starsOf(e) + '/5' : '—'); }).join(' · ');
      b.append(el('span', '', 'Rapport ' + window.MR.of(m) + ' ' + m.slice(0, 4)), el('small', '', stars));
      b.addEventListener('click', () => showReport(m));
      return b;
    }));
  }

  async function monthWork(m) {
    try { return (await window.App.api('/api/meeting?' + new URLSearchParams({ from: m + '-01', to: monthEnd(m) }))).work; } catch (e) { return []; }
  }
  function reportData(m, work) {
    const { DATA } = S;
    const rep = DATA.reports[m];
    return DATA.stores.map((s) => {
      const e = (s.months || []).find((x) => x.month === m);
      const r = rep.stores[s.id] || { topPosts: [], summary: [], priorities: [] };
      return { s, e, r, stars: e && e.goals ? window.MR.starsOf(e) : null, goals: e && e.goals ? goalRows(s, e) : [] };
    }).concat([{ work }]);
  }
  async function showReport(m) {
    const work = await monthWork(m);
    const parts = reportData(m, work); const w = parts.pop().work.filter((x) => x.minutes || x.postedDays);
    const body = $('#rv-body'); body.replaceChildren();
    body.append(el('h1', '', 'Rapport ' + window.MR.of(m) + ' ' + m.slice(0, 4)), el('p', 'note', 'Réseaux sociaux d\'Intermarché Cessole et de Netto Temple · source : Instagram Insights'));
    for (const p of parts) {
      const box = el('section', 'rv-store');
      const h = el('h2'); h.append(SHORT[p.s.id] + ' · ', p.stars == null ? 'pas de note' : '★'.repeat(p.stars) + '☆'.repeat(5 - p.stars) + ' (' + p.stars + '/5)'); box.append(h);
      if (p.goals.length) {
        const t = el('table', 'rv-table'); const hd = el('tr'); ['Objectif', 'Réalisé', 'Visé', ''].forEach((x, i) => hd.append(el('th', i && i < 3 ? 'n' : '', x))); t.append(hd);
        for (const g of p.goals) { const tr = el('tr'); tr.append(el('td', '', g.name), el('td', 'n', g.actual), el('td', 'n', g.goal), el('td', g.ok ? 'ok' : 'ko', g.ok ? 'Atteint' : 'Manqué')); t.append(tr); }
        box.append(t);
      }
      if (p.r.summary.length) { box.append(el('h3', '', 'Ce qu\'il faut retenir')); const ul = el('ul'); p.r.summary.forEach((x) => ul.append(el('li', '', x))); box.append(ul); }
      if (p.r.topPosts.length) { box.append(el('h3', '', 'Meilleurs posts du mois')); const ol = el('ol'); p.r.topPosts.forEach((x) => ol.append(el('li', '', x.title + ' · ' + x.format + ' · ' + int(x.views) + ' vues'))); box.append(ol); }
      if (p.r.priorities.length) { box.append(el('h3', '', 'Priorités du mois suivant')); const ul = el('ul'); p.r.priorities.forEach((x) => ul.append(el('li', '', x))); box.append(ul); }
      body.append(box);
    }
    const cm = el('section', 'rv-store'); cm.append(el('h2', '', 'Travail du community manager'));
    if (!w.length) cm.append(el('p', 'note', 'Aucune donnée de planning pour ce mois.'));
    for (const x of w) cm.append(el('p', '', x.cm.firstName + (x.cm.removed ? ' (ancien compte)' : '') + ' : ' + hm(x.minutes) + ' sur ' + x.shifts + ' shift' + (x.shifts > 1 ? 's' : '') + ', ' + (x.posts || 0) + ' post' + (x.posts > 1 ? 's' : '') + ' sur ' + x.postedDays + ' jour' + (x.postedDays > 1 ? 's' : '') + ', ' + x.feedbacks + ' retour' + (x.feedbacks > 1 ? 's' : '') + ' de la direction.'));
    body.append(cm);
    const rv = $('#report-view'); if (rv.parentElement !== document.body) document.body.append(rv);
    rv.hidden = false; rv.scrollTop = 0;
  }
  $('#rv-close').addEventListener('click', () => { $('#report-view').hidden = true; });
  $('#rv-print').addEventListener('click', () => window.print());

  // ---------- PowerPoint ----------
  function loadPptx() {
    if (window.PptxGenJS) return Promise.resolve();
    return new Promise((ok, ko) => { const s = document.createElement('script'); s.src = '/assets/vendor/pptxgen.bundle.js'; s.onload = ok; s.onerror = () => ko(new Error('Impossible de charger le générateur')); document.head.append(s); });
  }
  // choose the store(s) first: both, or a single one (its own colours; CM work and actions narrowed to it)
  $('#mt-ppt').addEventListener('click', () => {
    if (!S) return;
    window.App.openSheet({
      title: 'Présentation PowerPoint',
      sub: 'Choisis le ou les magasins à présenter. Le travail du CM, les recommandations et les actions suivent ce choix.',
      fields: [['store', 'Magasins', 'select', [['both', 'Les 2 magasins']].concat(S.DATA.stores.map((s) => [s.id, SHORT[s.id] || s.name]))]],
      okLabel: 'Télécharger',
      noFocus: true,
      submit: async (v) => {
        const b = $('#mt-ppt'), label = b.textContent; b.disabled = true; b.textContent = 'Préparation de la présentation…';
        try { await loadPptx(); await buildPpt(v.store === 'both' ? S.DATA.stores.map((s) => s.id) : [v.store]); window.App.toast('Présentation téléchargée.'); }
        catch (x) { window.App.toast('Erreur : ' + x.message); }
        finally { b.disabled = false; b.textContent = label; }
      },
    });
  });
  async function imageData(path) {
    try {
      const blob = await (await fetch(path)).blob();
      return await new Promise((ok, ko) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = ko; fr.readAsDataURL(blob); });
    } catch (e) { return null; }
  }

  async function buildPpt(ids) {
    const { DATA, wk, r, meeting, monthly } = S;
    const stores = DATA.stores.filter((s) => ids.includes(s.id)), one = stores.length === 1 ? stores[0] : null;
    const pptx = new window.PptxGenJS();
    pptx.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5 in
    pptx.title = 'Réunion réseaux sociaux du ' + meeting + (one ? ' · ' + SHORT[one.id] : '');
    pptx.theme = { headFontFace: 'Arial', bodyFontFace: 'Calibri' };
    const INK = '16191F', MUTED = '5D6573', BG = 'F4F5F7', LINE = 'DDE0E6', GOOD = '1B7A46', BAD = 'B3261E', W = 13.333, M = 0.6;
    const PLAN = '2F6FD6', PLAN_SOFT = 'EAF1FD', DONE = '1B7A46', DONE_SOFT = 'E8F5EE', GOLD = 'F2A900';
    const range = 'Semaine du ' + fShort.format(D(wk.cur.start)) + ' au ' + fShort.format(D(wk.cur.end));
    const who = one ? SHORT[one.id] : stores.map((s) => SHORT[s.id]).join(' et ');
    pptx.defineSlideMaster({
      title: 'CONTENU', background: { color: 'FFFFFF' },
      objects: [{ text: { text: 'Mes Réseaux · ' + who + ' · ' + range + ' · source : Instagram Insights', options: { x: M, y: 7.0, w: 11, h: 0.3, fontSize: 10, color: MUTED, margin: 0 } } }],
      slideNumber: { x: W - M - 0.6, y: 7.0, w: 0.6, h: 0.3, fontSize: 10, color: MUTED, align: 'right' },
    });
    const chip = (s, id, x, y, w) => s.addText(SHORT[id], { shape: pptx.shapes.ROUNDED_RECTANGLE, rectRadius: 0.5, x, y, w: w || 2.8, h: 0.42, fill: { color: COLOR[id] }, color: 'FFFFFF', fontSize: 14, bold: true, align: 'center', valign: 'middle', margin: 0 });
    // every slide: a band in the store's colour (dark for slides about both), the title, the store chip
    const slide = (title, id) => {
      const s = pptx.addSlide({ masterName: 'CONTENU' });
      s.addShape(pptx.shapes.RECTANGLE, { x: 0, y: 0, w: W, h: 0.14, fill: { color: id ? COLOR[id] : one ? COLOR[one.id] : INK }, line: { type: 'none' } });
      s.addText(title, { x: M, y: 0.4, w: W - 2 * M - (id ? 3.1 : 0), h: 0.8, fontSize: 28, bold: true, color: INK, fontFace: 'Arial', margin: 0, valign: 'middle' });
      if (id) chip(s, id, W - M - 2.8, 0.59);
      return s;
    };
    const card = (s, x, y, w, h, fill) => s.addShape(pptx.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: 0.12, fill: { color: fill || BG }, line: { type: 'none' } });
    const label = (s, text, x, y, w, color) => s.addText(text, { x, y, w, h: 0.35, fontSize: 13, bold: true, color: color || MUTED, margin: 0 });
    const delta = (a, b) => (b ? { text: (a >= b ? '▲ ' : '▼ ') + pct(a, b) + ' vs sem. préc.', color: a >= b ? GOOD : BAD } : null);
    // a key figure in its own card: value, label, a sub-line (coloured when it is a trend)
    const kpi = (s, x, y, w, h, v, l, sub, fill, accent) => {
      card(s, x, y, w, h, fill);
      if (accent) s.addShape(pptx.shapes.RECTANGLE, { x, y: y + 0.2, w: 0.08, h: h - 0.4, fill: { color: accent }, line: { type: 'none' } });
      s.addText(v, { x: x + 0.3, y: y + 0.2, w: w - 0.5, h: 0.8, fontSize: 36, bold: true, color: INK, fontFace: 'Arial', margin: 0, valign: 'bottom' });
      s.addText(l, { x: x + 0.3, y: y + 1.02, w: w - 0.5, h: 0.32, fontSize: 13.5, color: INK, margin: 0 });
      if (sub) s.addText(sub.text || sub, { x: x + 0.3, y: y + 1.34, w: w - 0.5, h: 0.32, fontSize: 12, bold: !!sub.color, color: sub.color || MUTED, margin: 0 });
    };
    const cut = (t, n) => (t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t);
    const q = (t, n) => (/^[«"“]/.test(t) ? cut(t, n) : '« ' + cut(t, n) + ' »'); // titles may already be quoted
    const inWeek = (s) => (s.posts || []).filter((p) => p.time.slice(0, 10) >= wk.cur.start && p.time.slice(0, 10) <= wk.cur.end).sort((a, b) => b.views - a.views);
    const daysOfWeek = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(wk.cur.start, i));
    const tableOpts = (x, y, w, colW, rowH) => ({ x, y, w, colW, fontSize: 12.5, color: INK, border: { type: 'solid', pt: 0.75, color: LINE }, fill: { color: 'FFFFFF' }, rowH: rowH || 0.45, valign: 'middle' });
    const head = (cells) => cells.map((c) => ({ text: c.text || c, options: { bold: true, fill: { color: BG }, align: c.align || 'left' } }));
    const w0 = r.work[0];
    const tw = w0 && w0.tasks;
    const forStores = (t) => !one || !t.store || t.store === one.id;

    // 1. title, with the store photo(s)
    const t = pptx.addSlide(); t.background = { color: one ? COLOR[one.id] : INK };
    const pics = await Promise.all(stores.map((s) => imageData('/assets/' + s.id + '.jpg')));
    const pw = 5.6;
    pics.forEach((data, i) => { if (data) t.addImage({ data, x: W - pw, y: i * 7.5 / pics.length, w: pw, h: 7.5 / pics.length, sizing: { type: 'cover', w: pw, h: 7.5 / pics.length } }); });
    t.addText('Point réseaux sociaux', { x: M, y: 1.7, w: W - pw - 2 * M + 0.3, h: 1.1, fontSize: 44, bold: true, color: 'FFFFFF', fontFace: 'Arial', margin: 0 });
    t.addText(who, { x: M, y: 2.85, w: W - pw - 2 * M + 0.3, h: 0.9, fontSize: 22, bold: true, color: 'FFFFFF', margin: 0, valign: 'top' });
    t.addText(cap(fFull.format(D(meeting))), { x: M, y: 3.95, w: W - pw - 2 * M, h: 0.45, fontSize: 18, color: 'F1F2F5', margin: 0 });
    t.addText('Semaine présentée : du ' + fShort.format(D(wk.cur.start)) + ' au ' + fShort.format(D(wk.cur.end)), { x: M, y: 4.4, w: W - pw - 2 * M, h: 0.45, fontSize: 16, color: 'F1F2F5', margin: 0 });
    if (monthly) t.addText('Avec le rapport ' + window.MR.of(monthly) + ' ' + monthly.slice(0, 4), { x: M, y: 4.85, w: W - pw - 2 * M, h: 0.45, fontSize: 15, italic: true, color: 'F1F2F5', margin: 0 });
    if (!one) stores.forEach((s, i) => chip(t, s.id, M + i * 3.0, 5.8));

    // 2. the three things to remember
    const msgs = [];
    for (const s of stores) {
      const c = wk.cur.stores[s.id] || {}, p = wk.prev && wk.prev.stores[s.id], m = curMonthEntry(s);
      msgs.push({ id: s.id, text: SHORT[s.id] + ' : ' + int(c.views) + ' vues' + (p && p.views ? ' (' + pct(c.views, p.views) + ' sur une semaine)' : '') + (c.topPost ? ', porté par ' + q(c.topPost.title, 60) + ' (' + int(c.topPost.views) + ' vues)' : ', aucune publication cette semaine') + '.' });
      if (one && m) {
        const n = window.MR.starsOf(m);
        msgs.push({ id: s.id, text: 'Objectifs ' + window.MR.of(m.month) + ' : ' + n + ' étoile' + (n > 1 ? 's' : '') + ' sur 5 pour l\'instant, ' + int(m.actual.posts) + ' publication' + (m.actual.posts > 1 ? 's' : '') + ' sur ' + int(m.goals.posts) + ' visées et ' + int(m.actual.followers) + ' abonnés pour ' + int(m.goals.followers) + ' visés.' });
      } else if (m) msgs[msgs.length - 1].text += ' Objectifs du mois : ' + window.MR.starsOf(m) + '/5 pour l\'instant.';
    }
    if (w0) msgs.push({ id: null, text: w0.cm.firstName + ' : ' + hm(w0.minutes) + ' de travail noté' + (tw && tw.planned ? ' pour ' + hm(tw.planned) + ' prévues' : '') + ', ' + (w0.posts || 0) + ' post' + ((w0.posts || 0) > 1 ? 's' : '') + ' sur ' + w0.postedDays + ' jour' + (w0.postedDays > 1 ? 's' : '') + (tw && tw.late ? ', ' + tw.late + ' tâche' + (tw.late > 1 ? 's' : '') + ' en retard' : '') + '.' });
    const s2 = slide('L\'essentiel de la semaine');
    msgs.slice(0, 3).forEach((x, i) => {
      const y = 1.5 + i * 1.75, col = x.id ? COLOR[x.id] : PLAN;
      card(s2, M, y, W - 2 * M, 1.5);
      s2.addText(String(i + 1), { shape: pptx.shapes.OVAL, x: M + 0.35, y: y + 0.35, w: 0.8, h: 0.8, fill: { color: col }, color: 'FFFFFF', fontSize: 26, bold: true, align: 'center', valign: 'middle', margin: 0 });
      s2.addText(x.text, { x: M + 1.5, y: y + 0.15, w: W - 2 * M - 1.8, h: 1.2, fontSize: 19, color: INK, margin: 0, valign: 'middle' });
    });

    for (const s of stores) {
      const c = wk.cur.stores[s.id] || {}, p = wk.prev && wk.prev.stores[s.id], posts = inWeek(s), col = COLOR[s.id];
      // 3. the week at a glance
      const s3 = slide('La semaine en un coup d\'œil', s.id);
      const kw = (W - 2 * M - 3 * 0.3) / 4;
      kpi(s3, M, 1.45, kw, 1.85, int(c.views), 'vues', p ? delta(c.views, p.views) : null, null, col);
      kpi(s3, M + (kw + 0.3), 1.45, kw, 1.85, c.followersGained == null ? '—' : '+' + int(c.followersGained), 'nouveaux abonnés', p && p.followersGained != null ? delta(c.followersGained, p.followersGained) : int(c.followers) + ' au total', null, col);
      kpi(s3, M + 2 * (kw + 0.3), 1.45, kw, 1.85, int(c.posts), 'publications', (c.reels ? c.reels + ' Reel' + (c.reels > 1 ? 's' : '') + ' · ' : '') + (p ? p.posts + ' la semaine d\'avant' : ''), null, col);
      kpi(s3, M + 3 * (kw + 0.3), 1.45, kw, 1.85, int(c.followers), 'abonnés au total', null, null, col);
      card(s3, M, 3.6, 7.4, 3.15);
      label(s3, 'Ce qu\'il faut retenir', M + 0.3, 3.8, 6.8);
      s3.addText((s.summary || []).slice(0, 3).map((x, j, a) => ({ text: x, options: { bullet: true, breakLine: j < a.length - 1 } })), { x: M + 0.3, y: 4.2, w: 6.8, h: 2.4, fontSize: 13, color: INK, margin: 0, valign: 'top', paraSpaceAfter: 4 });
      const bx = M + 7.7, bw = W - M - bx;
      card(s3, bx, 3.6, bw, 3.15, 'FFFFFF');
      s3.addShape(pptx.shapes.ROUNDED_RECTANGLE, { x: bx, y: 3.6, w: bw, h: 3.15, rectRadius: 0.12, fill: { type: 'none' }, line: { color: col, width: 1.5 } });
      label(s3, '★ Meilleur post de la semaine', bx + 0.3, 3.8, bw - 0.6, col);
      const tp = posts[0];
      if (tp) {
        s3.addText(cut(tp.title, 80), { x: bx + 0.3, y: 4.2, w: bw - 0.6, h: 0.8, fontSize: 16, bold: true, color: INK, margin: 0, valign: 'top' });
        s3.addText(int(tp.views), { x: bx + 0.3, y: 5.0, w: bw - 0.6, h: 0.6, fontSize: 30, bold: true, color: col, fontFace: 'Arial', margin: 0 });
        s3.addText(tp.format + ' · vues · ' + int(tp.interactions) + ' réactions · ' + int(tp.shares) + ' partages', { x: bx + 0.3, y: 5.6, w: bw - 0.6, h: 0.35, fontSize: 12, color: MUTED, margin: 0 });
        if (tp.link) s3.addText('Voir sur Instagram →', { x: bx + 0.3, y: 6.1, w: bw - 0.6, h: 0.35, fontSize: 12.5, bold: true, color: col, margin: 0, hyperlink: { url: tp.link } });
      } else s3.addText('Aucune publication cette semaine-là.', { x: bx + 0.3, y: 4.25, w: bw - 0.6, h: 0.5, fontSize: 14, color: MUTED, margin: 0 });

      // 4. views day by day (when the posts went out) and week by week
      const s4 = slide('Les vues, jour par jour et semaine par semaine', s.id);
      const daily = daysOfWeek.map((d) => (s.daily || []).find((x) => x.date === d));
      s4.addChart(pptx.charts.BAR, [{ name: 'Vues', labels: daysOfWeek.map((d) => cap(fDay.format(D(d))) + (posts.some((p) => p.time.slice(0, 10) === d) ? ' ●' : '')), values: daily.map((x) => (x && x.views) || 0) }], {
        x: M, y: 1.35, w: 7.3, h: 4.1, chartColors: [col], showValue: true, dataLabelPosition: 'outEnd', dataLabelFontSize: 11, dataLabelColor: INK, dataLabelFormatCode: '#,##0',
        valAxisHidden: true, valGridLine: { style: 'none' }, catGridLine: { style: 'none' }, catAxisLabelColor: INK, catAxisLabelFontSize: 11, showLegend: false,
        showTitle: true, title: 'Vues par jour (● = jour de publication)', titleFontSize: 13, titleColor: INK,
      });
      const byDay = posts.slice().sort((a, b) => a.time.localeCompare(b.time));
      s4.addText(byDay.length ? byDay.slice(0, 5).map((p, j, a) => ({ text: cap(fDay.format(D(p.time.slice(0, 10)))) + ' : ' + p.format + ' ' + q(p.title, 55) + ' · ' + int(p.views) + ' vues', options: { bullet: true, breakLine: j < a.length - 1 } })) : 'Aucune publication cette semaine-là : les vues viennent des anciens posts.',
        { x: M, y: 5.55, w: 7.3, h: 1.3, fontSize: 11.5, color: INK, margin: 0, valign: 'top' });
      const weeks = wk.list.slice(-8);
      s4.addChart(pptx.charts.BAR, [{ name: 'Vues', labels: weeks.map((w) => fShort.format(D(w.end))), values: weeks.map((w) => (w.stores[s.id] || {}).views || 0) }], {
        x: 8.2, y: 1.35, w: W - M - 8.2, h: 5.4, chartColors: [col], showValue: true, dataLabelPosition: 'outEnd', dataLabelFontSize: 10, dataLabelColor: INK, dataLabelFormatCode: '#,##0',
        valAxisHidden: true, valGridLine: { style: 'none' }, catGridLine: { style: 'none' }, catAxisLabelColor: MUTED, catAxisLabelFontSize: 10, showLegend: false,
        showTitle: true, title: 'Vues par semaine (8 dernières)', titleFontSize: 13, titleColor: INK,
      });

      // 5. podium: the 3 best posts in detail, and the weakest one to discuss
      const recent = (s.posts || []).filter((p) => p.time.slice(0, 10) > addDays(wk.cur.end, -30) && p.time.slice(0, 10) <= wk.cur.end).sort((a, b) => b.views - a.views);
      const pool = posts.length ? posts : recent;
      const s5 = slide(posts.length ? 'Le podium des posts de la semaine' : 'Pas de post cette semaine : le podium des 30 derniers jours', s.id);
      const pcw = (W - 2 * M - 0.6) / 3;
      if (!pool.length) s5.addText('Aucune publication sur les 30 derniers jours.', { x: M, y: 1.6, w: 10, h: 0.5, fontSize: 16, color: MUTED, margin: 0 });
      pool.slice(0, 3).forEach((p, j) => {
        const x = M + j * (pcw + 0.3);
        card(s5, x, 1.4, pcw, 4.55);
        s5.addText(String(j + 1), { shape: pptx.shapes.OVAL, x: x + 0.25, y: 1.6, w: 0.6, h: 0.6, fill: { color: j ? (j === 1 ? '9AA0AB' : 'B87333') : GOLD }, color: 'FFFFFF', fontSize: 20, bold: true, align: 'center', valign: 'middle', margin: 0 });
        s5.addText(p.format + ' · ' + fShort.format(D(p.time.slice(0, 10))), { x: x + 1.0, y: 1.65, w: pcw - 1.2, h: 0.5, fontSize: 12.5, color: MUTED, margin: 0, valign: 'middle' });
        s5.addText(cut(p.title, 70), { x: x + 0.25, y: 2.3, w: pcw - 0.5, h: 0.75, fontSize: 15, bold: true, color: INK, margin: 0, valign: 'top' });
        const rows = [['Vues', int(p.views)], ['Comptes touchés', int(p.reach)], ['J\'aime', int(p.likes)], ['Commentaires', int(p.comments)], ['Enregistrements', int(p.saves)], ['Partages', int(p.shares)]];
        if (p.watch != null) rows.push(['Durée vue en moyenne', String(p.watch).replace('.', ',') + ' s']);
        if (p.skip != null) rows.push(['Swipe avant 3 s', String(p.skip).replace('.', ',') + ' %']);
        s5.addTable(rows.map(([a, b], k) => [{ text: a, options: { color: MUTED } }, { text: b, options: { align: 'right', bold: k === 0, color: k === 0 ? col : INK } }]),
          { x: x + 0.25, y: 3.1, w: pcw - 0.5, colW: [pcw - 0.5 - 1.3, 1.3], fontSize: 12, rowH: 0.29, border: { type: 'none' }, margin: 0 });
        if (p.link) s5.addText('Voir sur Instagram →', { x: x + 0.25, y: 5.5, w: pcw - 0.5, h: 0.3, fontSize: 12, bold: true, color: col, margin: 0, hyperlink: { url: p.link } });
      });
      const worst = pool.length > 3 ? pool[pool.length - 1] : null;
      s5.addText(worst ? [{ text: 'À analyser : ', options: { bold: true, color: BAD } }, { text: worst.format + ' ' + q(worst.title, 70) + ' · ' + int(worst.views) + ' vues · ' + int(worst.interactions) + ' réactions. Qu\'est-ce qui a moins marché (accroche, sujet, horaire, cover) ?' }]
        : [{ text: 'Question pour la réunion : ', options: { bold: true, color: col } }, { text: 'qu\'est-ce qui a fait la différence sur le n° 1, et comment le refaire cette semaine ?' }],
      { x: M, y: 6.1, w: W - 2 * M, h: 0.7, fontSize: 13, color: INK, margin: 0, valign: 'middle' });

      // 6. which formats work, and the followers over the month
      const s6 = slide('Quel format marche le mieux ? Et les abonnés ?', s.id);
      const f28 = (s.posts || []).filter((p) => p.time.slice(0, 10) > addDays(wk.cur.end, -28) && p.time.slice(0, 10) <= wk.cur.end);
      const fm = {}; for (const p of f28) (fm[p.format] = fm[p.format] || []).push(p.views || 0);
      const fk = Object.keys(fm).sort((a, b) => fm[b].reduce((x, y) => x + y, 0) / fm[b].length - fm[a].reduce((x, y) => x + y, 0) / fm[a].length);
      if (fk.length) s6.addChart(pptx.charts.BAR, [{ name: 'Vues moyennes', labels: fk.map((k) => k + ' (' + fm[k].length + ')'), values: fk.map((k) => Math.round(fm[k].reduce((x, y) => x + y, 0) / fm[k].length)) }], {
        x: M, y: 1.35, w: 5.9, h: 4.6, chartColors: [col], showValue: true, dataLabelPosition: 'outEnd', dataLabelFontSize: 12, dataLabelColor: INK, dataLabelFormatCode: '#,##0',
        valAxisHidden: true, valGridLine: { style: 'none' }, catGridLine: { style: 'none' }, catAxisLabelColor: INK, catAxisLabelFontSize: 12, showLegend: false,
        showTitle: true, title: 'Vues moyennes par format (4 dernières semaines, nombre de posts)', titleFontSize: 12.5, titleColor: INK,
      });
      else s6.addText('Aucune publication sur les 4 dernières semaines.', { x: M, y: 1.6, w: 5.9, h: 0.5, fontSize: 14, color: MUTED, margin: 0 });
      if (fk.length > 1) s6.addText('Le format ' + fk[0] + ' fait en moyenne ' + nf.format(Math.round((fm[fk[0]].reduce((x, y) => x + y, 0) / fm[fk[0]].length) / Math.max(1, fm[fk[fk.length - 1]].reduce((x, y) => x + y, 0) / fm[fk[fk.length - 1]].length) * 10) / 10) + ' fois plus de vues que le format ' + fk[fk.length - 1] + '.',
        { x: M, y: 6.05, w: 5.9, h: 0.7, fontSize: 13, bold: true, color: INK, margin: 0 });
      // followers rebuilt backwards from today's total and the daily gains
      const dl = (s.daily || []).slice(-30), fol = []; let f = s.followers || 0;
      for (let i = dl.length - 1; i >= 0; i--) { fol[i] = f; f -= dl[i].followers || 0; }
      if (dl.length) s6.addChart(pptx.charts.LINE, [{ name: 'Abonnés', labels: dl.map((x, i) => (i % 5 === 0 || i === dl.length - 1 ? fShort.format(D(x.date)) : '')), values: fol }], {
        x: 6.9, y: 1.35, w: W - M - 6.9, h: 4.6, chartColors: [col], lineSize: 3, lineDataSymbol: 'none', valGridLine: { color: 'EEEEEE', size: 0.5 }, catGridLine: { style: 'none' },
        valAxisLabelColor: MUTED, valAxisLabelFontSize: 10, catAxisLabelColor: MUTED, catAxisLabelFontSize: 10, showLegend: false,
        showTitle: true, title: 'Abonnés sur les 30 derniers jours', titleFontSize: 12.5, titleColor: INK,
      });
      if (dl.length) s6.addText('+' + int(fol[fol.length - 1] - (fol[0] - (dl[0].followers || 0))) + ' abonnés en 30 jours, ' + int(s.followers) + ' aujourd\'hui.', { x: 6.9, y: 6.05, w: W - M - 6.9, h: 0.7, fontSize: 13, bold: true, color: INK, margin: 0 });

      // 7. audience: who follows, where from, when they are online
      const a = s.audience || {};
      const s7 = slide('Qui sont nos abonnés ?', s.id);
      const sum = (l) => l.reduce((x, y) => x + y[1], 0) || 1;
      if (a.ages && a.ages.length) s7.addChart(pptx.charts.BAR, [{ name: 'Âge', labels: a.ages.map((x) => x[0]), values: a.ages.map((x) => Math.round(x[1] / sum(a.ages) * 100)) }], {
        x: M, y: 1.35, w: 5.9, h: 2.75, chartColors: [col], showValue: true, dataLabelPosition: 'outEnd', dataLabelFontSize: 10, dataLabelColor: INK, dataLabelFormatCode: '0"%"',
        valAxisHidden: true, valGridLine: { style: 'none' }, catGridLine: { style: 'none' }, catAxisLabelColor: INK, catAxisLabelFontSize: 10.5, showLegend: false,
        showTitle: true, title: 'Âge des abonnés (%)', titleFontSize: 12.5, titleColor: INK,
      });
      const cities = (a.cities || []).slice(0, 6);
      if (cities.length) s7.addChart(pptx.charts.BAR, [{ name: 'Villes', labels: cities.map((x) => x[0]).reverse(), values: cities.map((x) => Math.round(x[1] / sum(a.cities) * 100)).reverse() }], {
        x: M, y: 4.2, w: 5.9, h: 2.65, barDir: 'bar', chartColors: [col], showValue: true, dataLabelPosition: 'outEnd', dataLabelFontSize: 10, dataLabelColor: INK, dataLabelFormatCode: '0"%"',
        valAxisHidden: true, valGridLine: { style: 'none' }, catGridLine: { style: 'none' }, catAxisLabelColor: INK, catAxisLabelFontSize: 10.5, showLegend: false,
        showTitle: true, title: 'Villes principales (% des abonnés)', titleFontSize: 12.5, titleColor: INK,
      });
      if (a.hours && a.hours.length === 24) {
        s7.addChart(pptx.charts.BAR, [{ name: 'En ligne', labels: a.hours.map((_, h) => (h % 3 === 0 ? h + ' h' : '')), values: a.hours }], {
          x: 6.9, y: 1.35, w: W - M - 6.9, h: 4.4, chartColors: [col], valAxisHidden: true, valGridLine: { style: 'none' }, catGridLine: { style: 'none' }, catAxisLabelColor: MUTED, catAxisLabelFontSize: 10, showLegend: false, barGapWidthPct: 30,
          showTitle: true, title: 'Abonnés en ligne selon l\'heure (moyenne)', titleFontSize: 12.5, titleColor: INK,
        });
        const best = a.hours.map((v, h) => [h, v]).sort((x, y) => y[1] - x[1]).slice(0, 3).map((x) => x[0]).sort((x, y) => x - y);
        s7.addText([{ text: 'Meilleurs créneaux pour publier : ', options: { bold: true } }, { text: best.map((h) => h + ' h').join(', ') + ' (publier juste avant).' }], { x: 6.9, y: 5.9, w: W - M - 6.9, h: 0.5, fontSize: 13, color: INK, margin: 0 });
      }
      const local = cities[0] ? Math.round(cities[0][1] / sum(a.cities) * 100) : null;
      if (local != null) s7.addText(local + ' % des abonnés sont à ' + cities[0][0] + (local >= 40 ? ' : le compte touche bien la clientèle locale.' : ' : il faut davantage parler aux clients du quartier.'), { x: 6.9, y: 6.35, w: W - M - 6.9, h: 0.5, fontSize: 12.5, color: MUTED, margin: 0 });
    }

    // 8. monthly goals
    const gw = stores.length === 1 ? W - 2 * M : (W - 2 * M - 0.4) / 2;
    const m0 = curMonthEntry(stores[0]);
    const s8 = slide('Objectifs ' + (m0 ? window.MR.of(m0.month) : 'du mois') + ' : où en est-on ?', one && one.id);
    stores.forEach((s, i) => {
      const x = M + i * (gw + 0.4), m = curMonthEntry(s);
      card(s8, x, 1.4, gw, 5.3); if (!one) chip(s8, s.id, x + 0.3, 1.65);
      if (!m) return;
      const n = window.MR.starsOf(m);
      s8.addText('★'.repeat(n) + '☆'.repeat(5 - n), { x: x + gw - 3.3, y: 1.6, w: 3.0, h: 0.5, fontSize: 24, color: GOLD, align: 'right', margin: 0 });
      const rows = [head(['Objectif', { text: 'Réalisé', align: 'right' }, { text: 'Visé', align: 'right' }])];
      for (const g of goalRows(s, m)) rows.push([{ text: (g.ok ? '★ ' : '☆ ') + g.name, options: { color: g.ok ? GOOD : INK, bold: g.ok } }, { text: g.actual, options: { align: 'right' } }, { text: g.goal, options: { align: 'right' } }]);
      s8.addTable(rows, tableOpts(x + 0.3, 2.35, gw - 0.6, [gw - 0.6 - 2.6, 1.3, 1.3], 0.5));
      s8.addText(sentence('Chiffres du 1er au ' + fShort.format(D(m.through))), { x: x + 0.3, y: 6.15, w: gw - 0.6, h: 0.35, fontSize: 11.5, color: MUTED, margin: 0 });
    });

    // 9–10. monthly report, the first meeting of the month
    if (monthly) {
      const work = await monthWork(monthly);
      const parts = reportData(monthly, work); const mw = parts.pop().work.filter((x) => x.minutes || x.postedDays);
      const sel = parts.filter((p) => ids.includes(p.s.id));
      const s9 = slide('Rapport ' + window.MR.of(monthly) + ' : la note finale', one && one.id);
      sel.forEach((p, i) => {
        const x = M + i * (gw + 0.4);
        card(s9, x, 1.4, gw, 5.3); if (!one) chip(s9, p.s.id, x + 0.3, 1.65);
        if (p.stars != null) s9.addText('★'.repeat(p.stars) + '☆'.repeat(5 - p.stars), { x: x + gw - 3.3, y: 1.6, w: 3.0, h: 0.5, fontSize: 24, color: GOLD, align: 'right', margin: 0 });
        const rows = [head(['Objectif', { text: 'Réalisé', align: 'right' }, { text: 'Visé', align: 'right' }])];
        for (const g of p.goals) rows.push([{ text: (g.ok ? '★ ' : '☆ ') + g.name, options: { color: g.ok ? GOOD : BAD, bold: g.ok } }, { text: g.actual, options: { align: 'right' } }, { text: g.goal, options: { align: 'right' } }]);
        s9.addTable(rows, tableOpts(x + 0.3, 2.35, gw - 0.6, [gw - 0.6 - 2.6, 1.3, 1.3], 0.48));
        if (p.r.summary.length) s9.addText(p.r.summary[0], { x: x + 0.3, y: 5.5, w: gw - 0.6, h: 1.0, fontSize: 12.5, color: INK, margin: 0, valign: 'top' });
      });
      const s10 = slide('Rapport ' + window.MR.of(monthly) + ' : meilleurs posts et priorités', one && one.id);
      sel.forEach((p, i) => {
        const x = M + i * (gw + 0.4);
        card(s10, x, 1.4, gw, 4.6); if (!one) chip(s10, p.s.id, x + 0.3, 1.65);
        const runs = [{ text: 'Meilleurs posts', options: { bold: true, fontSize: 13, color: MUTED, breakLine: true } }]
          .concat(p.r.topPosts.map((tp) => ({ text: tp.title + ' · ' + int(tp.views) + ' vues', options: { bullet: { type: 'number' }, fontSize: 13, color: INK, breakLine: true } })))
          .concat([{ text: ' ', options: { fontSize: 6, breakLine: true } }, { text: 'Priorités du mois', options: { bold: true, fontSize: 13, color: MUTED, breakLine: true } }])
          .concat(p.r.priorities.map((x2, j, a) => ({ text: x2, options: { bullet: true, fontSize: 13, color: INK, breakLine: j < a.length - 1 } })));
        s10.addText(runs, { x: x + 0.3, y: one ? 1.6 : 2.25, w: gw - 0.6, h: 3.6, margin: 0, valign: 'top', paraSpaceAfter: 3 });
      });
      const line = mw.length ? mw.map((x) => x.cm.firstName + (x.cm.removed ? ' (ancien compte)' : '') + ' : ' + hm(x.minutes) + ' sur ' + x.shifts + ' shifts, ' + (x.posts || 0) + ' posts sur ' + x.postedDays + ' jours').join(' · ') : 'Aucune donnée de planning sur le mois.';
      s10.addText([{ text: 'Travail du CM sur le mois : ', options: { bold: true } }, { text: line }], { x: M, y: 6.2, w: W - 2 * M, h: 0.5, fontSize: 13, color: INK, margin: 0 });
    }

    // 11. CM: planned (to-do) vs done (timesheet), time per task
    const s11 = slide('Travail du CM : prévu et réalisé', one && one.id);
    if (!w0) s11.addText('Aucun community manager inscrit sur cette semaine-là.', { x: M, y: 1.5, w: 10, h: 0.5, fontSize: 16, color: MUTED, margin: 0 });
    else {
      const kh = 1.2, kx = M, kw2 = 3.4;
      s11.addText(w0.cm.firstName, { x: kx, y: 1.3, w: kw2, h: 0.4, fontSize: 18, bold: true, color: INK, margin: 0 });
      const small = (y, v, l, sub, fill, accent) => {
        card(s11, kx, y, kw2, kh, fill);
        s11.addShape(pptx.shapes.RECTANGLE, { x: kx, y: y + 0.15, w: 0.08, h: kh - 0.3, fill: { color: accent }, line: { type: 'none' } });
        s11.addText(v, { x: kx + 0.3, y: y + 0.12, w: kw2 - 0.5, h: 0.6, fontSize: 28, bold: true, color: INK, fontFace: 'Arial', margin: 0, valign: 'bottom' });
        s11.addText([{ text: l, options: { bold: true, color: accent } }, { text: sub ? ' · ' + sub : '', options: { color: MUTED } }], { x: kx + 0.3, y: y + 0.75, w: kw2 - 0.5, h: 0.32, fontSize: 12, margin: 0 });
      };
      small(1.8, hm(tw ? tw.planned : 0), 'À faire (prévu)', tw ? tw.count + ' tâche' + (tw.count > 1 ? 's' : '') : '', PLAN_SOFT, PLAN);
      small(3.1, hm(w0.minutes), 'Réalisé (noté)', w0.shifts + ' shift' + (w0.shifts > 1 ? 's' : ''), DONE_SOFT, DONE);
      small(4.4, String(w0.posts || 0), 'Posts publiés', w0.postedDays + ' j. sur 7', BG, INK);
      small(5.7, tw ? tw.done + '/' + tw.count : '—', 'Tâches terminées', tw && tw.late ? tw.late + ' en retard' : 'aucune en retard', BG, tw && tw.late ? BAD : GOOD);
      const rx = kx + kw2 + 0.4, rw = W - M - rx;
      s11.addChart(pptx.charts.BAR, [{ name: 'Prévu', labels: ['Semaine'], values: [Math.round((tw ? tw.planned : 0) / 6) / 10] }, { name: 'Réalisé', labels: ['Semaine'], values: [Math.round(w0.minutes / 6) / 10] }], {
        x: rx, y: 1.3, w: rw, h: 1.75, barDir: 'bar', barGrouping: 'clustered', chartColors: [PLAN, DONE], showValue: true, dataLabelFormatCode: '0.0" h"', dataLabelFontSize: 12, dataLabelColor: INK, dataLabelPosition: 'outEnd',
        valAxisHidden: true, catAxisHidden: true, valGridLine: { style: 'none' }, catGridLine: { style: 'none' }, showLegend: true, legendPos: 'r', legendFontSize: 12,
      });
      const tasks = tw ? tw.byTask.filter(forStores).slice(0, 7) : [];
      const rows = [head(['Tâche', 'Magasin', { text: 'Prévu', align: 'right' }, { text: 'Noté', align: 'right' }, 'Statut'])];
      for (const x of tasks) rows.push([cut(x.title, 48), x.store ? SHORT[x.store].split(' ')[0] : '—', { text: x.estimate ? hm(x.estimate) : '—', options: { align: 'right', color: PLAN } }, { text: x.minutes ? hm(x.minutes) : '—', options: { align: 'right', color: DONE, bold: true } },
        { text: x.done ? '✓ Terminée' : x.due && x.due < r.today ? 'En retard' : 'En cours', options: { color: x.done ? GOOD : x.due && x.due < r.today ? BAD : MUTED, bold: true } }]);
      if (tw && tw.untasked) rows.push([{ text: 'Temps noté sans tâche', options: { italic: true, color: MUTED } }, '', '', { text: hm(tw.untasked), options: { align: 'right', color: DONE } }, '']);
      if (rows.length > 1) s11.addTable(rows, tableOpts(rx, 3.25, rw, [rw - 4.6, 1.2, 1.0, 1.0, 1.4], 0.42));
      else s11.addText('Aucune tâche cette semaine-là : le CM peut les prévoir dans l\'appli (Planning → « À faire »).', { x: rx, y: 3.4, w: rw, h: 0.6, fontSize: 14, color: MUTED, margin: 0 });
    }

    // 12. CM day by day, with the direction's feedback
    if (w0) {
      const s12 = slide('La semaine du CM, jour par jour', one && one.id);
      const rows = [head(['Jour', { text: 'Heures', align: 'right' }, 'Post publié', 'Retour de la direction'])];
      for (const date of daysOfWeek) {
        const x = w0.days.find((y) => y.date === date) || { minutes: 0 };
        const fb = (x.posts || []).filter((p) => p.feedback).map((p) => p.feedback).join(' / ') || x.feedback || '';
        rows.push([cap(fDay.format(D(date))), { text: x.minutes ? hm(x.minutes) : '—', options: { align: 'right' } }, x.posted ? '✓ ' + ((x.posts || []).filter((p) => p.posted).map((p) => p.post).filter(Boolean).join(' + ') || x.post || 'posté') : (x.post || '—'), { text: cut(fb, 230), options: { fontSize: 10.5 } }]);
      }
      s12.addTable(rows, tableOpts(M, 1.4, W - 2 * M, [1.3, 1.0, 3.4, W - 2 * M - 5.7], 0.68));
    }

    // 13. recommendations and next week
    const s13 = slide('Recommandations et semaine prochaine', one && one.id);
    const lw = 7.6;
    card(s13, M, 1.4, lw, 5.4);
    label(s13, 'Recommandations', M + 0.3, 1.6, lw - 0.6);
    const recoRuns = [];
    stores.forEach((s) => {
      if (!one) recoRuns.push({ text: SHORT[s.id], options: { bold: true, color: COLOR[s.id], fontSize: 13, breakLine: true } });
      (s.recos || []).slice(0, one ? 4 : 2).forEach(([tt, tx]) => recoRuns.push({ text: tt + ' : ', options: { bold: true, bullet: true, fontSize: 12.5, color: INK } }, { text: tx, options: { fontSize: 12, color: INK, breakLine: true } }));
    });
    if (recoRuns.length) recoRuns[recoRuns.length - 1].options.breakLine = false;
    s13.addText(recoRuns.length ? recoRuns : 'Pas de recommandation pour l\'instant.', { x: M + 0.3, y: 2.0, w: lw - 0.6, h: 4.6, margin: 0, valign: 'top', paraSpaceAfter: 5 });
    const nx = M + lw + 0.3, nw = W - M - nx;
    card(s13, nx, 1.4, nw, 5.4, PLAN_SOFT);
    label(s13, 'Prévu la semaine prochaine (À faire)', nx + 0.3, 1.6, nw - 0.6, PLAN);
    const next = tw ? tw.next.filter(forStores).slice(0, 8) : [];
    s13.addText(next.length ? next.map((x, j, a) => ({ text: cut(x.title, 60) + (x.due ? ' · ' + fDay.format(D(x.due)) : '') + (x.estimate ? ' · ' + hm(x.estimate) : ''), options: { bullet: true, breakLine: j < a.length - 1 } })) : 'Rien de prévu pour l\'instant : à définir ensemble pendant la réunion, puis à noter dans « À faire ».',
      { x: nx + 0.3, y: 2.0, w: nw - 0.6, h: 4.6, fontSize: 12.5, color: INK, margin: 0, valign: 'top', paraSpaceAfter: 4 });

    // 14. actions
    const s14 = slide('Actions', one && one.id);
    const acts = r.actions.filter((a) => !a.store || ids.includes(a.store)).slice(0, 12);
    const arows = [head(['Action', 'Pour', 'Statut'])];
    for (const a of acts) arows.push([a.text + (a.store && !one ? ' (' + SHORT[a.store] + ')' : ''), a.owner === 'cm' ? 'Community manager' : 'Direction', { text: a.done ? '✓ Fait' : 'À faire', options: { color: a.done ? GOOD : BAD, bold: true } }]);
    if (acts.length) s14.addTable(arows, { ...tableOpts(M, 1.4, W - 2 * M, [W - 2 * M - 4.4, 2.6, 1.8], 0.45), fontSize: 13, autoPage: true });
    else s14.addText('Aucune action enregistrée. Notez les décisions de la réunion dans l\'appli (onglet Réunion).', { x: M, y: 1.5, w: W - 2 * M, h: 0.5, fontSize: 15, color: MUTED, margin: 0 });
    s14.addText('Nouvelles décisions : à ajouter dans l\'appli pendant la réunion (onglet Réunion → Actions).', { x: M, y: 6.35, w: W - 2 * M, h: 0.4, fontSize: 12, italic: true, color: MUTED, margin: 0 });

    // 15. closing
    const e = pptx.addSlide(); e.background = { color: one ? COLOR[one.id] : INK };
    e.addText('Merci !', { x: M, y: 2.0, w: W - 2 * M, h: 1.2, fontSize: 48, bold: true, color: 'FFFFFF', fontFace: 'Arial', margin: 0 });
    e.addText('Prochaine réunion : ' + fLong.format(D(addDays(meeting, 7))), { x: M, y: 3.3, w: W - 2 * M, h: 0.6, fontSize: 22, color: 'F1F2F5', margin: 0 });
    const open = r.actions.filter((a) => !a.done && (!a.store || ids.includes(a.store))).slice(0, 3);
    if (open.length) e.addText([{ text: 'D\'ici là :', options: { bold: true, breakLine: true } }].concat(open.map((a, j) => ({ text: a.text, options: { bullet: true, breakLine: j < open.length - 1 } }))), { x: M, y: 4.2, w: W - 2 * M, h: 2.2, fontSize: 16, color: 'FFFFFF', margin: 0, valign: 'top' });

    await pptx.writeFile({ fileName: 'Reunion reseaux ' + meeting + (one ? ' ' + (one.id === 'cessole' ? 'Intermarche' : 'Netto') : '') + '.pptx' });
  }

  window.Meeting = { open };
})();
