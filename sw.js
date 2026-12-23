// Keeps the app itself on the phone so it opens without internet. Data calls are never cached.
const C = 'sortcart-6';
const FILES = ['/', '/style.css', '/towns.js', '/app.js', '/office.js', '/icon.svg', '/vendor/zxing.js'];
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(C).then((c) => c.addAll(FILES))); });
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x !== C).map((x) => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api')) return;
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const k = r.clone(); caches.open(C).then((c) => c.put(u.pathname, k)); } return r; })
    .catch(() => caches.match(u.pathname).then((m) => m || caches.match('/'))));
});
