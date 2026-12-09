// The weekly meeting with the direction.
// GET ?from=YYYY-MM-DD&to=YYYY-MM-DD → meeting day, the meeting actions, and the CM work in that range
//   (hours of confirmed shifts, posts ticked, feedback), for every CM including removed ones (a CM sees only themself).
// POST {action}: 'day' {day: 1–7} sets the meeting weekday (direction);
//   'add' {text, owner: 'cm'|'direction', store} adds an action (direction);
//   'update' {id, text?, done?} edits an action (direction) or ticks it (the CM, for the actions given to the CM);
//   'delete' {id} (direction);
//   'plan' {date, time, duration, withCm} records the next meeting (direction), 'unplan' forgets it.
//   GET also returns `planned` (the next planned meeting, until its day has passed) and, for the direction,
//   `people`: the active accounts with their e-mail address, to invite them.
const crypto = require('crypto');
const { redis, err, fail, jsonBody, allUsers, activeUsers, publicUser, requireUser, parisNow, dayView } = require('./_lib');

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const hash = async (key) => {
  const flat = (await redis('HGETALL', key)) || [];
  const out = []; for (let i = 0; i < flat.length; i += 2) out.push(JSON.parse(flat[i + 1])); return out;
};
const mins = (s) => { const [a, b] = s.start.split(':').map(Number), [c, d] = s.end.split(':').map(Number); return c * 60 + d - (a * 60 + b); };

async function cmWork(cm, from, to) {
  const shifts = (await hash('shifts:' + cm.id)).filter((s) => s.status === 'confirmed' && s.date >= from && s.date <= to);
  const days = (await hash('days:' + cm.id)).map(dayView).filter((x) => x.date >= from && x.date <= to);
  const byDate = {};
  for (const s of shifts) (byDate[s.date] = byDate[s.date] || { date: s.date, minutes: 0, shifts: [] }).minutes += mins(s), byDate[s.date].shifts.push({ start: s.start, end: s.end, note: s.note || '' });
  for (const x of days) Object.assign(byDate[x.date] = byDate[x.date] || { date: x.date, minutes: 0, shifts: [] }, { posted: x.posted, postCount: x.postCount, posts: x.posts, post: x.post, feedback: x.feedback, feedbackBy: x.feedbackBy });
  return {
    cm: publicUser(cm),
    minutes: shifts.reduce((t, s) => t + mins(s), 0),
    shifts: shifts.length,
    postedDays: days.filter((x) => x.posted).length,
    posts: days.reduce((t, x) => t + x.postCount, 0),
    feedbacks: days.reduce((t, x) => t + x.posts.filter((p) => p.feedback).length, 0),
    days: Object.values(byDate).sort((a, b) => a.date.localeCompare(b.date)),
    tasks: await taskWork(cm, from, to, shifts),
  };
}

