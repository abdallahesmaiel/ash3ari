// api/poem.js — a small page per poem, so a shared link previews with the poem's title
// and its image in WhatsApp, Facebook, Telegram and the like.
// Served at /p/<postId> (see vercel.json). Anyone can open it; nothing private is exposed.
const DB = 'https://pump-station-system-default-rtdb.asia-southeast1.firebasedatabase.app';
const SITE = 'https://ash3ari.vercel.app';
const LOGO = SITE + '/icon-512.png';

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// WhatsApp and Facebook are happiest with a plain JPEG of a sane size.
function previewImage(url) {
  if (!url) return LOGO;
  if (!/res\.cloudinary\.com/.test(url)) return url;
  // swap whatever transformation is already there for a plain JPEG at a preview-friendly width
  return url.replace(/(\/upload\/)([^/]+)\//, (m, head, seg) =>
    /^[a-z]{1,3}_[^/]*$/.test(seg) ? head + 'f_jpg,q_auto,w_1200/' : head + seg + '/');
}

function page({ title, description, image, poem, author, id, missing }) {
  const url = SITE + '/p/' + encodeURIComponent(id);
  const appUrl = SITE + '/?post=' + encodeURIComponent(id);
  const head = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(appUrl)}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="أشعاري">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(image)}">
<meta property="og:image:alt" content="${esc(title)}">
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
  .card { background:#fff; border-radius:16px; padding:18px; box-shadow:0 2px 10px rgba(0,0,0,.06); border-right:4px solid #d4a574; }
  h1 { font-family:'Amiri','Times New Roman',serif; font-size:24px; margin:0 0 6px; color:#6b3f1d; }
  .by { font-size:13px; color:#8a7a6a; margin-bottom:14px; }
  .card img { width:100%; border-radius:12px; margin-bottom:14px; display:block; }
  .poem { white-space:pre-wrap; line-height:2; font-size:17px; font-family:'Amiri','Times New Roman',serif; }
  .cta { display:block; text-align:center; margin-top:20px; padding:14px; border-radius:999px; background:linear-gradient(135deg,#d4a574,#b07c45); color:#fff; text-decoration:none; font-weight:700; }
  .note { text-align:center; font-size:12px; color:#9a8b7c; margin-top:14px; }
</style>
</head>
<body>
<div class="wrap">
  <div class="brand"><img src="/icon-192.png" alt="أشعاري" width="40" height="40"><b>أشعاري</b></div>
  <div class="card">
    ${missing ? '<h1>القصيدة غير موجودة</h1><p class="by">يمكن الرابط قديم أو القصيدة اتحذفت.</p>'
      : `<h1>${esc(title)}</h1><div class="by">للشاعر: ${esc(author)}</div>
    ${image && image !== LOGO ? `<img src="${esc(image)}" alt="${esc(title)}">` : ''}
    <div class="poem">${esc(poem)}</div>`}
  </div>
  <a class="cta" href="${esc(appUrl)}">افتح في أشعاري</a>
  <div class="note">أشعاري — منصة نشر القصائد</div>
</div>
</body>
</html>`;
  return head;
}

module.exports = async (req, res) => {
  const id = (req.query && req.query.id) || '';
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300');

  if (!id || !/^[-A-Za-z0-9_]{1,80}$/.test(id)) {
    return res.status(404).send(page({ title: 'أشعاري', description: 'منصة نشر القصائد', image: LOGO, id: 'x', missing: true }));
  }

  let post = null;
  try {
    const r = await fetch(`${DB}/posts/${encodeURIComponent(id)}.json`, { headers: { Accept: 'application/json' } });
    if (r.ok) post = await r.json();
  } catch (e) {}

  if (!post || !post.title) {
    // قصيدة اتشالت أو لينك قديم: كارت عام بحالة 200 بدل 404، عشان المعاينة تبان
    return res.status(200).send(page({ title: 'أشعاري', description: 'منصة نشر القصائد', image: LOGO, id, missing: true }));
  }

  const title = String(post.title || 'قصيدة');
  const author = String(post.username || 'شاعر');
  const content = String(post.content || '');
  const description = content.replace(/\s+/g, ' ').trim().slice(0, 140) || ('قصيدة للشاعر ' + author);
  const image = previewImage(post.imageUrl || post.image || '');

  return res.status(200).send(page({ title: `${title} — أشعاري`, description, image, poem: content, author, id }));
};
