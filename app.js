let db, state;
const main = document.getElementById('main');
const h = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(Boolean)); return e; };
const persist = async () => { merge(state, everything(await load(db))); await save(db, state); };
const rid = (t,id) => id ? resolveId(state,t,id) : '';
const active = t => Object.values(state[t]).filter(r => !r.deletedAt && !val(r,'canceled'));
const nameOf = (t,id) => val(state[t][rid(t,id)],'name') || (id ? 'سجل مفقود' : '');
const field = (label, value = '', type = 'text') => { const input = h('input',{type, value}); if (type === 'number') input.step = 'any'; return {input, el:h('label',{},label,input)}; };

const FORMS = {
  customers:{title:'عميل', fields:[['name','الاسم'],['phone','الهاتف','tel'],['taxNo','الرقم الضريبي']]},
  services:{title:'خدمة', fields:[['name','الاسم'],['unit','الوحدة']]},
  carriers:{title:'شركة شحن', fields:[['name','الاسم'],['phone','الهاتف','tel']]}
};

FORMS.staff = {title:'موظف', fields:[['name','الاسم'],['phone','الهاتف','tel'],['department','القسم'],['role','الصلاحية (مدير أو موظف)']]};

// One dialog for both quick-add and editing.
function editRecord(table, id, done) {
  const def = FORMS[table], rec = id && state[table][id];
  const inputs = def.fields.map(([k,l,type]) => [k, field(l, val(rec,k) || '', type)]);
  const warn = h('p',{className:'warn'});
  const dlg = h('dialog',{}, h('h3',{textContent:def.title}), ...inputs.map(x => x[1].el), warn);
  dlg.oninput = () => {
    const [name, phone] = ['name','phone'].map(k => inputs.find(x => x[0] === k)?.[1].input.value.trim());
    const same = active(table).filter(r => r.id !== id && ((name && (val(r,'name')||'').includes(name)) || (phone && val(r,'phone') === phone)));
    warn.textContent = same.length ? 'سجلات مشابهة: ' + same.slice(0,3).map(r => val(r,'name')).join('، ') : '';
  };
  // Price tiers: unit price from this quantity upward.
  const tiers = [];
  if (table === 'services' && id) {
    const box = h('fieldset',{}, h('legend',{textContent:'سعر الوحدة حسب الكمية'}));
    const addRow = (t) => {
      const q = field('من كمية', val(t,'quantity') ?? '', 'number'), p = field('السعر', val(t,'price') ?? '', 'number');
      tiers.push({id:t?.id, q, p}); box.insertBefore(h('div',{className:'row'},q.el,p.el), more);
    };
    const more = h('button',{type:'button', textContent:'+ شريحة', onclick:() => addRow()});
    box.append(more); active('priceTiers').filter(t => rid('services',val(t,'serviceId')) === id).forEach(addRow); dlg.append(box);
  }
  const ok = h('button',{className:'main', textContent:'حفظ', onclick: async () => {
    const data = Object.fromEntries(inputs.map(([k,f]) => [k, f.input.value.trim()]));
    if (!data.name) { warn.textContent = 'أدخل الاسم'; return; }
    const key = id || newId();
    set(state, table, key, data);
    for (const t of tiers) {
      if (t.q.input.value && t.p.input.value) {
        const old = t.id && state.priceTiers[t.id];
        set(state,'priceTiers', t.id || newId(), {serviceId: val(old,'serviceId') || key, quantity:+t.q.input.value, price:+t.p.input.value});
      } else if (t.id) cancel(state,'priceTiers',t.id);
    }
    await persist(); dlg.remove(); done(key);
  }});
  dlg.append(ok, h('button',{textContent:'إغلاق', onclick:() => dlg.remove()}));
  if (id) dlg.append(h('button',{textContent:'إلغاء السجل', onclick: async () => { if (!confirm('إلغاء السجل؟')) return; cancel(state,table,id); await persist(); dlg.remove(); done(''); }}));
  if (id && table !== 'staff' && isManager()) dlg.append(h('button',{textContent:'دمج في سجل آخر', onclick:() => { dlg.remove(); mergeDialog(table,id,() => done('')); }}));
  dlg.oncancel = () => dlg.remove();
  document.body.append(dlg); dlg.showModal();
}

// A select with "+ new" beside it.
function picker(label, table, current, onPick = () => {}) {
  const sel = h('select');
  const fill = chosen => {
    const list = active(table), cur = rid(table,chosen);
    if (cur && !list.some(r => r.id === cur)) list.push(state[table][cur] || {id:cur});
    sel.replaceChildren(h('option',{value:'',textContent:'—'}), ...list.map(r => h('option',{value:r.id, textContent:nameOf(table,r.id)})));
    sel.value = cur;
  };
  fill(current); sel.onchange = () => onPick(sel.value);
  const add = h('button',{type:'button', textContent:'+ جديد', onclick:() => editRecord(table, '', id => { fill(id); onPick(id); })});
  // Keep the stored ID if only its redirect target is shown, so a merge stays reversible.
  return {el:h('div',{className:'row'}, h('label',{},label,sel), add), value:() => current && sel.value === rid(table,current) ? current : sel.value};
}