// The CM's to-do over the period, for the meeting: time planned on the period's tasks, time really logged on each
// (and without a task), how many are done, open or late, and what is planned for the 7 days after.
async function taskWork(cm, from, to, shifts) {
  const all = await hash('tasks:' + cm.id), today = parisNow().date;
  const after = new Date(Date.parse(to + 'T12:00:00Z') + 7 * 864e5).toISOString().slice(0, 10);
  const day = (t) => t.due || (t.done ? String(t.doneAt || '').slice(0, 10) : null);
  const list = all.filter((t) => { const d = day(t); return d && d >= from && d <= to; });
  const spent = {}; let untasked = 0;
  for (const s of shifts) if (s.task) spent[s.task] = (spent[s.task] || 0) + mins(s); else untasked += mins(s);
  const brief = (t) => ({ title: t.title, store: t.store || null, estimate: t.estimate || 0, minutes: spent[t.id] || 0, done: !!t.done, due: t.due || null });
  const byTask = all.filter((t) => spent[t.id] || list.includes(t)).map(brief).sort((a, b) => b.minutes - a.minutes || b.estimate - a.estimate);
  return {
    planned: list.reduce((n, t) => n + (t.estimate || 0), 0),
    count: list.length,
    done: list.filter((t) => t.done).length,
    late: all.filter((t) => !t.done && t.due && t.due < today && t.due <= to).length,
    byTask, untasked,
    next: all.filter((t) => !t.done && (!t.due || (t.due > to && t.due <= after))).map(brief).sort((a, b) => String(a.due || '9').localeCompare(String(b.due || '9'))),
  };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const me = await requireUser(req);
    const isDir = me.role === 'direction';
    if (req.method === 'GET') {
      const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
      const today = parisNow().date;
      const from = DATE.test(q.from || '') ? q.from : today, to = DATE.test(q.to || '') ? q.to : today;
      const cms = isDir ? (await allUsers()).filter((u) => u.role === 'cm') : [me];
      const work = [];
      for (const cm of cms) { const w = await cmWork(cm, from, to); if (!cm.removed || w.shifts || w.postedDays) work.push(w); }
      const actions = (await hash('actions')).sort((a, b) => (a.done - b.done) || b.createdAt.localeCompare(a.createdAt));
      const raw = await redis('GET', 'meeting:next');
      const planned = raw && JSON.parse(raw).date >= today ? JSON.parse(raw) : null;
      const people = isDir ? (await activeUsers()).map(publicUser) : undefined;
      return res.json({ ok: true, meetingDay: +(await redis('GET', 'meeting:day')) || 5, today, planned, people, work, actions });
    }
    if (req.method !== 'POST') throw err(405, 'Méthode non permise');
    const b = await jsonBody(req);
    const now = new Date().toISOString();
    if (b.action === 'day') {
      if (!isDir) throw err(403, 'Réservé à la direction');
      const day = +b.day;
      if (!(day >= 1 && day <= 7)) throw err(400, 'Jour invalide');
      await redis('SET', 'meeting:day', String(day));
      return res.json({ ok: true, meetingDay: day });
    }
    if (b.action === 'plan') {
      if (!isDir) throw err(403, 'Réservé à la direction');
      if (!DATE.test(b.date || '') || isNaN(Date.parse(b.date + 'T12:00:00Z'))) throw err(400, 'Date invalide');
      if (b.date < parisNow().date) throw err(400, 'Cette date est déjà passée');
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time || '')) throw err(400, 'Heure invalide');
      const duration = Math.round(+b.duration || 45);
      if (!(duration >= 15 && duration <= 240)) throw err(400, 'Durée invalide');
      const planned = { date: b.date, time: b.time, duration, withCm: !!b.withCm, by: me.firstName, at: now };
      await redis('SET', 'meeting:next', JSON.stringify(planned));
      return res.json({ ok: true, planned });
    }
    if (b.action === 'unplan') {
      if (!isDir) throw err(403, 'Réservé à la direction');
      await redis('DEL', 'meeting:next');
      return res.json({ ok: true });
    }
    if (b.action === 'add') {
      if (!isDir) throw err(403, 'Réservé à la direction');
      const text = String(b.text || '').trim().slice(0, 300);
      if (!text) throw err(400, 'Écris l\'action à faire');
      const a = { id: crypto.randomBytes(6).toString('hex'), text, owner: b.owner === 'direction' ? 'direction' : 'cm', store: ['netto', 'cessole'].includes(b.store) ? b.store : null, done: false, createdAt: now, createdBy: me.firstName };
      await redis('HSET', 'actions', a.id, JSON.stringify(a));
      return res.json({ ok: true, item: a });
    }
    const raw = b.id && await redis('HGET', 'actions', b.id);
    if (!raw) throw err(404, 'Action introuvable');
    const a = JSON.parse(raw);
    if (b.action === 'update') {
      if (!isDir && (a.owner !== 'cm' || 'text' in b)) throw err(403, 'Tu peux seulement cocher les actions qui te sont confiées');
      if ('text' in b && String(b.text).trim()) a.text = String(b.text).trim().slice(0, 300);
      if ('owner' in b && isDir) a.owner = b.owner === 'direction' ? 'direction' : 'cm';
      if ('done' in b) Object.assign(a, b.done ? { done: true, doneAt: now, doneBy: me.firstName } : { done: false, doneAt: null, doneBy: null });
      await redis('HSET', 'actions', a.id, JSON.stringify(a));
      return res.json({ ok: true, item: a });
    }
    if (b.action === 'delete') {
      if (!isDir) throw err(403, 'Réservé à la direction');
      await redis('HDEL', 'actions', a.id);
      return res.json({ ok: true });
    }
    throw err(400, 'Action inconnue');
  } catch (e) { fail(res, e); }
};
