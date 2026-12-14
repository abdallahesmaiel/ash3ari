/* Minimal service worker: makes أشعاري installable and keeps it always fresh.
   It deliberately caches nothing, so a deploy never leaves a stale app behind. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => { /* network passthrough */ });
