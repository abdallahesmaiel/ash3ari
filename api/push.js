// api/push.js — sends a web push for a notification that already exists in the database.
// The caller must be signed in, the notification must really be there for that user,
// and the phone's subscription is stored per user. No cron, no polling: it fires at the
// moment the app writes the notification.
const webpush = require('web-push');

const DB = 'https://pump-station-system-default-rtdb.asia-southeast1.firebasedatabase.app';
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
  if (toUid === caller) return res.status(200).json({ sent: 0, reason: 'self' });

  // the notification has to exist for that user, so this endpoint cannot be used to push arbitrary text
  let note = null;
  try {
    const r = await fetch(`${DB}/notifications/${encodeURIComponent(toUid)}/${encodeURIComponent(notificationId)}.json`);
    if (r.ok) note = await r.json();
  } catch (e) {}
  if (!note) return res.status(404).json({ error: 'no_such_notification' });

  let subs = null;
  try {
    const r = await fetch(`${DB}/pushSubscriptions/${encodeURIComponent(toUid)}.json`);
    if (r.ok) subs = await r.json();
  } catch (e) {
    return res.status(503).json({ error: 'db_unavailable' });
  }
  if (!subs) return res.status(200).json({ sent: 0, reason: 'no_subscription' });

  const payload = JSON.stringify({
    title: body.title || 'أشعاري',
    body: body.body || '',
    url: body.url || './index.html#notifications',
    tag: notificationId,
  });

  let sent = 0, removed = 0, failed = 0;
  const entries = Object.entries(subs);
  for (const [key, sub] of entries) {
    if (!sub || !sub.endpoint || !sub.keys) continue;
    try {
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, payload, { TTL: 3600 });
      sent++;
    } catch (e) {
      const code = e && e.statusCode;
      if (code === 404 || code === 410) {
        removed++;
        try { await fetch(`${DB}/pushSubscriptions/${encodeURIComponent(toUid)}/${encodeURIComponent(key)}.json`, { method: 'DELETE' }); } catch (e2) {}
      } else {
        failed++;
      }
    }
  }
  return res.status(200).json({ sent, removed, failed, total: entries.length });
};