function editOrder(id) {
  const order = id && state.orders[id];
  const number = field('رقم الطلب', val(order,'number') || new Date().toISOString().slice(2,10).replace(/-/g,'') + '-' + newId().slice(0,4).toUpperCase());
  const customer = picker('العميل','customers',val(order,'customerId'));
  const carrier = picker('شركة الشحن','carriers',val(order,'carrierId'));
  const deadline = field('تاريخ التسليم', val(order,'deadline') || '', 'date');
  const flow = workflowPart(order);
  const items = [], box = h('div'), total = h('strong');
  const sum = () => total.textContent = 'الإجمالي: ' + items.filter(i => !i.removed).reduce((s,i) => s + i.qty.input.value * i.price.input.value, 0).toFixed(2);
  function addItem(rec) {
    const item = {id:rec?.id, removed:false};
    const desc = field('الوصف', val(rec,'description') || ''), unit = field('الوحدة', val(rec,'unit') || ''),
      qty = field('الكمية', val(rec,'quantity') ?? 1, 'number'), price = field('سعر الوحدة', val(rec,'price') ?? 0, 'number');
    const applyTier = () => {
      const sid = service.value() && rid('services',service.value());
      const tier = active('priceTiers').filter(t => rid('services',val(t,'serviceId')) === sid && val(t,'quantity') <= +qty.input.value)
        .sort((a,b) => val(b,'quantity') - val(a,'quantity'))[0];
      if (tier) price.input.value = val(tier,'price');
    };
    const service = picker('الخدمة (اختياري)','services',val(rec,'serviceId'), sid => {
      if (sid) { desc.input.value = nameOf('services',sid); unit.input.value = val(state.services[sid],'unit') || ''; applyTier(); } sum();
    });
    qty.input.onchange = applyTier;
    const set_ = h('fieldset',{}, service.el, desc.el, h('div',{className:'row'},unit.el,qty.el,price.el),
      h('button',{textContent:'إزالة البند', onclick:() => { item.removed = true; set_.remove(); sum(); }}));
    items.push(Object.assign(item,{service,desc,unit,qty,price})); box.append(set_);
  }
  active('orderItems').filter(i => id && val(i,'orderId') === id).forEach(addItem);
  const saveOrder = async () => {
    if (!flow.allowed()) return;
    const key = id || newId();
    flow.commit(key);
    set(state,'orders',key,{number:number.input.value.trim(), customerId:customer.value(), carrierId:carrier.value(), deadline:deadline.input.value});
    for (const i of items) {
      if (i.removed) { if (i.id) cancel(state,'orderItems',i.id); continue; }
      i.id = i.id || newId();
      set(state,'orderItems',i.id,{orderId:key, serviceId:i.service.value(), description:i.desc.input.value.trim(), unit:i.unit.input.value.trim(), quantity:+i.qty.input.value, price:+i.price.input.value});
    }
    await persist(); show('orders');
  };
  main.oninput = sum;
  main.replaceChildren(number.el, customer.el, deadline.el, box,
    h('button',{textContent:'+ بند', onclick:() => { addItem(); sum(); }}), carrier.el, flow.el, h('p',{},total),
    h('button',{className:'main', textContent:'حفظ الطلب', onclick:saveOrder}));
  if (id) main.append(h('button',{textContent:'إرسال النسخة المحفوظة بالواتساب', onclick:() => routeOrder(id)}), orderTools(id));
  sum();
}

function show(view) {
  main.oninput = null;
  const isOrder = view === 'orders';
  const open = id => isOrder ? editOrder(id) : editRecord(view, id, () => show(view));
  const search = h('input',{placeholder:'بحث'}), list = h('div');
  const draw = () => list.replaceChildren(...active(view)
    .map(r => [r.id, isOrder ? `${val(r,'number')} — ${nameOf('customers',val(r,'customerId'))}` : val(r,'name')])
    .filter(([,text]) => text.includes(search.value.trim()))
    .map(([id,text]) => h('button',{className:'card', textContent:text, onclick:() => open(id)})));
  search.oninput = draw; draw();
  main.replaceChildren(h('p',{}, h('button',{className:'main', textContent:'+ جديد', onclick:() => open('')})), search, list);
  if (isOrder) {
    const n = missingRefs(state).length;
    main.prepend(exchangeBar(), n ? h('p',{className:'warn'}, `${n} من السجلات ناقصة `, h('button',{textContent:'طلبها', onclick:requestMissing})) : '');
  }
}

(async () => {
  db = await openDb(); state = await load(db);
  document.querySelector('nav').onclick = e => e.target.dataset.view && (e.target.dataset.view === 'more' ? showMore() : e.target.dataset.view === 'staff' ? showStaff() : show(e.target.dataset.view));
  show('orders');
  navigator.serviceWorker?.register('sw.js');
  await checkIncoming();
})();
