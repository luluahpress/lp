const CACHE = 'luluah2-v2';
const FILES = ['./','index.html','core.js','workflow.js','exchange.js','app.js','admin.js','manifest.json','icon-192.png','icon-512.png'];
// Cache names are prefixed: the old app shares this origin, so other caches are left alone.
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (e.request.method === 'POST' && url.pathname.endsWith('/receive')) {
    return e.respondWith((async () => {
      const file = (await e.request.formData()).get('file');
      if (file) await (await caches.open('luluah2-inbox')).put('file', new Response(await file.text()));
      return Response.redirect('./',303);
    })());
  }
  if (e.request.method !== 'GET') return;
  // Network first, so updates appear; cache when offline.
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request, {ignoreSearch:true})));
});
