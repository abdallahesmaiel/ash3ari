// api/poet.js — a public page per poet, so a shared link previews with the poet's name
// and photo, and anyone can read it without signing in. Served at /u/<uid> (see vercel.json).
// Only what is already public is read: the display name, the photo, the badge and the poems.
// The email on the user record is never read here.
const DB = 'https://pump-station-system-default-rtdb.asia-southeast1.firebasedatabase.app';
const SITE = 'https://ash3ari.vercel.app';
const LOGO = SITE + '/icon-512.png';

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function previewImage(url) {
  if (!url) return LOGO;
  if (!/res\.cloudinary\.com/.test(url)) return url;
  return url.replace(/(\/upload\/)([^/]+)\//, (m, head, seg) =>
    /^[a-z]{1,3}_[^/]*$/.test(seg) ? head + 'f_jpg,q_auto,w_1200/' : head + seg + '/');
}

function shell({ title, description, image, body }) {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta property="og:type" content="profile">
<meta property="og:site_name" content="أشعاري">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:image" content="${esc(image)}">
<meta property="og:locale" content="ar_EG">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${esc(image)}">
<link rel="icon" href="/favicon-32.png">
<style>
  body { margin:0; background:#f7f4f0; font-family:'Cairo','Segoe UI',Tahoma,sans-serif; color:#3b2a1e; }
  .wrap { max-width:640px; margin:0 auto; padding:20px 16px 48px; }
  .brand { display:flex; align-items:center; gap:10px; margin-bottom:18px; }
  .brand img { width:40px; height:40px; border-radius:10px; }
  .brand b { font-size:18px; color:#8a5a2b; }
  .head { background:linear-gradient(135deg,#8B4513,#b07c45); border-radius:18px; padding:22px 18px; text-align:center; color:#fff; }
  .head img { width:96px; height:96px; border-radius:50%; object-fit:cover; border:3px solid #fff; box-shadow:0 3px 10px rgba(0,0,0,.2); }
  .head h1 { font-family:'Amiri','Times New Roman',serif; font-size:24px; margin:10px 0 4px; }
  .badge { display:inline-flex; align-items:center; gap:4px; background:#1877F2; color:#fff; font-size:11px; padding:2px 8px; border-radius:999px; vertical-align:middle; }
  .stats { display:flex; justify-content:center; gap:26px; margin-top:14px; font-size:13px; opacity:.95; }
  .stats b { display:block; font-size:18px; }
  .cta { display:block; text-align:center; margin:18px 0 6px; padding:14px; border-radius:999px; background:linear-gradient(135deg,#d4a574,#b07c45); color:#fff; text-decoration:none; font-weight:700; }
  h2 { font-size:16px; color:#8a5a2b; margin:22px 0 10px; }
  .poem { display:block; background:#fff; border-radius:14px; padding:14px; margin-bottom:10px; text-decoration:none; color:inherit; border-right:4px solid #d4a574; box-shadow:0 1px 6px rgba(0,0,0,.05); }
  .poem b { font-family:'Amiri','Times New Roman',serif; font-size:18px; color:#6b3f1d; display:block; margin-bottom:6px; }
  .poem span { font-size:13.5px; color:#6b5b4c; line-height:1.8; display:block; }
  .poem img { width:100%; border-radius:10px; margin-top:10px; display:block; }
  .empty { color:#9a8b7c; font-size:13px; text-align:center; padding:16px; }
  .note { text-align:center; font-size:12px; color:#9a8b7c; margin-top:16px; }
</style>
</head>
<body>
<div class="wrap">
  <div class="brand"><img src="/icon-192.png" alt="أشعاري" width="40" height="40"><b>أشعاري</b></div>
  ${body}
  <div class="note">أشعاري — منصة نشر القصائد</div>
</div>
</body>
</html>`;
}

module.exports = async (req, res) => {
  const uid = (req.query && req.query.id) || '';
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300');

  const notFound = shell({
    title: 'أشعاري',
    description: 'منصة نشر القصائد',
    image: LOGO,
    body: '<div class="head"><h1>الصفحة غير موجودة</h1></div><a class="cta" href="' + SITE + '">افتح أشعاري</a>'
  });
  if (!uid || !/^[-A-Za-z0-9_]{1,80}$/.test(uid)) return res.status(404).send(notFound);

  let user = null, posts = null;
  try {
    const [uRes, pRes] = await Promise.all([
      fetch(`${DB}/users/${encodeURIComponent(uid)}.json`, { headers: { Accept: 'application/json' } }),
      fetch(`${DB}/posts.json?orderBy="userId"&equalTo="${encodeURIComponent(uid)}"`, { headers: { Accept: 'application/json' } })
    ]);
    if (uRes.ok) user = await uRes.json();
    if (pRes.ok) posts = await pRes.json();
  } catch (e) {}

  const list = posts && typeof posts === 'object'
    ? Object.keys(posts).map(id => Object.assign({ id }, posts[id] || {})).filter(p => p && p.userId === uid)
    : [];
  list.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

  // The user record is only a bonus: once the database rules are closed this page runs with no
  // signed-in user, so everything it needs also lives on the poems themselves.
  const name = String((user && user.username) || (list[0] && list[0].username) || '').trim();
  // شاعر لسه منشرش حاجة: بنطلع كارت عام بدل 404، عشان المعاينة تبان برضه
  if (!name) {
    const generic = shell({
      title: 'شاعر على أشعاري',
      description: 'صفحة شاعر على أشعاري، منصة الشعر العربي.',
      image: LOGO,
      body: '<div class="head"><h1>شاعر على أشعاري</h1></div><a class="cta" href="' + SITE + '">افتح أشعاري</a>'
    });
    return res.status(200).send(generic);
  }

  const image = previewImage((user && user.profileImage) || (list[0] && list[0].userImage) || '');
  const verified = !!((user && user.verified) || (list[0] && list[0].verified));
  const likes = list.reduce((sum, p) => sum + (Number(p.likesCount) || 0), 0);
  const title = `${name} — أشعاري`;
  const description = list.length
    ? `ديوان ${name} على أشعاري: ${list.length} قصيدة.`
    : `صفحة ${name} على أشعاري.`;

  const poemsHtml = list.length
    ? list.slice(0, 20).map(p => {
        const img = p.imageUrl || p.image || '';
        const lines = String(p.content || '').split('\n').slice(0, 3).join('\n');
        return `<a class="poem" href="${SITE}/p/${encodeURIComponent(p.id)}">
          <b>${esc(p.title || 'قصيدة')}</b>
          <span>${esc(lines)}</span>
          ${img ? `<img src="${esc(previewImage(img))}" alt="${esc(p.title || '')}" loading="lazy">` : ''}
        </a>`;
      }).join('')
    : '<div class="empty">لسه منشرش قصايد.</div>';

  const body = `<div class="head">
      <img src="${esc(image)}" alt="${esc(name)}">
      <h1>${esc(name)} ${verified ? '<span class="badge">✓ موثق</span>' : ''}</h1>
      <div class="stats">
        <div><b>${list.length}</b> قصيدة</div>
        <div><b>${likes}</b> تفاعل</div>
      </div>
    </div>
    <a class="cta" href="${SITE}/?poet=${encodeURIComponent(uid)}">افتح صفحته في أشعاري</a>
    <h2>قصائده</h2>
    ${poemsHtml}`;

  return res.status(200).send(shell({ title, description, image, body }));
};
