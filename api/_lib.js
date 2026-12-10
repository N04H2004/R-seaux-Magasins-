// Shared helpers for the serverless functions (Vercel, Node): storage, sessions, push notifications.
const crypto = require('crypto');
const webpush = require('web-push');

const VAPID_PUBLIC_KEY = 'BH-GaURNGiBSklxn_JLmzG--vBMv1K0gPucH_-Vd9_59hnj3jsWtb1Xh0N2Ns4_3nCubwK3bzd-hT8H2foGxXvM';

// Upstash Redis over its REST API. Vercel's Upstash integration injects KV_REST_API_*.
const redisUrl = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const redisToken = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

async function redis(...cmd) {
  if (!redisUrl || !redisToken) throw Object.assign(new Error('Stockage non configuré'), { status: 503 });
  const r = await fetch(redisUrl, { method: 'POST', headers: { Authorization: 'Bearer ' + redisToken }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}

const err = (status, message) => Object.assign(new Error(message), { status });

function fail(res, e) {
  res.status(e.status || 500).json({ ok: false, error: e.status ? e.message : 'Erreur du serveur' });
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  let raw = ''; for await (const c of req) raw += c; return JSON.parse(raw || '{}');
}

// Writes must be JSON: a cross-site <form> cannot send that without a CORS preflight, so no CSRF token is needed.
async function jsonBody(req) {
  if (!String(req.headers['content-type'] || '').includes('application/json')) throw err(415, 'JSON attendu');
  return readBody(req);
}

// ---------- accounts ----------
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

// Invitation codes decide the role. The direction can generate a new code from the app (stored in Redis,
// 'invite:<role>'); until it does, the built-in code below (only its hash lives here) or an env var applies.
const INVITES = {
  direction: process.env.INVITE_DIRECTION ? sha(process.env.INVITE_DIRECTION.trim().toUpperCase()) : 'fecdbf68df4548a7b8625d937dac97d16b5f42ef9254129906e5e66cb3667fcb',
  cm: process.env.INVITE_CM ? sha(process.env.INVITE_CM.trim().toUpperCase()) : 'ab5f9300d73797d61ca6e53127e21a5160f08e6f8592a1cb632d92d41a5aeaae',
  manager: process.env.INVITE_MANAGER ? sha(process.env.INVITE_MANAGER.trim().toUpperCase()) : null, // no built-in code: generated in the app
};
const INVITE_ROLES = ['cm', 'direction', 'manager'];
// A manager has every right of the direction, plus the feedback on the CM's posts (and Claude's drafts of it).
const BOSS = ['direction', 'manager'];
const isBoss = (u) => !!u && BOSS.includes(u.role);
async function roleForInvite(code) {
  const c = String(code || '').trim().toUpperCase();
  if (!c) return null;
  for (const role of INVITE_ROLES) {
    const current = await redis('GET', 'invite:' + role);
    if (current ? current === c : !!INVITES[role] && INVITES[role] === sha(c)) return role;
  }
  return null;
}
// A new code replaces the previous one at once: the old one stops working.
async function newInvite(role) {
  if (!INVITE_ROLES.includes(role)) throw err(400, 'Rôle inconnu');
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const code = ({ cm: 'CM-', direction: 'DIR-', manager: 'MGR-' })[role] + Array.from(crypto.randomBytes(8), (b) => A[b % A.length]).join('');
  await redis('SET', 'invite:' + role, code);
  return code;
}
async function currentInvites() {
  const out = {};
  for (const role of INVITE_ROLES) out[role] = await redis('GET', 'invite:' + role); // null: still the built-in code
  return out;
}

const normName = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
const cleanName = (s) => String(s || '').trim().replace(/\s+/g, ' ').slice(0, 40);
const hashCode = (code, salt) => crypto.scryptSync(String(code), salt, 32).toString('hex');
function checkCode(code, user) {
  const a = Buffer.from(hashCode(code, user.salt), 'hex'), b = Buffer.from(user.codeHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function setCode(user, code) {
  if (String(code || '').length < 6) throw err(400, 'Le code doit faire au moins 6 caractères');
  user.salt = crypto.randomBytes(16).toString('hex');
  user.codeHash = hashCode(code, user.salt);
}

async function getUser(id) {
  const raw = id && await redis('GET', 'user:' + id);
  return raw ? JSON.parse(raw) : null;
}
const saveUser = (u) => redis('SET', 'user:' + u.id, JSON.stringify(u));
async function allUsers() {
  const ids = (await redis('SMEMBERS', 'users')) || [];
  return (await Promise.all(ids.map(getUser))).filter(Boolean);
}
// email: given by the person in their profile, used for meeting invitations (seen only by themself and the direction)
// a CM's days off (getUTCDay numbering, 0 = Sunday): no evening reminder, greyed in the planning. Before they set
// them, the CM's usual ones: Sunday, Monday, Tuesday.
const daysOff = (u) => Array.isArray(u.daysOff) ? u.daysOff : u.role === 'cm' ? [0, 1, 2] : [];
const publicUser = (u) => ({ id: u.id, firstName: u.firstName, role: u.role, email: u.email || '', daysOff: daysOff(u), ...(u.removed ? { removed: true } : {}) });
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// A removed account keeps its record (so the old timesheet stays readable) but can no longer sign in.
const activeUsers = async () => (await allUsers()).filter((u) => !u.removed);

// ---------- sessions: a long-lived httpOnly cookie, so a phone stays signed in ----------
const SESSION_DAYS = 365;
const COOKIE = 'mr_session';
function cookieValue(req) {
  const m = String(req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)'));
  return m ? m[1] : null;
}
async function startSession(res, user) {
  const token = crypto.randomBytes(32).toString('base64url');
  await redis('SET', 'sess:' + sha(token), user.id, 'EX', SESSION_DAYS * 86400);
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`);
}
async function endSession(req, res) {
  const token = cookieValue(req);
  if (token) await redis('DEL', 'sess:' + sha(token));
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
}
async function currentUser(req) {
  const token = cookieValue(req);
  if (!token) return null;
  const key = 'sess:' + sha(token);
  const id = await redis('GET', key);
  if (!id) return null;
  await redis('EXPIRE', key, SESSION_DAYS * 86400); // sliding: each visit pushes the expiry back
  const u = await getUser(id);
  return u && !u.removed ? u : null;
}
// Claude's access: a key the direction generates in the app (menu → Accès Claude); only its hash is stored. It acts as
// « <prénom> (via Claude) » and is accepted only where a handler allows it (reading the planning, feedback on posts).
async function keyUser(req) {
  const h = String(req.headers.authorization || '').trim();
  if (!h) return null;
  const m = h.match(/(?:^|[\s:])(mr_[A-Za-z0-9_-]{30,})\s*$/); // tolerant of a doubled « Bearer » or a label pasted before the key
  if (!m) { // a safe hint, never the value: how the header looks
    const parts = h.split(/\s+/), last = parts[parts.length - 1];
    throw err(401, 'Accès Claude : clé au mauvais format (elle doit commencer par mr_). Reçu : ' + parts.length + ' mot(s), le premier « ' + (parts.length > 1 ? parts[0].slice(0, 12) : '…') + ' », le dernier de ' + last.length + ' caractères' + (h.includes('mr_') ? ', contient mr_' : ', sans mr_') + (/^proxy-injected$/.test(last) ? ' (valeur de remplacement : le proxy n\'a rien injecté)' : ''));
  }
  const raw = await redis('GET', 'botkey');
  if (!raw) throw err(401, 'Accès Claude : aucune clé active (à créer dans le menu Accès Claude)');
  const k = JSON.parse(raw);
  const a = Buffer.from(sha(m[1]), 'hex'), b = Buffer.from(k.hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw err(401, 'Accès Claude : ce n\'est pas la clé active (une autre a été créée depuis ?)');
  return { id: 'claude', firstName: k.name + ' (via Claude)', role: 'manager', bot: true };
}
async function newBotKey(me) {
  const key = 'mr_' + crypto.randomBytes(32).toString('base64url');
  await redis('SET', 'botkey', JSON.stringify({ hash: sha(key), name: me.firstName, by: me.id, createdAt: new Date().toISOString() }));
  return key;
}
async function botKeyInfo() {
  const raw = await redis('GET', 'botkey');
  if (!raw) return null;
  const k = JSON.parse(raw); return { name: k.name, createdAt: k.createdAt };
}

async function requireUser(req, role, opts) {
  const u = (await currentUser(req)) || (opts && opts.allowKey ? await keyUser(req) : null);
  if (!u) throw err(401, 'Connexion nécessaire');
  if (role === 'direction' && !isBoss(u)) throw err(403, 'Réservé à la direction');
  if (role === 'manager' && u.role !== 'manager') throw err(403, 'Réservé aux managers');
  if (role === 'cm' && u.role !== 'cm') throw err(403, 'Réservé au community manager');
  return u;
}

// ---------- dates in Paris time ----------
function parisNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
function sundayOf(date) {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + (7 - d.getUTCDay()) % 7);
  return d.toISOString().slice(0, 10);
}
// The community manager's week closes on Sunday at 23:59, Paris time.
const weekLocked = (date) => parisNow().date > sundayOf(date);
const mondayOf = (date) => new Date(Date.parse(sundayOf(date) + 'T12:00:00Z') - 6 * 864e5).toISOString().slice(0, 10);
// A closed week the direction reopened for a CM to fill in their timesheet ('reopen:<cmId>': monday → {by, at, until}).
async function reopenedWeeks(cmId) {
  const flat = (await redis('HGETALL', 'reopen:' + cmId)) || [], now = new Date().toISOString(), out = [];
  for (let i = 0; i < flat.length; i += 2) { const r = JSON.parse(flat[i + 1]); if (r.until > now) out.push({ week: flat[i], ...r }); }
  return out.sort((a, b) => a.week.localeCompare(b.week));
}
async function cmLocked(cmId, date) {
  if (!weekLocked(date)) return false;
  const raw = await redis('HGET', 'reopen:' + cmId, mondayOf(date));
  return !(raw && JSON.parse(raw).until > new Date().toISOString());
}

// ---------- the CM's posts of a day ----------
// A day as stored before several posts per day were possible ({posted, post, feedback}) becomes its first post.
const MAX_POSTS = 5;
function dayView(d) {
  const posts = Array.isArray(d.posts) ? d.posts : [{ posted: !!d.posted, post: d.post || '', ...(d.feedback ? { feedback: d.feedback, feedbackBy: d.feedbackBy || '', feedbackAt: d.feedbackAt || null } : {}) }];
  const done = posts.filter((x) => x.posted);
  return {
    date: d.date, posts, updatedAt: d.updatedAt, updatedBy: d.updatedBy,
    posted: done.length > 0, postCount: done.length,
    post: posts.map((x) => x.post).filter(Boolean).join(' · '),
    feedback: posts.map((x) => x.feedback).filter(Boolean).join('\n\n'),
    feedbackBy: [...new Set(posts.filter((x) => x.feedback).map((x) => x.feedbackBy))].join(', '),
  };
}

// ---------- push notifications ----------
function push() {
  if (!process.env.VAPID_PRIVATE_KEY) throw err(503, 'Clé VAPID_PRIVATE_KEY absente');
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:contact@mes-reseaux.app', VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  return webpush;
}
// A subscription must look like what PushManager.subscribe() returns.
function validSub(s) {
  return s && typeof s.endpoint === 'string' && /^https:\/\//.test(s.endpoint) && s.keys && typeof s.keys.p256dh === 'string' && typeof s.keys.auth === 'string';
}
// Best effort: a shift is saved even when a phone cannot be reached.
async function notifyUsers(ids, payload) {
  let wp; try { wp = push(); } catch (e) { return 0; }
  let sent = 0;
  for (const id of ids) {
    const endpoints = (await redis('SMEMBERS', 'usubs:' + id)) || [];
    for (const ep of endpoints) {
      const raw = await redis('HGET', 'subs', ep);
      if (!raw) { await redis('SREM', 'usubs:' + id, ep); continue; }
      try { await wp.sendNotification(JSON.parse(raw), JSON.stringify(payload)); sent++; }
      catch (e) { if (e.statusCode === 404 || e.statusCode === 410) { await redis('HDEL', 'subs', ep); await redis('SREM', 'usubs:' + id, ep); } }
    }
  }
  return sent;
}

module.exports = {
  VAPID_PUBLIC_KEY, redis, err, fail, readBody, jsonBody,
  roleForInvite, newInvite, currentInvites, normName, cleanName, checkCode, setCode, getUser, saveUser, allUsers, activeUsers, publicUser, daysOff, EMAIL, isBoss,
  startSession, endSession, currentUser, requireUser, newBotKey, botKeyInfo,
  parisNow, sundayOf, mondayOf, weekLocked, reopenedWeeks, cmLocked, dayView, MAX_POSTS, push, validSub, notifyUsers,
};
