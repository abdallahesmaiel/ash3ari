// api/push-fcm.js — sends one notification to the app devices of one user through FCM.
//
// The caller is a signed-in user of the app (same Firebase token check as sign-upload).
// The recipient's device tokens live in users/{uid}/fcmTokens/{token} = {at, platform};
// this function reads them with the service account, so it needs no rule to be open.
// Any token FCM says is unregistered is deleted from the database straight away.
//
// No SDK is added on purpose: the service account signs a JWT itself and talks to the
// same FCM v1 endpoint the Admin SDK uses, which keeps the function dependency-free.
//
// Environment:
//   FIREBASE_SERVICE_ACCOUNT   the service account JSON (raw, or base64 of it). Never logged.
//   FIREBASE_WEB_API_KEY       the public web key already used by the site.
//   FIREBASE_DB_URL            optional; defaults to this project's database.

const crypto = require('crypto');

const ALLOWED_ORIGINS = [
  'https://ash3ari.vercel.app',
  'https://abdallahesmaiel.github.io',
];
const DEFAULT_DB = 'https://pump-station-system-default-rtdb.asia-southeast1.firebasedatabase.app';

const RATE_MAX = 60;                    // إشعار لكل مستخدم في الساعة
const RATE_WINDOW_MS = 60 * 60 * 1000;
const INSTANCE_MAX = 600;
const MAX_TOKENS = 40;                  // أجهزة المستخدم الواحد
const MAX_TITLE = 120, MAX_BODY = 400, MAX_DATA_KEYS = 8, MAX_DATA_LEN = 500;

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

// توكن وصول لحساب الخدمة، بيتحفظ في ذاكرة النسخة لحد ما يقرب ينتهي
let cachedToken = null;
async function accessToken(sa) {
  if (cachedToken && cachedToken.exp > Date.now() + 60000) return cachedToken.value;
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/firebase.database',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  });
  const signature = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + signature }),
  });
  if (!r.ok) throw new Error('oauth_' + r.status);
  const j = await r.json();
  if (!j || !j.access_token) throw new Error('oauth_empty');
  cachedToken = { value: j.access_token, exp: Date.now() + Math.max(60, Number(j.expires_in || 3600) - 60) * 1000 };
  return cachedToken.value;
}

function dbBase() { return String(process.env.FIREBASE_DB_URL || DEFAULT_DB).replace(/\/+$/, ''); }

async function readTokens(uid, token) {
  const url = dbBase() + '/users/' + encodeURIComponent(uid) + '/fcmTokens.json?access_token=' + encodeURIComponent(token);
  const r = await fetch(url);
  if (!r.ok) throw new Error('db_' + r.status);
  const j = await r.json();
  if (!j || typeof j !== 'object') return [];
  return Object.keys(j).filter(Boolean).slice(0, MAX_TOKENS);
}

async function dropToken(uid, token, access) {
  try {
    await fetch(dbBase() + '/users/' + encodeURIComponent(uid) + '/fcmTokens/' + encodeURIComponent(token) + '.json?access_token=' + encodeURIComponent(access), { method: 'DELETE' });
    return true;
  } catch (e) { return false; }
}

async function sendOne(sa, access, deviceToken, msg) {
  const r = await fetch('https://fcm.googleapis.com/v1/projects/' + encodeURIComponent(sa.project_id) + '/messages:send', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + access, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: Object.assign({ token: deviceToken }, msg) }),
  });
  let body = null;
  try { body = await r.json(); } catch (e) {}
  if (r.ok) return { ok: true };
  // التوكن الميت: FCM بيقول UNREGISTERED أو NOT_FOUND
  const err = (body && body.error) || {};
  const details = Array.isArray(err.details) ? err.details : [];
  const codes = details.map(d => d && (d.errorCode || d['@type'])).filter(Boolean).join(',');
  const dead = /UNREGISTERED|NOT_FOUND|INVALID_ARGUMENT/i.test(String(err.status || '') + ' ' + codes);
  return { ok: false, dead, status: r.status, error: err.status || ('http_' + r.status) };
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

  let access;
  try { access = await accessToken(sa); }
  catch (e) { return res.status(503).json({ error: 'service_account_failed', detail: String(e && e.message || e).slice(0, 60) }); }

  let tokens;
  try { tokens = await readTokens(toUid, access); }
  catch (e) { return res.status(503).json({ error: 'db_unavailable', detail: String(e && e.message || e).slice(0, 60) }); }

  if (!tokens.length) return res.status(200).json({ ok: true, sent: 0, failed: 0, removed: 0, reason: 'no_tokens' });

  const msg = {
    notification: { title, body: text },
    data,
    android: { priority: 'high', notification: { channel_id: 'ash3ari_messages', sound: 'default' } },
  };
  let sent = 0, failed = 0, removed = 0;
  const errors = [];
  for (const tk of tokens) {
    let out;
    try { out = await sendOne(sa, access, tk, msg); }
    catch (e) { out = { ok: false, error: String(e && e.message || e).slice(0, 60) }; }
    if (out.ok) { sent++; continue; }
    failed++;
    if (errors.length < 3) errors.push(out.error || 'send_failed');
    if (out.dead) { if (await dropToken(toUid, tk, access)) removed++; }
  }
  return res.status(200).json({ ok: sent > 0, sent, failed, removed, errors: errors.length ? errors : undefined });
};
