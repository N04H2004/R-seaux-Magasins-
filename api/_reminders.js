// Automatic timesheet reminder, run by the daily cron (api/notify.js): when a community manager entered no shift at all
// in the last complete week (Monday → Sunday), that week is reopened for them for 7 days, as if the direction had asked
// (Planning → « Demander de remplir cette semaine »): a notification, and a reminder at every opening of the app until
// they tap « J'ai terminé ». The direction is told. Each week is reopened automatically only once.
const { redis, allUsers, parisNow, notifyUsers } = require('./_lib');

const addDays = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const dShort = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' });

async function remindEmptyWeeks() {
  const today = parisNow().date;
  const dow = (new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7; // 0 = Monday
  const week = addDays(today, -dow - 7), sunday = addDays(week, 6);
  const users = await allUsers();
  const directors = users.filter((u) => u.role === 'direction' && !u.removed).map((u) => u.id);
  const reminded = [];
  for (const cm of users.filter((u) => u.role === 'cm' && !u.removed)) {
    if (String(cm.createdAt || '').slice(0, 10) > sunday) continue; // not there yet that week
    const flat = (await redis('HGETALL', 'shifts:' + cm.id)) || [];
    let any = false;
    for (let i = 1; i < flat.length && !any; i += 2) { const s = JSON.parse(flat[i]); any = s.status === 'confirmed' && s.date >= week && s.date <= sunday; }
    if (any) continue;
    if (await redis('HGET', 'reopen:' + cm.id, week)) continue; // already reopened by the direction
    if (!(await redis('SET', 'autoreopen:' + cm.id + ':' + week, '1', 'NX', 'EX', 60 * 86400))) continue; // done before
    const r = { by: 'Rappel automatique', at: new Date().toISOString(), until: new Date(Date.now() + 7 * 864e5).toISOString(), message: 'Aucun shift n\'a été noté cette semaine-là.', auto: true };
    await redis('HSET', 'reopen:' + cm.id, week, JSON.stringify(r));
    const span = 'du ' + dShort.format(new Date(week + 'T12:00:00Z')) + ' au ' + dShort.format(new Date(sunday + 'T12:00:00Z'));
    await notifyUsers([cm.id], { title: 'Timesheet à compléter', body: 'Tu n\'as noté aucun shift ' + span + ' : ta semaine est rouverte 7 jours pour la remplir.', url: '/#planning' });
    await notifyUsers(directors, { title: 'Timesheet vide', body: cm.firstName + ' n\'a noté aucun shift ' + span + ' : la semaine lui est rouverte automatiquement, avec un rappel.', url: '/#planning' });
    reminded.push(cm.firstName);
  }
  return { week, reminded };
}

// Evening reminder (cron at 17:00 UTC, about 18 h in Paris): a CM with open tasks who logged no time today is asked to
// note the time spent on them. Once a day at most, and never on the CM's days off.
const DAYS_OFF = [0, 1, 2]; // Sunday, Monday, Tuesday (getUTCDay numbering)
async function remindToday() {
  const today = parisNow().date, reminded = [];
  if (DAYS_OFF.includes(new Date(today + 'T12:00:00Z').getUTCDay())) return { today, reminded, dayOff: true };
  for (const cm of (await allUsers()).filter((u) => u.role === 'cm' && !u.removed)) {
    const tasks = ((await redis('HGETALL', 'tasks:' + cm.id)) || []).filter((_, i) => i % 2).map((x) => JSON.parse(x)).filter((t) => !t.done);
    if (!tasks.length) continue;
    const flat = (await redis('HGETALL', 'shifts:' + cm.id)) || [];
    let any = false;
    for (let i = 1; i < flat.length && !any; i += 2) { const s = JSON.parse(flat[i]); any = s.status === 'confirmed' && s.date === today; }
    if (any) continue;
    if (!(await redis('SET', 'evening:' + cm.id + ':' + today, '1', 'NX', 'EX', 3 * 86400))) continue;
    await notifyUsers([cm.id], { title: 'Ta timesheet du jour', body: 'Tu as ' + tasks.length + ' tâche' + (tasks.length > 1 ? 's' : '') + ' en cours et rien de noté aujourd\'hui : note le temps passé (bouton « Noter du temps » sur chaque tâche).', url: '/#planning' });
    reminded.push(cm.firstName);
  }
  return { today, reminded };
}

module.exports = { remindEmptyWeeks, remindToday };
