/* AI SUPER CRM service worker: lets the installed app open with no internet.
   Only the app's own files are cached. API calls (/api) are never cached or intercepted. */
const VERSION = 'v1';
const SHELL = `asc-shell-${VERSION}`;
const ASSETS = `asc-assets-${VERSION}`;

self.addEventListener('install', (e) => { e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/', '/manifest.webmanifest', '/favicon.svg', '/pwa-192.png'])).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => ![SHELL, ASSETS].includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url); if (u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  if (r.mode === 'navigate') {
    // Network first so updates arrive; fall back to the cached shell when offline.
    e.respondWith(fetch(r).then((res) => { const copy = res.clone(); caches.open(SHELL).then((c) => c.put('/', copy)); return res; }).catch(() => caches.match('/').then((m) => m || Response.error())));
    return;
  }
  if (u.pathname.startsWith('/assets/')) {
    // Hashed build files never change, so cache-first is safe.
    e.respondWith(caches.match(r).then((m) => m || fetch(r).then((res) => { const copy = res.clone(); caches.open(ASSETS).then((c) => c.put(r, copy)); return res; })));
    return;
  }
  e.respondWith(fetch(r).catch(() => caches.match(r)));
});
