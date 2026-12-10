// Daily Claude task (RETOURS_POSTS.md): Claude's draft feedback on each new Instagram post, sent to the app.
//
//   node scripts/post-feedback.js list            → scripts/out/feedback/new.json: the posts of the last 3 days,
//                                                    published at least 2 hours ago, with no draft in the app yet
//                                                    (stats, first comments, cover; video saved when Meta gives it)
//   node scripts/post-feedback.js send <file.json> → sends one draft {mediaId, text} to the app (the managers are notified)
//
// No secret here: the session's network proxy adds the Meta token to graph.facebook.com and the « Accès Claude »
// key to reseaux-magasins.vercel.app. Requests go through curl, which follows the proxy settings.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const GRAPH = 'https://graph.facebook.com/v27.0/';
const APP = 'https://reseaux-magasins.vercel.app';
const STORES = { cessole: '17841444946262250', netto: '17841432089005834' };
const OUT = path.join(__dirname, 'out', 'feedback');

function curl(args) {
  const raw = execFileSync('curl', ['-sS', '--max-time', '120', '--retry', '2', '-H', 'Authorization: Bearer proxy-injected', ...args], { encoding: 'utf8', maxBuffer: 64 << 20 });
  const j = JSON.parse(raw);
  if (j.error) throw new Error(typeof j.error === 'string' ? j.error : j.error.message);
  return j;
}
const graph = (q) => curl([GRAPH + q]);
const app = (p, body) => curl(body ? ['-X', 'POST', '-H', 'Content-Type: application/json', '--data-binary', JSON.stringify(body), APP + p] : [APP + p]);
const download = (url, file) => execFileSync('curl', ['-sS', '--max-time', '300', '-o', file, url]);

function list() {
  fs.mkdirSync(OUT, { recursive: true });
  const known = new Set(app('/api/drafts').drafts.map((d) => d.id)); // also fails early when the key is not working
  const now = Date.now(), out = [];
  for (const [store, ig] of Object.entries(STORES)) {
    const media = graph(ig + '/media?fields=id,caption,media_type,media_product_type,timestamp,permalink,thumbnail_url,media_url,like_count,comments_count&limit=10').data || [];
    for (const m of media) {
      const age = now - Date.parse(m.timestamp);
      if (age < 2 * 36e5 || age > 3 * 864e5 || known.has(m.id)) continue;
      if (m.media_product_type === 'STORY') continue;
      const metrics = m.media_type === 'VIDEO' ? 'views,reach,likes,comments,shares,saved,ig_reels_avg_watch_time' : 'views,reach,likes,comments,shares,saved';
      let stats = {};
      try { for (const x of graph(m.id + '/insights?metric=' + metrics).data || []) stats[x.name] = x.values[0].value; } catch (e) { stats.error = e.message; }
      let comments = [];
      try { comments = (graph(m.id + '/comments?fields=text,timestamp&limit=20').data || []).map((c) => c.text); } catch (e) {}
      const dir = path.join(OUT, m.id); fs.mkdirSync(dir, { recursive: true });
      const files = {};
      const cover = m.thumbnail_url || (m.media_type === 'IMAGE' ? m.media_url : null);
      if (cover) { try { download(cover, path.join(dir, 'cover.jpg')); files.cover = path.join(dir, 'cover.jpg'); } catch (e) {} }
      if (m.media_type === 'VIDEO' && m.media_url) { try { download(m.media_url, path.join(dir, 'video.mp4')); files.video = path.join(dir, 'video.mp4'); } catch (e) {} }
      if (m.media_type === 'CAROUSEL_ALBUM') {
        try {
          (graph(m.id + '/children?fields=media_type,media_url,thumbnail_url').data || []).forEach((c, i) => {
            const u = c.media_type === 'VIDEO' ? c.media_url : c.media_url || c.thumbnail_url;
            if (u) { const f = path.join(dir, 'slide' + (i + 1) + (c.media_type === 'VIDEO' ? '.mp4' : '.jpg')); download(u, f); (files.slides = files.slides || []).push(f); }
          });
        } catch (e) {}
      }
      out.push({
        mediaId: m.id, store, time: m.timestamp, permalink: m.permalink, format: m.media_type === 'VIDEO' ? 'Reel' : m.media_type === 'CAROUSEL_ALBUM' ? 'Carrousel' : 'Photo',
        caption: m.caption || '', thumb: cover, hoursSincePost: Math.round(age / 36e5),
        stats: { views: stats.views, reach: stats.reach, likes: stats.likes, comments: stats.comments, shares: stats.shares, saves: stats.saved, watch: stats.ig_reels_avg_watch_time != null ? Math.round(stats.ig_reels_avg_watch_time / 100) / 10 : null },
        comments, files, videoAvailable: !!files.video,
      });
    }
  }
  fs.writeFileSync(path.join(OUT, 'new.json'), JSON.stringify(out, null, 2));
  console.log(out.length ? out.length + ' post(s) à analyser : ' + out.map((p) => p.store + ' ' + p.format + ' ' + p.time + (p.format === 'Reel' && !p.videoAvailable ? ' (vidéo non fournie par Meta)' : '')).join(' ; ') : 'Aucun nouveau post à analyser.');
}

function send(file) {
  const draft = JSON.parse(fs.readFileSync(file, 'utf8'));
  const posts = JSON.parse(fs.readFileSync(path.join(OUT, 'new.json'), 'utf8'));
  const p = posts.find((x) => x.mediaId === draft.mediaId);
  if (!p) throw new Error('Post inconnu : lance d\'abord « list »');
  if (!String(draft.text || '').trim()) throw new Error('Retour vide');
  const r = app('/api/drafts', { action: 'add', mediaId: p.mediaId, store: p.store, time: p.time, permalink: p.permalink, format: p.format, caption: p.caption, thumb: p.thumb, stats: p.stats, text: draft.text });
  console.log(r.exists ? 'Déjà envoyé.' : 'Envoyé (' + r.notified + ' manager(s) prévenu(s)).');
}

const [cmd, arg] = process.argv.slice(2);
try {
  if (cmd === 'list') list();
  else if (cmd === 'send' && arg) send(arg);
  else { console.error('Usage : node scripts/post-feedback.js list | send <fichier.json>'); process.exit(1); }
} catch (e) { console.error('Erreur : ' + e.message); process.exit(1); }
