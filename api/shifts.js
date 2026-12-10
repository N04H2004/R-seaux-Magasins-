// The community manager's timesheet.
// GET ?cm=<id>&from=YYYY-MM-DD&to=YYYY-MM-DD → shifts in that range (a CM only ever sees their own).
// POST {action}: 'save' (create or edit), 'delete', 'respond' (CM accepts or declines a shift the direction proposed),
//   'day' {date, slot} (one of the day's posts, up to 5: the CM ticks that they posted and says which post; the direction
//   leaves feedback on each post). A day is {date, posts: [{posted, post, feedback…}]}, plus summary fields kept for
//   the meeting tab: posted (any post), post (all the posts), feedback (all the feedback).
// Status: 'confirmed' (in the timesheet), 'proposed' (by the direction, waiting for the CM), 'declined'.
// A CM can change a week until Sunday 23:59 Paris time; the direction can change anything at any time.
const crypto = require('crypto');
const { redis, err, fail, jsonBody, allUsers, publicUser, requireUser, parisNow, weekLocked, mondayOf, reopenedWeeks, cmLocked, notifyUsers, dayView, MAX_POSTS, isBoss } = require('./_lib');

const DATE = /^\d{4}-\d{2}-\d{2}$/, TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const dShort = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const dLong = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const when = (s) => dLong.format(new Date(s.date + 'T12:00:00Z')) + ' de ' + s.start.replace(':', ' h ') + ' à ' + s.end.replace(':', ' h ');

async function loadShift(cmId, id) {
  const raw = await redis('HGET', 'shifts:' + cmId, id);
  return raw ? JSON.parse(raw) : null;
}
const store = (s) => redis('HSET', 'shifts:' + s.cm, s.id, JSON.stringify(s));

// Which CM the request is about: yourself if you are one; for the direction, the one asked for or the only one.
async function targetCm(me, asked) {
  if (me.role === 'cm') return me;
  // active CMs first, then removed ones, whose timesheet stays readable
  const cms = (await allUsers()).filter((u) => u.role === 'cm').sort((a, b) => (!!a.removed - !!b.removed) || String(b.createdAt).localeCompare(String(a.createdAt)));
  const cm = asked ? cms.find((u) => u.id === asked) : cms[0];
  if (!cm) throw err(404, 'Aucun community manager inscrit pour l\'instant');
  return cm;
}

