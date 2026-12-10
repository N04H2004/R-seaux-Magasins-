// Claude's draft feedback on a new Instagram post. A scheduled Claude task looks at the posts published at least
// 2 hours earlier, analyses each new one (video, cover, caption, first stats and comments) and drops a draft here with
// the access key; the managers get a notification, review the text in a pop-up and publish it in one tap: it becomes
// the feedback on that day's post in the CM's planning (the CM is notified, as for any feedback).
// GET → {drafts}: with the key, every draft of the last 60 days (to skip the posts already handled);
//       for a manager, the ones waiting for review.
// POST 'add' {mediaId, store, time, permalink, format, caption, thumb, stats, text} (key only; once per post);
//      'publish' {id, text}, 'dismiss' {id} and 'restore' {id} (a dismissed one back to review) (managers).
const { redis, err, fail, jsonBody, allUsers, requireUser, notifyUsers, dayView, MAX_POSTS } = require('./_lib');

const STORES = { cessole: 'Intermarché Cessole', netto: 'Netto Temple' };
const parisDate = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
const dLong = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const all = async () => { const f = (await redis('HGETALL', 'drafts')) || []; const o = []; for (let i = 1; i < f.length; i += 2) o.push(JSON.parse(f[i])); return o; };
const str = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
const num = (v) => (v == null || v === '' || isNaN(+v) ? null : +v);
// the CM the post is credited to: the active one (the most recent if several)
const currentCm = async () => (await allUsers()).filter((u) => u.role === 'cm' && !u.removed).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
const titleOf = (d) => (str(d.caption, 300).split('\n')[0].replace(/\s*#\S+/g, '').trim() || d.format || 'Post').slice(0, 80);

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const me = await requireUser(req, null, { allowKey: true });
    if (req.method === 'GET') {
      const list = await all();
      if (me.bot) {
        const since = new Date(Date.now() - 60 * 864e5).toISOString();
        return res.json({ ok: true, drafts: list.filter((d) => d.time > since).map((d) => ({ id: d.id, store: d.store, time: d.time, status: d.status })) });
      }
      if (me.role !== 'manager') return res.json({ ok: true, drafts: [], dismissed: [] });
      const week = new Date(Date.now() - 14 * 864e5).toISOString();
      return res.json({ ok: true, drafts: list.filter((d) => d.status === 'pending').sort((a, b) => a.time.localeCompare(b.time)),
        dismissed: list.filter((d) => d.status === 'dismissed' && d.doneAt > week).sort((a, b) => b.doneAt.localeCompare(a.doneAt)) });
    }
    if (req.method !== 'POST') throw err(405, 'Méthode non permise');
    const b = await jsonBody(req);
    const now = new Date().toISOString();

    if (b.action === 'add') {
      if (!me.bot) throw err(403, 'Réservé à l\'accès Claude');
      const id = str(b.mediaId, 40);
      if (!/^\d{5,40}$/.test(id)) throw err(400, 'Identifiant de post invalide');
      if (!STORES[b.store]) throw err(400, 'Magasin inconnu');
      if (isNaN(Date.parse(b.time))) throw err(400, 'Date de publication invalide');
      const text = str(b.text, 2000);
      if (!text) throw err(400, 'Retour vide');
      const cm = await currentCm();
      const s = b.stats || {};
      const d = {
        id, store: b.store, time: new Date(b.time).toISOString(), permalink: /^https:\/\/(www\.)?instagram\.com\//.test(b.permalink || '') ? str(b.permalink, 300) : null,
        format: str(b.format, 20), caption: str(b.caption, 2200), thumb: /^https:\/\//.test(b.thumb || '') ? str(b.thumb, 2000) : null,
        stats: { views: num(s.views), reach: num(s.reach), likes: num(s.likes), comments: num(s.comments), shares: num(s.shares), saves: num(s.saves), watch: num(s.watch) },
        text, cm: cm ? cm.id : null, cmName: cm ? cm.firstName : 'Le CM', status: 'pending', createdAt: now,
      };
      if (!(await redis('HSETNX', 'drafts', id, JSON.stringify(d)))) return res.json({ ok: true, exists: true });
      const hours = Math.max(1, Math.round((Date.now() - Date.parse(d.time)) / 36e5));
      const managers = (await allUsers()).filter((u) => u.role === 'manager' && !u.removed).map((u) => u.id);
      await notifyUsers(managers, { title: d.cmName + ' a posté il y a ' + hours + ' h', body: STORES[d.store] + ' : le retour de Claude est prêt, à relire et publier.', url: '/#retour=' + id });
      return res.json({ ok: true, draft: d, notified: managers.length });
    }

    if (b.action === 'restore') {
      if (me.role !== 'manager') throw err(403, 'Réservé aux managers');
      const raw = await redis('HGET', 'drafts', str(b.id, 40));
      if (!raw) throw err(404, 'Retour introuvable');
      const d = JSON.parse(raw);
      if (d.status !== 'dismissed') throw err(409, 'Ce retour n\'est pas écarté');
      Object.assign(d, { status: 'pending', restoredBy: me.firstName, restoredAt: now }); delete d.doneBy; delete d.doneAt;
      await redis('HSET', 'drafts', d.id, JSON.stringify(d));
      return res.json({ ok: true });
    }
    if (b.action === 'publish' || b.action === 'dismiss') {
      if (me.role !== 'manager') throw err(403, 'Réservé aux managers');
      const raw = await redis('HGET', 'drafts', str(b.id, 40));
      if (!raw) throw err(404, 'Retour introuvable');
      const d = JSON.parse(raw);
      if (d.status !== 'pending') throw err(409, d.status === 'published' ? 'Ce retour a déjà été publié par ' + d.doneBy : 'Ce retour a déjà été écarté par ' + d.doneBy);
      if (b.action === 'dismiss') {
        Object.assign(d, { status: 'dismissed', doneBy: me.firstName, doneAt: now });
        await redis('HSET', 'drafts', d.id, JSON.stringify(d));
        return res.json({ ok: true });
      }
      const text = str(b.text, 2000);
      if (!text) throw err(400, 'Le retour est vide');
      const cm = d.cm && (await allUsers()).find((u) => u.id === d.cm && !u.removed) || await currentCm();
      if (!cm) throw err(404, 'Aucun community manager inscrit');
      // the day's post in the planning: the first one noted without feedback, else a new one (the CM may not have ticked it)
      const date = parisDate(d.time);
      const prev = await redis('HGET', 'days:' + cm.id, date);
      const day = dayView(prev ? JSON.parse(prev) : { date });
      let slot = day.posts.findIndex((p) => (p.posted || p.post) && !p.feedback);
      if (slot < 0) slot = day.posts.findIndex((p) => !p.posted && !p.post && !p.feedback);
      if (slot < 0) { if (day.posts.length >= MAX_POSTS) throw err(400, 'Déjà ' + MAX_POSTS + ' posts notés ce jour-là : ajoute le retour à la main'); slot = day.posts.length; day.posts.push({ posted: true, post: '' }); }
      const p = day.posts[slot];
      Object.assign(p, { posted: true, post: p.post || titleOf(d), feedback: text, feedbackBy: me.firstName, feedbackAt: now });
      Object.assign(day, { updatedAt: now, updatedBy: me.id });
      const out = dayView(day);
      await redis('HSET', 'days:' + cm.id, date, JSON.stringify(out));
      Object.assign(d, { status: 'published', text, doneBy: me.firstName, doneAt: now, date, slot });
      await redis('HSET', 'drafts', d.id, JSON.stringify(d));
      const label = out.posts.length > 1 ? ' sur « ' + p.post + ' »' : '';
      await notifyUsers([cm.id], { title: 'Retour sur ton post', body: me.firstName + ' (' + dLong.format(new Date(date + 'T12:00:00Z')) + label + ') : ' + text, url: '/#planning' });
      return res.json({ ok: true, date, slot, day: out });
    }
    throw err(400, 'Action inconnue');
  } catch (e) { fail(res, e); }
};
