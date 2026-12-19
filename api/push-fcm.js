// api/push-fcm.js — sends one notification to the app devices of one user through FCM.
//
// The caller is a signed-in user of the app (same Firebase token check as sign-upload).
// The recipient's device tokens live in users/{uid}/fcmTokens/{token} = {at, platform}.
// This function reads them and sends with the Firebase Admin SDK, using the service
// account in FIREBASE_SERVICE_ACCOUNT (raw JSON, or base64 of it; never logged).
// Any token FCM says is unregistered is deleted from the database straight away.
//
// Environment:
//   FIREBASE_SERVICE_ACCOUNT   the service account JSON (raw, or base64 of it). Never logged.
//   FIREBASE_WEB_API_KEY       the public web key already used by the site.
//   FIREBASE_DB_URL            optional; defaults to this project's database.

let admin = null;
try { admin = require('firebase-admin'); } catch (e) { admin = null; }

const ALLOWED_ORIGINS = [
  'https://ash3ari.vercel.app',
  'https://abdallahesmaiel.github.io',
];
const DEFAULT_DB = 'https://pump-station-system-default-rtdb.asia-southeast1.firebasedatabase.app';

const RATE_MAX = 60;                    // إشعار لكل مستخدم في الساعة
const RATE_WINDOW_MS = 60 * 60 * 1000;
const INSTANCE_MAX = 600;
const MAX_TOKENS = 40;
const MAX_TITLE = 120, MAX_BODY = 400, MAX_DATA_KEYS = 8, MAX_DATA_LEN = 500;

// أكواد FCM اللي معناها إن التوكن ميت ولازم يتشال من القاعدة
const DEAD_CODES = [
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
  'messaging/unregistered',
];

const hits = new Map();
let instanceHits = [];

function rateLimited(uid) {
  const now = Date.now();
  instanceHits = instanceHits.filter(t => now - t < RATE_WINDOW_MS);
  const mine = (hits.get(uid) || []).filter(t => now - t < RATE_WINDOW_MS);
  if (mine.length >= RATE_MAX || instanceHits.length >= INSTANCE_MAX) {
    const oldest = mine.length >= RATE_MAX ? mine[0] : instanceHits[0];
    hits.set(uid, mine);
    return Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - oldest)) / 1000));
  }
  mine.push(now);
  hits.set(uid, mine);
  instanceHits.push(now);
  if (hits.size > 5000) {
    for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > RATE_WINDOW_MS) hits.delete(k);
  }
  return 0;
}

function readBody(req) {
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { return null; } }
  return (b && typeof b === 'object') ? b : null;
}

// حساب الخدمة: JSON عادي أو base64 لنفس الـJSON (أسهل في لصقه في إعدادات Vercel)
function serviceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) return null;
  const tryParse = (txt) => {
    try {
      const j = JSON.parse(txt);
      if (j && j.client_email && j.private_key && j.project_id) return j;
    } catch (e) {}
    return null;
  };
  return tryParse(raw) || tryParse(Buffer.from(raw, 'base64').toString('utf8'));
}

function dbBase() { return String(process.env.FIREBASE_DB_URL || DEFAULT_DB).replace(/\/+$/, ''); }

// تطبيق واحد لكل نسخة من الفانكشن (النسخة بتفضل صاحية فترة)
function adminApp(sa) {
  if (!admin) throw new Error('admin_sdk_missing');
  const existing = admin.apps && admin.apps.length ? admin.apps[0] : null;
  if (existing) return existing;
  return admin.initializeApp({
    credential: admin.credential.cert({
      projectId: sa.project_id,
      clientEmail: sa.client_email,
      privateKey: sa.private_key,
    }),
    databaseURL: dbBase(),
  });
}

async function readTokens(app, uid) {
  const snap = await app.database().ref('users/' + uid + '/fcmTokens').once('value');
  const v = snap.val() || {};
  if (!v || typeof v !== 'object') return [];
  return Object.keys(v).filter(Boolean).slice(0, MAX_TOKENS);
}

