// api/push.js — sends a web push for a notification the caller just wrote.
// The caller is signed in, and sends the recipient's subscription with the request, so this
// function needs no database access at all. That matters once the database rules are closed:
// a function with no credentials cannot read another user's records.
const webpush = require('web-push');

const ALLOWED_ORIGINS = [
  'https://ash3ari.vercel.app',
  'https://abdallahesmaiel.github.io',
];

module.exports = async (req, res) => {
  const origin = req.headers.origin || '';
  if (ALLOWED_ORIGINS.includes(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });

  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, FIREBASE_WEB_API_KEY } = process.env;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY || !FIREBASE_WEB_API_KEY) {
    return res.status(503).json({ error: 'not_configured' });
  }
  webpush.setVapidDetails(VAPID_SUBJECT || 'mailto:noreply@ash3ari.app', VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

  const auth = req.headers.authorization || '';
  const idToken = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!idToken) return res.status(401).json({ error: 'no_token' });

  let caller = null;
  try {
    const r = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_WEB_API_KEY}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) }
    );
    if (r.ok) {
      const data = await r.json();
      caller = (data && data.users && data.users[0] && data.users[0].localId) || null;
    }
  } catch (e) {
    return res.status(503).json({ error: 'verify_unavailable' });
  }
  if (!caller) return res.status(401).json({ error: 'bad_token' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};

  const toUid = typeof body.toUid === 'string' ? body.toUid : '';
  const notificationId = typeof body.notificationId === 'string' ? body.notificationId : '';
  if (!toUid || !notificationId) return res.status(400).json({ error: 'missing_fields' });
  // إشعار تجريبي للجهاز نفسه: المستخدم بيبعت لنفسه عشان يتأكد إن الإشعارات شغالة
  if (toUid === caller && body.self !== true) return res.status(200).json({ sent: 0, reason: 'self' });

  const raw = Array.isArray(body.subscriptions) ? body.subscriptions : [];
  const subs = raw
    .filter(s => s && typeof s.endpoint === 'string' && s.endpoint.startsWith('https://') && s.keys && s.keys.p256dh && s.keys.auth)
    .slice(0, 10);
  if (!subs.length) return res.status(200).json({ sent: 0, reason: 'no_subscription' });

  const payload = JSON.stringify({
    uid: toUid,
    title: String(body.title || 'أشعاري').slice(0, 120),
    body: String(body.body || '').slice(0, 300),
    url: typeof body.url === 'string' ? body.url.slice(0, 300) : './index.html#notifications',
    tag: notificationId.slice(0, 80),
  });

  let sent = 0, removed = 0, failed = 0;
  for (const sub of subs) {
    try {
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } }, payload, { TTL: 3600 });
      sent++;
    } catch (e) {
      const code = e && e.statusCode;
      if (code === 404 || code === 410) removed++;
      else failed++;
    }
  }
  return res.status(200).json({ sent, removed, failed, total: subs.length });
};
