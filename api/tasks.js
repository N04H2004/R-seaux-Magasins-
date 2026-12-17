// The community manager's to-do list, kept apart from the timesheet: what is planned lives here, the time really spent
// is logged as shifts (a shift can point to a task, so each task shows the time spent on it).
// Claude's key (menu → Accès Claude) may use it too, as a manager.
// GET ?cm=<id> → open tasks and those done in the last 30 days, with the minutes logged on each (a CM sees only theirs).
// POST {action}: 'add' {title, store, due, estimate} (the CM, or the direction for the CM: they are notified);
//   'update' {id, title?, store?, due?, estimate?, done?}; 'delete' {id}.
const crypto = require('crypto');
const { redis, err, fail, jsonBody, allUsers, publicUser, requireUser, notifyUsers } = require('./_lib');

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STORES = ['cessole', 'netto'];
const mins = (s) => { const [a, b] = s.start.split(':').map(Number), [c, d] = s.end.split(':').map(Number); return c * 60 + d - (a * 60 + b); };
const all = async (key) => { const f = (await redis('HGETALL', key)) || []; const o = []; for (let i = 1; i < f.length; i += 2) o.push(JSON.parse(f[i])); return o; };

async function targetCm(me, asked) {
  if (me.role === 'cm') return me;
  const cms = (await allUsers()).filter((u) => u.role === 'cm').sort((a, b) => (!!a.removed - !!b.removed) || String(b.createdAt).localeCompare(String(a.createdAt)));
  const cm = asked ? cms.find((u) => u.id === asked) : cms[0];
  if (!cm) throw err(404, 'Aucun community manager inscrit pour l\'instant');
  return cm;
}
function fields(t, b) {
  if ('title' in b) { const v = String(b.title || '').trim().slice(0, 200); if (!v) throw err(400, 'Écris la tâche'); t.title = v; }
  if ('store' in b) t.store = STORES.includes(b.store) ? b.store : null;
  if ('due' in b) t.due = DATE.test(b.due || '') ? b.due : null;
  if ('estimate' in b) { const m = Math.round(+b.estimate || 0); t.estimate = m > 0 && m <= 100 * 60 ? m : null; }
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const me = await requireUser(req, null, { allowKey: true }); // Claude's key acts as a manager (e.g. to fill the planning)
    if (req.method === 'GET') {
      const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
      const cm = await targetCm(me, q.cm);
      const spent = {};
      for (const s of await all('shifts:' + cm.id)) if (s.task && s.status === 'confirmed') spent[s.task] = (spent[s.task] || 0) + mins(s);
      const since = new Date(Date.now() - 30 * 864e5).toISOString();
      const tasks = (await all('tasks:' + cm.id)).filter((t) => !t.done || t.doneAt > since).map((t) => ({ ...t, spent: spent[t.id] || 0 }))
        .sort((a, b) => (a.done - b.done) || (a.done ? b.doneAt.localeCompare(a.doneAt) : String(a.due || '9999').localeCompare(String(b.due || '9999')) || a.createdAt.localeCompare(b.createdAt)));
      return res.json({ ok: true, cm: publicUser(cm), tasks });
    }
    if (req.method !== 'POST') throw err(405, 'Méthode non permise');
    const b = await jsonBody(req);
    const cm = await targetCm(me, b.cm);
    if (cm.removed) throw err(403, cm.firstName + ' n\'a plus de compte : sa liste est en lecture seule');
    const now = new Date().toISOString();
    if (b.action === 'add') {
      const t = { id: crypto.randomBytes(6).toString('hex'), done: false, createdBy: me.id, createdByName: me.firstName, createdAt: now };
      fields(t, { store: null, due: null, estimate: null, ...b, title: b.title });
      await redis('HSET', 'tasks:' + cm.id, t.id, JSON.stringify(t));
      if (me.id !== cm.id) await notifyUsers([cm.id], { title: 'Nouvelle tâche', body: me.firstName + ' t\'a ajouté : ' + t.title + (t.due ? ' (pour le ' + new Date(t.due + 'T12:00:00Z').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' }) + ')' : '') + '.', url: '/#planning' });
      return res.json({ ok: true, task: t });
    }
    const raw = b.id && await redis('HGET', 'tasks:' + cm.id, b.id);
    if (!raw) throw err(404, 'Tâche introuvable');
    const t = JSON.parse(raw);
    if (b.action === 'update') {
      fields(t, b);
      if ('done' in b) Object.assign(t, b.done ? { done: true, doneAt: now, doneBy: me.firstName } : { done: false, doneAt: null, doneBy: null });
      t.updatedAt = now;
      await redis('HSET', 'tasks:' + cm.id, t.id, JSON.stringify(t));
      return res.json({ ok: true, task: t });
    }
    if (b.action === 'delete') {
      await redis('HDEL', 'tasks:' + cm.id, t.id); // the time already logged on it stays in the timesheet
      return res.json({ ok: true });
    }
    throw err(400, 'Action inconnue');
  } catch (e) { fail(res, e); }
};
