// Cloud relay: sign in, upload every change, merge changes from other devices.
(() => {
    const SDK = 'https://www.gstatic.com/firebasejs/13.5.1/';
    const CONFIG = {
        apiKey: 'AIzaSyDqp3cTtlaktTI1mA3Y80RToOlkNbcd1OM',
        authDomain: 'luluah-lp.firebaseapp.com',
        projectId: 'luluah-lp',
        storageBucket: 'luluah-lp.firebasestorage.app',
        messagingSenderId: '970750688892',
        appId: '1:970750688892:web:cc2abc1d717324eaf613f9'
    };
    const load = (k, d) => { try { return JSON.parse(localStorage.getItem('luluah-lp-' + k)) ?? d; } catch { return d; } };
    const store = (k, v) => localStorage.setItem('luluah-lp-' + k, JSON.stringify(v));
    const device = load('device', null) || crypto.randomUUID();
    store('device', device);
    const pending = new Set(load('pending', [])), sent = load('sent', {});
    const savePending = () => store('pending', [...pending]);
    let fs, auth, database, user = null, stop = null, timer = null, chain = Promise.resolve(), button;

    // Short fingerprint of an order, ignoring the save time.
    function fingerprint(text) {
        let h = 0;
        for (const c of text.replace(/"updatedAt":\d+,?/g, '')) h = (h * 31 + c.codePointAt(0)) | 0;
        return h + ':' + text.length;
    }
    // Pictures travel as messages of their own, each once; a record carries only "img:<hash>" in their place.
    // Both sides keep them in the settings store under that key. The records on the phone are unchanged.
    const imageRow = key => new Promise(ok => {
        const r = db.transaction('settings').objectStore('settings').get(key);
        r.onsuccess = () => ok(r.result?.data); r.onerror = () => ok();
    });
    async function refOf(data) {
        const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
        return 'img:' + Array.from(new Uint8Array(hash).slice(0, 16), b => b.toString(16).padStart(2, '0')).join('');
    }
    async function pack(packet) {
        const images = new Map();
        const walk = async v => {
            if (Array.isArray(v)) return Promise.all(v.map(walk));
            if (v && typeof v === 'object') return Object.fromEntries(await Promise.all(Object.entries(v).map(async ([k, x]) => [k, await walk(x)])));
            if (typeof v !== 'string' || !v.startsWith('data:image/')) return v;
            const ref = await refOf(v);
            images.set(ref, v);
            return ref;
        };
        return { data: JSON.stringify(await walk(packet)), images };
    }
    // Puts the pictures back. A missing one is left out, so the picture already here is not touched.
    async function unpack(v) {
        if (Array.isArray(v)) return Promise.all(v.map(unpack));
        if (v && typeof v === 'object') {
            const entries = await Promise.all(Object.entries(v).map(async ([k, x]) => [k, await unpack(x)]));
            return Object.fromEntries(entries.filter(([, x]) => x !== undefined));
        }
        return typeof v === 'string' && /^img:[0-9a-f]{32}$/.test(v) ? imageRow(v) : v;
    }
    // A queued key is an order id, or "customers|id", "catalog|id", "del|id".
    async function packetOf(key) {
        const [kind, id] = key.includes('|') ? key.split('|') : ['orders', key];
        if (kind === 'company') return companyShared.updatedAt ? pack({ _type: 'company', rec: companyShared }) : null;
        if (kind === 'del') return pack({ _type: 'del', id });
        if (kind === 'orders') {
            const order = (await txAll('orders')).find(o => sameId(o, id));
            return order ? pack(await orderPacket(order, true)) : null;
        }
        const found = (await txAll(kind)).find(r => r.id === id);
        if (!found) return null;
        const { image, ...rest } = found;
        const rec = image !== undefined && image.length <= 60000 ? found : rest;
        return pack({ _type: 'record', store: kind, rec });
    }
    const keyOf = (id, kind) => !kind || kind === 'orders' ? id : `${kind}|${id}`;
    function status(text) { if (button) button.textContent = text; }

    const send = data => fs.addDoc(fs.collection(database, 'messages'), { data, device, by: user.email, at: fs.serverTimestamp() });
    async function flushOnce() {
        if (!user) return;
        for (const id of [...pending]) {
            const packed = await packetOf(id);
            const mark = packed && fingerprint(packed.data);
            if (!packed || sent[id] === mark) { pending.delete(id); savePending(); continue; }
            const { data, images } = packed;
            if (data.length > 300000) { showToast('السجل أكبر من أن يُرسل.'); pending.delete(id); savePending(); continue; }
            // Pictures first, so the other phone has them when the record arrives.
            const writes = [], added = [];
            for (const [ref, image] of images) {
                if (sent[ref]) continue;
                const message = JSON.stringify({ _type: 'image', id: ref, data: image });
                if (message.length > 300000) continue;
                await txPut('settings', { key: ref, data: image });
                sent[ref] = 1; added.push(ref); writes.push(send(message));
            }
            sent[id] = mark; store('sent', sent);
            writes.push(send(data));
            // Not awaited: offline, Firestore keeps the messages and sends them later.
            Promise.all(writes)
                .then(() => { pending.delete(id); savePending(); })
                .catch(e => { for (const key of [id, ...added]) delete sent[key]; store('sent', sent); showToast('تعذر الإرسال: ' + e.code); });
        }
    }
    let flushing = Promise.resolve();
    const flush = () => flushing = flushing.then(flushOnce, flushOnce);
    window.cloudReady = () => !!user;
    window.cloudQueue = (id, kind) => {
        if (!id) return;
        pending.add(keyOf(id, kind)); savePending();
        clearTimeout(timer); timer = setTimeout(flush, 3000);
    };

    async function settle(key) {
        if (pending.has(key)) return;
        const packed = await packetOf(key);
        if (packed) { sent[key] = fingerprint(packed.data); store('sent', sent); }
    }
    function redraw() { renderFilterChips(); renderOrdersList(); renderCustomersTab(); renderCatalogTab(); }
    // Once per phone: offer everything already stored, so nothing entered earlier is left behind.
    async function backfill() {
        if (load('backfill', false)) return;
        for (const kind of ['customers', 'catalog', 'orders']) for (const r of await txAll(kind)) pending.add(keyOf(r.id, kind));
        for (const x of await txAll('settings')) if (x.key.startsWith('del:')) pending.add(keyOf(x.key.slice(4), 'del'));
        pending.add(keyOf('company', 'company'));
        savePending(); store('backfill', true);

    }

    // The id of the oldest message names the shared database. If it is gone, the database was
    // emptied, so this phone offers everything it holds once more (pictures included).
    async function checkStore() {
        const q = fs.query(fs.collection(database, 'messages'), fs.orderBy('at'), fs.limit(1));
        const first = (await fs.getDocsFromServer(q)).docs[0]?.id || '';
        const known = load('store', '');
        if (known && first !== known) {
            for (const key of Object.keys(sent)) delete sent[key];
            store('sent', sent); store('backfill', false);
        }
        store('store', first);
    }

    async function apply(message) {
        if (message._type === 'image') {
            if (!/^img:[0-9a-f]{32}$/.test(message.id) || !String(message.data).startsWith('data:image/')) return;
            await txPut('settings', { key: message.id, data: message.data });
            sent[message.id] = 1; return store('sent', sent);
        }
        const packet = await unpack(message);
        if (packet._type === 'company') {
            await receiveCompany(packet.rec);
            return settle(keyOf('company', 'company'));
        }
        if (packet._type === 'record') {
            if (!['customers', 'catalog'].includes(packet.store) || !packet.rec) return;
            await receive(packet.store, packet.rec);
            await Promise.all([fetchCustomers(), fetchCatalog()]);
            await settle(keyOf(packet.rec.id, packet.store));
            return redraw();
        }
        if (packet._type === 'del') {
            if (badIds(packet)) return;
            await txPut('settings', { key: 'del:' + packet.id }); await txDel('orders', packet.id);
            if (currentOrder?.id === packet.id) { clearTimeout(autoSaveTimer); currentOrder = null; switchMainTab('orders'); }
            await fetchAllOrders();
            return redraw();
        }
        // Save what is on screen first, so typing is not lost or overwritten.
        const open = currentOrder && sameId(currentOrder, packet.id);
        if (open) {
            clearTimeout(autoSaveTimer); await saveCurrentOrder(false);
            // Saving an unchanged order must not send it back.
            const packed = await packetOf(currentOrder.id);
            if (packed && sent[currentOrder.id] === fingerprint(packed.data)) { pending.delete(currentOrder.id); savePending(); }
        }
        await receivePacket(packet);
        await fetchAllOrders();
        const order = ordersCache.find(o => sameId(o, packet.id));
        if (order && open) { loadOrder(order); renderOrderEditor(); }
        if (order) await settle(order.id);
        redraw();
    }

    // An update that cannot be merged is set aside and tried again at the next start,
    // so one bad message does not hold back everything after it.
    async function retrySetAside() {
        for (const row of (await txAll('settings')).filter(x => String(x.key).startsWith('bad:'))) {
            try { await apply(JSON.parse(row.data)); await txDel('settings', row.key); } catch (e) { console.error(e); }
        }
    }
    function listen() {
        const since = fs.Timestamp.fromMillis(load('cursor', 0));
        const q = fs.query(fs.collection(database, 'messages'), fs.where('at', '>', since), fs.orderBy('at'));
        let failed = false;
        stop = fs.onSnapshot(q, snapshot => {
            for (const change of snapshot.docChanges()) {
                const m = change.doc.data();
                if (change.type === 'removed' || m.device === device || !m.at) continue;
                chain = chain.then(async () => {
                    if (failed) return;
                    try { await apply(JSON.parse(m.data)); }
                    catch (e) {
                        console.error(e);
                        // If it cannot even be kept (storage full), this throws and the cursor stays.
                        await txPut('settings', { key: `bad:${m.at.toMillis()}-${m.device}`, data: m.data });
                        showToast('تعذر دمج تحديث وارد، وسيعاد لاحقاً.');
                    }
                    store('cursor', m.at.toMillis());
                }).catch(e => { failed = true; console.error(e); showToast('تعذر دمج تحديث وارد.'); });
            }
        }, e => status(e.code === 'permission-denied' ? 'هذا الحساب غير مصرح له' : 'خطأ في المزامنة: ' + e.code));
    }

    // Customers' answers. Recording one twice changes nothing, so the latest are simply read again.
    let stopReplies = null, stopOpens = null;
    function listenReplies() {
        const q = fs.query(fs.collection(database, 'replies'), fs.orderBy('at', 'desc'), fs.limit(100));
        stopReplies = fs.onSnapshot(q, snapshot => {
            for (const change of snapshot.docChanges()) {
                if (change.type === 'removed') continue;
                const reply = change.doc.data();
                // After the updates already queued, so the order it answers is here.
                chain = chain.then(() => applyReply(reply)).catch(e => console.error(e));
            }
        // Refused until the rules for replies are published; the message link still works.
        }, e => console.warn('replies', e.code));
    }

    // What a reply link needs, stored under the link's key; and the one answer to it.
    function listenOpens() {
        const q = fs.query(fs.collection(database, 'opens'), fs.orderBy('at', 'desc'), fs.limit(100));
        stopOpens = fs.onSnapshot(q, snapshot => {
            for (const change of snapshot.docChanges()) {
                if (change.type === 'removed') continue;
                const opened = change.doc.data();
                chain = chain.then(() => applyOpen(opened)).catch(e => console.error(e));
            }
        }, e => console.warn('opens', e.code));
    }

    window.cloudLink = async (key, data) => user ? fs.setDoc(fs.doc(database, 'links', key), { data: JSON.stringify(data), at: fs.serverTimestamp() }) : Promise.reject(new Error('signed out'));
    window.cloudReply = async key => {
        for (let i = 0; !user && i < 40; i++) await new Promise(r => setTimeout(r, 250));
        return user ? (await fs.getDoc(fs.doc(database, 'replies', key))).data() : null;
    };

    async function start() {
        const host = document.getElementById('orders-stats-strip');
        button = Object.assign(document.createElement('button'), { type: 'button', textContent: 'المزامنة السحابية: جارٍ التحميل…',
            className: 'w-full bg-white border border-slate-300 text-xs font-extrabold px-4 py-2.5 rounded-xl mb-2' });
        host.before(button);
        try {
            const [app, au, store_] = await Promise.all(['app', 'auth', 'firestore'].map(n => import(`${SDK}firebase-${n}.js`)));
            fs = store_;
            const instance = app.initializeApp(CONFIG);
            auth = au.getAuth(instance);
            database = fs.initializeFirestore(instance, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) });
            au.onAuthStateChanged(auth, u => {
                user = u; stop?.(); stop = null; stopReplies?.(); stopReplies = null; stopOpens?.(); stopOpens = null;
                status(u ? `متصل: ${u.email} (اضغط للخروج)` : 'تسجيل الدخول للمزامنة');
                if (u) { chain = chain.then(retrySetAside).catch(e => console.error(e)); listen(); setTimeout(() => { if (user) { stopReplies?.(); listenReplies(); stopOpens?.(); listenOpens(); } }, 4000); checkStore().catch(e => console.error(e)).then(backfill).then(flush); }
            });
            button.onclick = async () => {
                try {
                    if (user) { if (confirm('تسجيل الخروج من المزامنة؟')) await au.signOut(auth); }
                    else await au.signInWithPopup(auth, new au.GoogleAuthProvider());
                } catch (e) { showToast('تعذر تسجيل الدخول: ' + e.code); }
            };
            window.addEventListener('online', flush);
        } catch (e) {
            console.error(e);
            status('المزامنة غير متاحة الآن (اضغط لإعادة المحاولة)');
            button.onclick = () => location.reload();
        }
    }
    window.addEventListener('load', start);
})();
