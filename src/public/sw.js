// Keeps the app usable without internet. Pages are always fetched fresh when online,
// so a fix reaches everyone at the next visit.
const CACHE = 'falconsight';
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.add('./')).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put('./', copy))); }
    return r;
  }).catch(() => caches.match('./')));
});
