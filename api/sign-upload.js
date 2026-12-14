// api/sign-upload.js — Vercel serverless function (Node 24 runtime, no dependencies).
// Hands the browser a short-lived Cloudinary upload signature, but only to a
// signed-in user of the ash3ari app. The API secret never leaves the server.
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

module.exports = async (req, res) => {
  const origin = req.headers.origin || '';
  if (ALLOWED_ORIGINS.includes(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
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
  });
};
