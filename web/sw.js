// Shell and last API answers are kept for offline use. Replies served from cache are marked, never passed off as live.
const CACHE = 'hrw-12';
const SHELL = ['/', '/style.css', '/boot.js', '/app.js', '/clubs.js', '/core.js', '/charts.js', '/now.js', '/forecast.js', '/ribbon.js', '/look.js', '/ui.js', '/models.js', '/strategy.js', '/course.js', '/position.js', '/twotone.js', '/map.js', '/history.js', '/settings.js', '/manifest.webmanifest', '/icon.svg'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    try {
      const r = await fetch(e.request);
      if (r.ok) await c.put(e.request, r.clone());
      return r;
    } catch (err) {
      const hit = await c.match(e.request);
      if (!hit) throw err;
      const h = new Headers(hit.headers);
      h.set('X-From-Cache', '1');
      return new Response(hit.body, {status: hit.status, headers: h});
    }
  })());
});