async function dropToken(app, uid, token) {
  try {
    await app.database().ref('users/' + uid + '/fcmTokens').child(token).remove();
    return true;
  } catch (e) { return false; }
}

module.exports = async (req, res) => {
  const origin = req.headers.origin || '';
  if (origin && !ALLOWED_ORIGINS.includes(origin)) return res.status(403).json({ error: 'bad_origin' });
  if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });

  if (!process.env.FIREBASE_WEB_API_KEY) return res.status(503).json({ error: 'not_configured', missing: 'FIREBASE_WEB_API_KEY' });

  // حساب الخدمة بيتفحص قبل التوكن عمداً: عشان طلب من غير توكن يبان منه
  // هل الإعداد موجود ومقروء ولا لأ، من غير ما حد يعمل حساب ولا يبعت رسالة
  const sa = serviceAccount();
  if (!sa) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    return res.status(503).json(raw
      ? { error: 'service_account_failed', detail: 'bad_json' }
      : { error: 'not_configured', missing: 'FIREBASE_SERVICE_ACCOUNT' });
  }
  if (!admin) return res.status(503).json({ error: 'not_configured', missing: 'firebase-admin' });

  const auth = req.headers.authorization || '';
  const idToken = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!idToken) return res.status(401).json({ error: 'no_token' });

  let caller = null;
  try {
    const r = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${process.env.FIREBASE_WEB_API_KEY}`,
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

  const wait = rateLimited(caller);
  if (wait) { res.setHeader('Retry-After', String(wait)); return res.status(429).json({ error: 'rate_limited', retry_after: wait }); }

  const body = readBody(req);
  const toUid = body && String(body.toUid || '').trim();
  if (!toUid || toUid.length > 128) return res.status(400).json({ error: 'bad_toUid' });
  const title = String((body && body.title) || 'أشعاري').slice(0, MAX_TITLE);
  const text = String((body && body.body) || '').slice(0, MAX_BODY);
  const data = {};
  if (body && body.data && typeof body.data === 'object') {
    Object.keys(body.data).slice(0, MAX_DATA_KEYS).forEach(k => {
      const v = body.data[k];
      if (v === undefined || v === null) return;
      if (!/^[A-Za-z0-9_]+$/.test(k)) return;
      data[k] = String(v).slice(0, MAX_DATA_LEN);
    });
  }

  let app;
  try { app = adminApp(sa); }
  catch (e) {
    return res.status(503).json({ error: 'admin_init_failed', detail: String((e && e.code) || '') + ':' + String((e && e.message) || e).slice(0, 160) });
  }

  let tokens;
  try { tokens = await readTokens(app, toUid); }
  catch (e) {
    return res.status(503).json({
      error: 'db_unavailable',
      detail: String((e && e.code) || '') + ':' + String((e && e.message) || e).slice(0, 200),
      saProject: String(sa.project_id || ''),
      saDomain: String(sa.client_email || '').split('@')[1] || '',
      db: dbBase().replace('https://', ''),
    });
  }

  if (!tokens.length) return res.status(200).json({ ok: true, sent: 0, failed: 0, removed: 0, reason: 'no_tokens' });

  let sent = 0, failed = 0, removed = 0;
  const errors = [];
  try {
    const out = await app.messaging().sendEachForMulticast({
      tokens,
      notification: { title, body: text },
      data,
      android: { priority: 'high', notification: { channel_id: 'ash3ari_messages', sound: 'default' } },
    });
    const responses = (out && out.responses) || [];
    for (let i = 0; i < responses.length; i++) {
      const r = responses[i] || {};
      if (r.success) { sent++; continue; }
      failed++;
      const code = (r.error && r.error.code) || 'send_failed';
      if (errors.length < 3) errors.push(code);
      if (DEAD_CODES.indexOf(code) !== -1) { if (await dropToken(app, toUid, tokens[i])) removed++; }
    }
  } catch (e) {
    return res.status(503).json({ error: 'send_failed', detail: String((e && e.code) || '') + ':' + String((e && e.message) || e).slice(0, 160) });
  }

  return res.status(200).json({ ok: sent > 0, sent, failed, removed, errors: errors.length ? errors : undefined });
};