function readFields(b) {
  const f = { date: String(b.date || ''), start: String(b.start || ''), end: String(b.end || ''), note: String(b.note || '').trim().slice(0, 1000), task: /^[0-9a-f]{12}$/.test(b.task || '') ? b.task : null };
  if (!DATE.test(f.date) || isNaN(new Date(f.date + 'T12:00:00Z'))) throw err(400, 'Date invalide');
  if (!TIME.test(f.start) || !TIME.test(f.end)) throw err(400, 'Heures invalides');
  if (f.end <= f.start) throw err(400, 'L\'heure de fin doit être après l\'heure de début');
  return f;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const me = await requireUser(req, null, { allowKey: true }); // Claude's key: read, and feedback on posts only
    if (req.method === 'GET') {
      const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
      const cm = await targetCm(me, q.cm);
      const from = DATE.test(q.from || '') ? q.from : '0000-00-00', to = DATE.test(q.to || '') ? q.to : '9999-99-99';
      const all = Object.values(((await redis('HGETALL', 'shifts:' + cm.id)) || []).reduce((o, v, i, a) => (i % 2 ? o : { ...o, [v]: JSON.parse(a[i + 1]) }), {}));
      const shifts = all.filter((s) => s.date >= from && s.date <= to).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
      // proposals still waiting, whatever the week, so the CM always sees them
      const proposals = all.filter((s) => s.status === 'proposed').sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
      const cms = isBoss(me) ? (await allUsers()).filter((u) => u.role === 'cm').sort((a, b) => (!!a.removed - !!b.removed) || String(b.createdAt).localeCompare(String(a.createdAt))).map(publicUser) : [publicUser(me)];
      const flat = (await redis('HGETALL', 'days:' + cm.id)) || [];
      const days = {};
      for (let i = 0; i < flat.length; i += 2) if (flat[i] >= from && flat[i] <= to) days[flat[i]] = dayView(JSON.parse(flat[i + 1]));
      return res.json({ ok: true, cm: publicUser(cm), cms, shifts, proposals, days, reopened: await reopenedWeeks(cm.id), today: parisNow().date });
    }
    if (req.method !== 'POST') throw err(405, 'Méthode non permise');
    const b = await jsonBody(req);
    if (me.bot && b.action !== 'day') throw err(403, 'L\'accès Claude ne sert qu\'aux retours sur les posts');
    const cm = await targetCm(me, b.cm);
    const isCm = me.role === 'cm';
    const now = new Date().toISOString();
    if (cm.removed && b.action !== 'delete') throw err(403, cm.firstName + ' n\'a plus de compte : son planning est en lecture seule');

    if (b.action === 'save') {
      const f = readFields(b);
      // the CM's timesheet holds time really spent: nothing after now (planning goes in the to-do list)
      if (isCm) {
        const n = parisNow(), toMin = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
        if (f.date > n.date || (f.date === n.date && toMin(f.end) > toMin(n.time) + 5)) throw err(400, 'La timesheet sert à noter le temps déjà passé : note ce shift une fois le travail fait. Pour prévoir une tâche, ajoute-la dans « À faire ».');
      }
      if (f.task && !(await redis('HGET', 'tasks:' + cm.id, f.task))) f.task = null;
      if (b.id) {
        const s = await loadShift(cm.id, b.id);
        if (!s) throw err(404, 'Shift introuvable');
        if (isCm) {
          if (s.status !== 'confirmed') throw err(403, 'Accepte ou refuse d\'abord ce shift proposé');
          if (await cmLocked(cm.id, s.date) || await cmLocked(cm.id, f.date)) throw err(403, 'Cette semaine est verrouillée depuis dimanche 23 h 59');
        }
        Object.assign(s, f, { updatedAt: now, updatedBy: me.id });
        // the direction reworking a declined shift sends it back to the CM as a new proposal
        const reproposed = !isCm && s.status === 'declined';
        if (reproposed) { s.status = 'proposed'; delete s.reason; }
        await store(s);
        if (reproposed) await notifyUsers([cm.id], { title: 'Shift proposé à nouveau', body: me.firstName + ' te propose ' + when(s) + (s.note ? ' : ' + s.note : '') + '.', url: '/#planning' });
        return res.json({ ok: true, shift: s });
      }
      if (isCm && await cmLocked(cm.id, f.date)) throw err(403, 'Cette semaine est verrouillée depuis dimanche 23 h 59');
      // a shift the CM enters goes straight into the timesheet; one from the direction waits for the CM's answer
      const s = { id: crypto.randomBytes(6).toString('hex'), cm: cm.id, ...f, status: isCm ? 'confirmed' : 'proposed', createdBy: me.id, createdAt: now };
      await store(s);
      if (!isCm) await notifyUsers([cm.id], { title: 'Nouveau shift proposé', body: me.firstName + ' te propose ' + when(s) + (s.note ? ' : ' + s.note : '') + '.', url: '/#planning' });
      return res.json({ ok: true, shift: s });
    }

    if (b.action === 'delete') {
      const s = await loadShift(cm.id, b.id);
      if (!s) throw err(404, 'Shift introuvable');
      if (isCm && (s.status === 'proposed' || await cmLocked(cm.id, s.date))) throw err(403, s.status === 'proposed' ? 'Refuse ce shift plutôt que de le supprimer' : 'Cette semaine est verrouillée depuis dimanche 23 h 59');
      await redis('HDEL', 'shifts:' + cm.id, s.id);
      return res.json({ ok: true });
    }

    // 'toplan' {week} (direction): the week's timesheet was filled in ahead, as a plan; each confirmed shift becomes
    // an open task due that day (the one it was logged on, or a new one with its note and duration) and leaves the timesheet
    if (b.action === 'toplan') {
      if (isCm) throw err(403, 'Réservé à la direction');
      const week = DATE.test(b.week || '') ? mondayOf(b.week) : null;
      if (!week) throw err(400, 'Semaine invalide');
      const sunday = new Date(Date.parse(week + 'T12:00:00Z') + 6 * 864e5).toISOString().slice(0, 10);
      const moving = Object.values(((await redis('HGETALL', 'shifts:' + cm.id)) || []).reduce((o, v, i, a) => (i % 2 ? o : { ...o, [v]: JSON.parse(a[i + 1]) }), {}))
        .filter((x) => x.status === 'confirmed' && x.date >= week && x.date <= sunday);
      for (const x of moving) {
        const [a1, a2] = x.start.split(':').map(Number), [b1, b2] = x.end.split(':').map(Number), m = b1 * 60 + b2 - a1 * 60 - a2;
        const raw = x.task && await redis('HGET', 'tasks:' + cm.id, x.task);
        if (raw) {
          const t = JSON.parse(raw);
          Object.assign(t, { due: x.date, done: false, doneAt: null, doneBy: null, estimate: (t.estimate || 0) >= m ? t.estimate : m, updatedAt: now });
          await redis('HSET', 'tasks:' + cm.id, t.id, JSON.stringify(t));
        } else {
          const t = { id: crypto.randomBytes(6).toString('hex'), title: (x.note.split('\n')[0].trim() || 'Travail prévu').slice(0, 200), store: null, due: x.date, estimate: m > 0 ? m : null, done: false, createdBy: me.id, createdByName: me.firstName, createdAt: now };
          await redis('HSET', 'tasks:' + cm.id, t.id, JSON.stringify(t));
        }
        await redis('HDEL', 'shifts:' + cm.id, x.id);
      }
      return res.json({ ok: true, moved: moving.length });
    }

    // a closed week reopened for the CM to fill in: 'reopen' {week, message} and 'reclose' {week} (direction),
    // 'filled' {week} (the CM says they are done: the week closes again and the direction is told)
    if (['reopen', 'reclose', 'filled'].includes(b.action)) {
      const week = DATE.test(b.week || '') ? mondayOf(b.week) : null;
      if (!week) throw err(400, 'Semaine invalide');
      const sunday = new Date(Date.parse(week + 'T12:00:00Z') + 6 * 864e5).toISOString().slice(0, 10);
      const span = 'du ' + dShort.format(new Date(week + 'T12:00:00Z')) + ' au ' + dShort.format(new Date(sunday + 'T12:00:00Z'));
      if (b.action === 'filled') {
        if (!isCm) throw err(403, 'Réservé au community manager');
        await redis('HDEL', 'reopen:' + cm.id, week);
        const mine = Object.values(((await redis('HGETALL', 'shifts:' + cm.id)) || []).reduce((o, v, i, a) => (i % 2 ? o : { ...o, [v]: JSON.parse(a[i + 1]) }), {}))
          .filter((x) => x.status === 'confirmed' && x.date >= week && x.date <= sunday);
        const total = mine.reduce((t, x) => { const [a1, a2] = x.start.split(':').map(Number), [b1, b2] = x.end.split(':').map(Number); return t + b1 * 60 + b2 - a1 * 60 - a2; }, 0);
        const directors = (await allUsers()).filter((u) => isBoss(u) && !u.removed).map((u) => u.id);
        await notifyUsers(directors, { title: 'Timesheet complétée', body: me.firstName + ' a rempli sa semaine ' + span + ' : ' + Math.floor(total / 60) + ' h' + (total % 60 ? String(total % 60).padStart(2, '0') : '') + ' sur ' + mine.length + ' shift' + (mine.length > 1 ? 's' : '') + '.', url: '/#planning' });
        return res.json({ ok: true });
      }
      if (isCm) throw err(403, 'Réservé à la direction');
      if (b.action === 'reclose') { await redis('HDEL', 'reopen:' + cm.id, week); return res.json({ ok: true }); }
      if (!weekLocked(week)) throw err(400, 'Cette semaine n\'est pas encore verrouillée : ' + cm.firstName + ' peut déjà la remplir');
      const r = { by: me.firstName, at: now, until: new Date(Date.now() + 7 * 864e5).toISOString(), message: String(b.message || '').trim().slice(0, 500) };
      await redis('HSET', 'reopen:' + cm.id, week, JSON.stringify(r));
      await notifyUsers([cm.id], { title: 'Timesheet à compléter', body: me.firstName + ' te demande de remplir ta semaine ' + span + (r.message ? ' : ' + r.message : '.'), url: '/#planning' });
      return res.json({ ok: true, reopened: { week, ...r } });
    }

    if (b.action === 'day') {
      const date = String(b.date || '');
      if (!DATE.test(date) || isNaN(new Date(date + 'T12:00:00Z'))) throw err(400, 'Date invalide');
      const raw = await redis('HGET', 'days:' + cm.id, date);
      const d = dayView(raw ? JSON.parse(raw) : { date });
      if (isCm && await cmLocked(cm.id, date)) throw err(403, 'Cette semaine est verrouillée depuis dimanche 23 h 59');
      const slot = b.slot == null ? 0 : +b.slot;
      if (me.bot) { // feedback on an existing post, nothing else
        if (!('feedback' in b) || slot >= d.posts.length) throw err(403, 'L\'accès Claude ne sert qu\'aux retours sur les posts notés');
        delete b.posted; delete b.post;
      }
      if (!(Number.isInteger(slot) && slot >= 0 && slot <= d.posts.length && slot < MAX_POSTS)) throw err(400, 'Post invalide');
      const p = d.posts[slot] || (d.posts[slot] = { posted: false, post: '' });
      if ('posted' in b) p.posted = !!b.posted;
      if ('post' in b) p.post = String(b.post || '').trim().slice(0, 500);
      let newFeedback = false;
      if ('feedback' in b) {
        if (me.role !== 'manager') throw err(403, 'Seul un manager laisse un retour sur les posts');
        const fb = String(b.feedback || '').trim().slice(0, 2000);
        newFeedback = !!fb && fb !== p.feedback;
        if (fb) Object.assign(p, { feedback: fb, feedbackBy: me.firstName, feedbackAt: now });
        else { delete p.feedback; delete p.feedbackBy; delete p.feedbackAt; }
      }
      // an extra post left empty (not ticked, no text, no feedback) is dropped
      d.posts = d.posts.filter((x, i) => i === 0 || x.posted || x.post || x.feedback);
      d.updatedAt = now; d.updatedBy = me.id;
      const out = dayView(d);
      await redis('HSET', 'days:' + cm.id, date, JSON.stringify(out));
      const label = d.posts.length > 1 && p.post ? ' sur « ' + p.post + ' »' : '';
      if (newFeedback) await notifyUsers([cm.id], { title: 'Retour sur ton post', body: me.firstName + ' (' + dLong.format(new Date(date + 'T12:00:00Z')) + label + ') : ' + p.feedback, url: '/#planning' });
      return res.json({ ok: true, day: out });
    }

    if (b.action === 'respond') {
      if (!isCm) throw err(403, 'Seul le community manager répond à une proposition');
      const s = await loadShift(cm.id, b.id);
      if (!s || s.status !== 'proposed') throw err(404, 'Proposition introuvable');
      s.status = b.accept ? 'confirmed' : 'declined';
      s.reason = b.accept ? undefined : String(b.reason || '').trim().slice(0, 300);
      s.respondedAt = now;
      await store(s);
      const directors = (await allUsers()).filter((u) => isBoss(u) && !u.removed).map((u) => u.id);
      await notifyUsers(directors, {
        title: b.accept ? 'Shift accepté' : 'Shift refusé',
        body: me.firstName + (b.accept ? ' a accepté ' : ' a refusé ') + when(s) + (s.reason ? ' : « ' + s.reason + ' »' : '') + '.',
        url: '/#planning',
      });
      return res.json({ ok: true, shift: s });
    }
    throw err(400, 'Action inconnue');
  } catch (e) { fail(res, e); }
};
