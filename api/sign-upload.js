// api/sign-upload.js — Vercel serverless function (Node 24 runtime, no dependencies).
// Hands the browser a short-lived Cloudinary upload signature, but only to a
// signed-in user of the ash3ari app. The API secret never leaves the server.
//
// Guards, in order:
//   1) Origin header must be one of the site origins (when the client sends one;
//      a native app or curl sends none, and the Firebase token is the real auth).
//   2) Firebase ID token must verify (that is where the uid comes from).
//   3) Per-uid rate limit: 20 signatures an hour.
//   4) Body must declare the kind (image/video/raw) and the byte size, and the
//      size must be inside that kind's limit.
//
// Environment variables to set in Vercel (Project -> Settings -> Environment Variables):
//   CLOUDINARY_CLOUD_NAME   e.g. dxxxxxxx        (not a secret)
//   CLOUDINARY_API_KEY      9xxxxxxxxxxxxxxx     (not a secret, but keep it server-side)
//   CLOUDINARY_API_SECRET   ****************     (secret)
//   FIREBASE_WEB_API_KEY    AIzaSy...            (the same public key already in index.html)

const crypto = require('crypto');

const ALLOWED_ORIGINS = [
  'https://ash3ari.vercel.app',
  'https://abdallahesmaiel.github.io',
];

// حدود الحجم لكل نوع: صورة 25 ميجا، فيديو 200 ميجا، ملف 50 ميجا
const LIMITS = {
  image: 25 * 1024 * 1024,
  video: 200 * 1024 * 1024,
  raw: 50 * 1024 * 1024,
};
const RATE_MAX = 20;                    // توقيع لكل مستخدم في الساعة
const RATE_WINDOW_MS = 60 * 60 * 1000;
const INSTANCE_MAX = 400;               // سقف عام للنسخة الواحدة في الساعة

// العدّاد في ذاكرة النسخة (Vercel بيشغّل نسخة تفضل صاحية فترة).
// مش مخزّن على السيرفر: النسخة الجديدة بتبدأ من صفر، وكل نسخة ليها عدّادها.
// ده بيمنع الإساءة المتكررة من نفس الحساب، ومش بديل عن عدّاد دائم.
const hits = new Map();
let instanceHits = [];

function rateLimited(uid) {
  const now = Date.now();
  instanceHits = instanceHits.filter(t => now - t < RATE_WINDOW_MS);
  const mine = (hits.get(uid) || []).filter(t => now - t < RATE_WINDOW_MS);
  if (mine.length >= RATE_MAX || instanceHits.length >= INSTANCE_MAX) {
    const oldest = mine.length >= RATE_MAX ? mine[0] : instanceHits[0];
    const retry = Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - oldest)) / 1000));
    hits.set(uid, mine);
    return retry;
  }
  mine.push(now);
  hits.set(uid, mine);
  instanceHits.push(now);
  // تنضيف بسيط للذاكرة لو الحسابات كترت
  if (hits.size > 5000) {
    for (const [k, v] of hits) {
      if (!v.length || now - v[v.length - 1] > RATE_WINDOW_MS) hits.delete(k);
    }
  }
  return 0;
}

function readBody(req) {
  let b = req.body;
  if (typeof b === 'string') {
    try { b = JSON.parse(b); } catch (e) { return null; }
  }
  if (!b || typeof b !== 'object') return null;
  return b;
}

module.exports = async (req, res) => {
  const origin = req.headers.origin || '';
  if (origin && !ALLOWED_ORIGINS.includes(origin)) {
    return res.status(403).json({ error: 'bad_origin' });
  }
  if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  if (!process.env.CLOUDINARY_API_SECRET || !process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.FIREBASE_WEB_API_KEY) {
    return res.status(503).json({ error: 'not_configured' });
  }

  const auth = req.headers.authorization || '';
  const idToken = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!idToken) return res.status(401).json({ error: 'no_token' });

  // Verify the Firebase ID token using Google's public endpoint (no service account needed).
  let uid = null;
  try {
    const r = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${process.env.FIREBASE_WEB_API_KEY}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) }
    );
    if (r.ok) {
      const data = await r.json();
      uid = data && data.users && data.users[0] && data.users[0].localId;
    }
  } catch (e) {
    return res.status(503).json({ error: 'verify_unavailable' });
  }
  if (!uid) return res.status(401).json({ error: 'bad_token' });

  const wait = rateLimited(uid);
  if (wait) {
    res.setHeader('Retry-After', String(wait));
    return res.status(429).json({ error: 'rate_limited', retry_after: wait });
  }

  // النوع والحجم لازم يتقالوا في الطلب، والحجم لازم يكون داخل حد النوع
  const body = readBody(req);
  const kind = body && String(body.kind || '').toLowerCase();
  const bytes = body ? Number(body.bytes) : NaN;
  if (!kind || !Object.prototype.hasOwnProperty.call(LIMITS, kind)) {
    return res.status(400).json({ error: 'bad_kind', allowed: Object.keys(LIMITS) });
  }
  if (!Number.isFinite(bytes) || bytes <= 0) return res.status(400).json({ error: 'bad_size' });
  if (bytes > LIMITS[kind]) {
    return res.status(413).json({ error: 'too_large', kind, limit: LIMITS[kind] });
  }

  const timestamp = Math.floor(Date.now() / 1000); // valid for one hour
  const folder = `ash3ari/${uid}`;
  const signature = crypto
    .createHash('sha1')
    .update(`folder=${folder}&timestamp=${timestamp}` + process.env.CLOUDINARY_API_SECRET)
    .digest('hex');

  return res.status(200).json({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    timestamp,
    folder,
    signature,
    kind,
  });
};
