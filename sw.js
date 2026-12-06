const CACHE = 'alpha-gym-v42';
const FILES = ['./', 'index.html', 'app.html', 'portal.html', 'reset-password.html', 'style.css', 'store.js', 'app.js', 'icon.svg', 'logo.svg', 'manifest.json', 'legal.css', 'terms.html', 'privacy.html', 'gym-rules.html', 'health-safety.html'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())); });
// network-first so updates show immediately; falls back to cache when offline
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
