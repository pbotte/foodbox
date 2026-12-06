/* Service Worker: App-Hülle offline, Rezepte aus dem Cache, wenn das WLAN in der Küche hängt. */
const VERSION = 'foodbox-v23';
const SHELL = ['./', 'index.html', 'app.css', 'app.js', 'video.js', 'karte.html', 'karte.js', 'qr.js', 'karte.css', 'vendor/pdf/jspdf.umd.min.js', 'vendor/pdf/modern-screenshot.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'bilder/logo.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== 'foodbox-ffmpeg-core').map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.endsWith('install.php')) return;

  // API: erst Netz, bei Funkloch der letzte Stand (nur Lesezugriffe auf Rezepte)
  if (url.pathname.endsWith('api.php')) {
    const a = url.searchParams.get('action');
    if (!['recipes', 'recipe', 'products', 'me'].includes(a)) return;
    e.respondWith(fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION + '-api').then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.open(VERSION + '-api').then((c) => c.match(req)).then((hit) => hit || Response.json({ error: 'Offline' }, { status: 503 }))));
    return;
  }

  // Hochgeladene Fotos: Cache zuerst (Dateinamen ändern sich nie). Videos nicht cachen.
  if (url.pathname.includes('/uploads/')) {
    if (/\.(mp4|mov|webm|m4v|3gp)$/i.test(url.pathname)) return;
    e.respondWith(caches.open(VERSION + '-media').then((c) => c.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) c.put(req, res.clone());
      return res;
    }))));
    return;
  }

  // App-Hülle: sofort aus dem Cache, im Hintergrund aktualisieren
  e.respondWith(caches.open(VERSION).then((c) => c.match(req, { ignoreSearch: url.pathname.endsWith('karte.html') }).then((hit) => {
    const net = fetch(req).then((res) => { if (res.ok && res.type === 'basic') c.put(req, res.clone()); return res; }).catch(() => hit);
    return hit || net;
  })));
});
