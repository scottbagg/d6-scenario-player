const SHELL = 'd6-shell-20261208033020';
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'monitor.js', 'config.js', 'manifest.webmanifest', 'icon-512.png', 'manifest.json', 'data.enc'];
self.addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('d6-shell-') && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (u.pathname.includes('/m/')) { e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(res => { const cp = res.clone(); caches.open('d6-media').then(c => c.put(e.request, cp)); return res; }))); return; }
  // shell + data: network first, cache fallback (so updates arrive, and a Wi-Fi drop changes nothing)
  e.respondWith(fetch(e.request).then(res => { const cp = res.clone(); caches.open(SHELL).then(c => c.put(e.request, cp)); return res; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
