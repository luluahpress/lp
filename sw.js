const CACHE_NAME = 'luluah-lp-v64';

// الملفات الأساسية التي تُحفظ محلياً على الجوال عند أول زيارة
const CORE_ASSETS = [
    './',
    './index.html',
    './preview.png',
    './manifest.json',
    './icon-192.png',
    './icon-512.png',
    './cloud.js',
    './reply.html'
];

// عند التثبيت: حفظ الملفات الأساسية فوراً
self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE_NAME).then(async cache => {
            await cache.addAll(CORE_ASSETS);
            // Libraries from other sites, so the app keeps its design and PDF offline.
            const page = await (await fetch('./index.html')).text();
            const libs = [...page.matchAll(/<script src="(https:[^"]+)"/g)].map(m => m[1]);
            await Promise.all(libs.map(u => fetch(u, { mode: 'no-cors' }).then(r => cache.put(u, r)).catch(() => {})));
            const sdk = ['app', 'auth', 'firestore'].map(n => `https://www.gstatic.com/firebasejs/13.5.1/firebase-${n}.js`);
            await Promise.all(sdk.map(u => cache.add(u).catch(() => {})));
        })
    );
    self.skipWaiting();
});

// عند التفعيل: حذف أي نسخ كاش قديمة
self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(keys =>
            Promise.all(keys.filter(k => k.startsWith('luluah-lp-') && k !== CACHE_NAME && k !== 'luluah-lp-inbox').map(k => caches.delete(k)))
        )
    );
    self.clients.claim();
});

// عند أي طلب: جرّب الشبكة أولاً (لأخذ آخر تحديث إن وُجد)، وإن لم يوجد إنترنت افتح النسخة المحفوظة
self.addEventListener('fetch', event => {
    if (event.request.method === 'POST' && new URL(event.request.url).pathname.endsWith('/receive')) {
        event.respondWith((async () => {
            const file = (await event.request.formData()).get('file');
            if (file) await (await caches.open('luluah-lp-inbox')).put('file', new Response(await file.text()));
            return Response.redirect('./', 303);
        })());
        return;
    }
    if (event.request.method !== 'GET') return;
    // Firebase traffic is live data; it is never cached here.
    if (new URL(event.request.url).hostname.endsWith('googleapis.com')) return;

    event.respondWith(
        fetch(event.request)
            .then(response => {
                // حفظ نسخة محدثة من الملف في ذاكرة الجوال
                if (response && (response.status === 200 || response.type === 'opaque')) {
                    const copy = response.clone();
                    caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
                }
                return response;
            })
            .catch(() => caches.match(event.request).then(res => res || (event.request.mode === 'navigate' ? caches.match('./index.html') : Response.error())))
    );
});