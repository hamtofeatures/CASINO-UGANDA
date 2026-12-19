/* GREENROOM service worker: app-shell caching so the casino opens instantly and works on flaky mobile data.
   The shell (HTML + JS) is NETWORK-FIRST — the cache is only the offline fallback, so a deployed
   index.html can never run against a stale cached app.js. Every wallet, game and league API call
   always goes to the network. Bump CACHE on every shell change to drop old caches on activate. */
const CACHE = 'greenroom-v23';
const SHELL = ['/', '/app.js', '/game-bindings.js', '/qr.js', '/act.js', '/theme.js',
  '/vendor/tailwind-3.4.16.js', '/vendor/three-r128.min.js', '/vendor/confetti-1.9.3.min.js',
  '/manifest.json', '/icon.svg', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.startsWith('/admin')) return;
  const isNav = req.mode === 'navigate' || url.pathname === '/';
  if (!isNav && !SHELL.includes(url.pathname)) return;
  e.respondWith(
    fetch(req).then(r => {
      if (r.ok) {
        const copy = r.clone();
        caches.open(CACHE).then(c => c.put(isNav ? '/' : req, copy));
      }
      return r;
    }).catch(() => caches.match(isNav ? '/' : req))
  );
});
