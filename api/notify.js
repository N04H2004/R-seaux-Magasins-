// Daily cron (vercel.json): announce the statistics if a new update was deployed and not announced yet, and reopen
// last week for a community manager who entered no shift in it (api/_reminders.js). ?slot=evening (second cron):
// remind a CM with open tasks who logged no time today.
const { fail } = require('./_lib');
const { announceIfNew } = require('./_announce');
const { remindEmptyWeeks, remindToday } = require('./_reminders');

module.exports = async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.authorization !== 'Bearer ' + secret) return res.status(401).json({ ok: false });
  const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  if (q.slot === 'evening') { try { return res.json({ ok: true, evening: await remindToday() }); } catch (e) { return fail(res, e); } }
  try {
    let timesheets; try { timesheets = await remindEmptyWeeks(); } catch (e) { timesheets = { error: e.message }; } // never blocks the announce
    let announce; try { announce = await announceIfNew(); } catch (e) { return res.status(e.status || 500).json({ ok: false, error: e.status ? e.message : 'Erreur du serveur', timesheets }); }
    res.json({ ok: true, ...announce, timesheets });
  } catch (e) { fail(res, e); }
};
