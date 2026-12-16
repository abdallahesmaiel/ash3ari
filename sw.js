/* Minimal service worker for أشعاري.
   It caches nothing on purpose, so a deploy never leaves a stale app behind.
   It also carries the notification artwork: Android draws `badge` as a flat
   silhouette, so that one is the white mark, never the coloured logo. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => { /* network passthrough */ });

// الجهاز ممكن يكون عليه أكتر من حساب بمرور الوقت: الإشعار بيتعرض بس لو الحساب اللي
// الإشعار ليه هو نفسه الحساب اللي داخل على الجهاز دلوقتي
async function signedInUid() {
  try {
    const c = await caches.open('ash3ari-state');
    const r = await c.match('/uid');
    if (!r) return null;            // مفيش سجل خالص: جهاز جديد، منمنعش حاجة
    return (await r.text()).trim(); // فاضي = مفيش حساب داخل على الجهاز
  } catch (e) { return null; }
}
self.addEventListener('push', (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch (e) { payload = { body: event.data ? event.data.text() : '' }; }
  const run = async () => {
    const current = await signedInUid();
    // الإشعار بيتعرض بس لو الحساب اللي الإشعار ليه هو اللي داخل على الجهاز دلوقتي.
    // ومفيش حساب داخل = مفيش إشعارات.
    if (payload.uid && current !== null && payload.uid !== current) return;
    await self.registration.showNotification(payload.title || 'أشعاري', {
      body: payload.body || '',
      icon: 'icon-192.png',
      badge: 'notification-badge-96.png',
      image: 'icon-512.png',
      dir: 'rtl',
      lang: 'ar',
      data: { url: payload.url || './index.html' }
    });
  };
  event.waitUntil(run());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || './index.html';
  event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const open = list.find((c) => c.url.indexOf(self.location.origin) === 0);
    if (open) {
      // التطبيق مفتوح: بنبعتله الرابط عشان يفتح المحادثة والرسالة، وبعدها نركّز عليه
      open.postMessage({ type: 'ash3ari-open', url: target });
      return open.focus();
    }
    return clients.openWindow(target);
  }));
});
