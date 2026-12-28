const CACHE_NAME = 'luluah-lp-v3';

// الملفات الأساسية التي تُحفظ محلياً على الجوال عند أول زيارة
const CORE_ASSETS = [
    './',
    './index.html',
    './preview.png'
];

// عند التثبيت: حفظ الملفات الأساسية فوراً
self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE_NAME).then(cache => cache.addAll(CORE_ASSETS))
    );
    self.skipWaiting();
});

// عند التفعيل: حذف أي نسخ كاش قديمة
self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(keys =>
            Promise.all(keys.filter(k => k.startsWith('luluah-lp-') && k !== CACHE_NAME).map(k => caches.delete(k)))
        )
    );
    self.clients.claim();
});

// عند أي طلب: جرّب الشبكة أولاً (لأخذ آخر تحديث إن وُجد)، وإن لم يوجد إنترنت افتح النسخة المحفوظة
self.addEventListener('fetch', event => {
    if (event.request.method !== 'GET') return;

    event.respondWith(
        fetch(event.request)
            .then(response => {
                // حفظ نسخة محدثة من الملف في ذاكرة الجوال
                if (response && response.status === 200) {
                    const copy = response.clone();
                    caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
                }
                return response;
            })
            .catch(() => caches.match(event.request).then(res => res || caches.match('./index.html')))
    );
});