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
    // A queued key is an order id, or "customers|id", "catalog|id", "del|id".
    async function packetOf(key) {
        const [kind, id] = key.includes('|') ? key.split('|') : ['orders', key];
        if (kind === 'company') return companyShared.updatedAt ? JSON.stringify({ _type: 'company', rec: companyShared }) : null;
        if (kind === 'del') return JSON.stringify({ _type: 'del', id });
        if (kind === 'orders') {
            const order = (await txAll('orders')).find(o => sameId(o, id));
            return order ? JSON.stringify(await orderPacket(order, true)) : null;
        }
        const found = (await txAll(kind)).find(r => r.id === id);
        if (!found) return null;
        const { image, ...rest } = found;
        const rec = image !== undefined && image.length <= 60000 ? found : rest;
        return JSON.stringify({ _type: 'record', store: kind, rec });
    }
    const keyOf = (id, kind) => !kind || kind === 'orders' ? id : `${kind}|${id}`;
    function status(text) { if (button) button.textContent = text; }

    async function flush() {
        if (!user) return;
        for (const id of [...pending]) {
            const data = await packetOf(id);
            const mark = data && fingerprint(data);
            if (!data || sent[id] === mark) { pending.delete(id); savePending(); continue; }
            if (data.length > 300000) { showToast('السجل أكبر من أن يُرسل.'); pending.delete(id); savePending(); continue; }
            sent[id] = mark; store('sent', sent);
            // Not awaited: offline, Firestore keeps the message and sends it later.
            fs.addDoc(fs.collection(database, 'messages'), { data, device, by: user.email, at: fs.serverTimestamp() })
                .then(() => { pending.delete(id); savePending(); })
                .catch(e => { delete sent[id]; store('sent', sent); showToast('تعذر الإرسال: ' + e.code); });
        }
    }
    window.cloudReady = () => !!user;
    window.cloudQueue = (id, kind) => {
        if (!id) return;
        pending.add(keyOf(id, kind)); savePending();
        clearTimeout(timer); timer = setTimeout(flush, 3000);
    };

    async function settle(key) {
        if (pending.has(key)) return;
        const data = await packetOf(key);
        if (data) { sent[key] = fingerprint(data); store('sent', sent); }
    }
    function redraw() { renderFilterChips(); renderOrdersList(); renderCustomersTab(); renderCatalogTab(); }
    // Once per phone: offer everything already stored, so nothing entered earlier is left behind.
    async function backfill() {
        if (load('backfill', false)) return;
        for (const kind of ['customers', 'catalog', 'orders']) for (const r of await txAll(kind)) pending.add(keyOf(r.id, kind));
        for (const x of await txAll('settings')) if (x.key.startsWith('del:')) pending.add(keyOf(x.key.slice(4), 'del'));
        savePending(); store('backfill', true);

    }

    async function apply(packet) {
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
            const data = await packetOf(currentOrder.id);
            if (data && sent[currentOrder.id] === fingerprint(data)) { pending.delete(currentOrder.id); savePending(); }
        }
        await receivePacket(packet);
        await fetchAllOrders();
        const order = ordersCache.find(o => sameId(o, packet.id));
        if (order && open) { currentOrder = order; renderOrderEditor(); }
        if (order) await settle(order.id);
        redraw();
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
                    await apply(JSON.parse(m.data));
                    store('cursor', m.at.toMillis());
                }).catch(e => { failed = true; console.error(e); showToast('تعذر دمج تحديث وارد.'); });
            }
        }, e => status(e.code === 'permission-denied' ? 'هذا الحساب غير مصرح له' : 'خطأ في المزامنة: ' + e.code));
    }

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
                user = u; stop?.(); stop = null;
                status(u ? `متصل: ${u.email} (اضغط للخروج)` : 'تسجيل الدخول للمزامنة');
                if (u) { listen(); backfill().then(flush); }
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
