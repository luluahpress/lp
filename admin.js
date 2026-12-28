const company = k => val(state.company.main,k) ?? '';
const liveItems = id => active('orderItems').filter(i => val(i,'orderId') === id);
const net = id => liveItems(id).reduce((s,i) => s + val(i,'quantity') * val(i,'price'), 0);
const table = rows => h('table',{}, ...rows.map(r => h('tr',{}, ...r.map(c => h('td',{textContent:c ?? ''})))));
const button = (textContent, onclick) => h('button',{textContent, onclick});

// ---- Merging two records of the same kind (manager) ----
function mergeDialog(t, fromId, done) {
  const from = state[t][fromId], sel = h('select',{}, h('option',{value:'',textContent:'اختر السجل الذي سيبقى'}),
    ...active(t).filter(r => r.id !== fromId).map(r => h('option',{value:r.id, textContent:`${val(r,'name')} ${val(r,'phone') || ''}`})));
  const box = h('div'), picks = [];
  sel.onchange = () => {
    box.replaceChildren(); picks.length = 0;
    const to = state[t][sel.value]; if (!to) return;
    for (const [k,label] of FORMS[t].fields) {
      const a = val(to,k) || '', b = val(from,k) || '';
      if (a === b || !b) continue;
      const s = h('select',{}, ...[a,b].map(v => h('option',{value:v, textContent:v || '(فارغ)'})));
      s.value = a || b; picks.push([k,s]); box.append(h('label',{},label,s));
    }
  };
  const dlg = h('dialog',{}, h('h3',{textContent:'دمج ' + val(from,'name')}), sel, box,
    button('دمج', async () => {
      if (!sel.value || !confirm('تأكيد الدمج؟ صدّر نسخة احتياطية أولاً.')) return;
      set(state,t,sel.value,Object.fromEntries(picks.map(([k,s]) => [k,s.value])));
      mergeInto(state,t,fromId,sel.value); await persist(); dlg.remove(); done();
    }), button('إغلاق', () => dlg.remove()));
  document.body.append(dlg); dlg.showModal();
}

// ---- Permanent delete: refused while anything still points at the record ----
function isUsed(t,id) {
  if (val(state[t][id],'mergedInto')) return true;
  if (Object.values(state[t]).some(r => val(r,'mergedInto') === id)) return true;
  return Object.entries(REFS).some(([child,refs]) => Object.entries(refs).some(([f,target]) =>
    target === t && !(t === 'orders') && Object.values(state[child]).some(r => val(r,f) === id)));
}
function deleteForever(t,id) {
  if (isUsed(t,id)) { alert('لا يمكن الحذف: السجل مستخدم أو محال'); return false; }
  if (t === 'orders') for (const child of ['orderItems','orderFiles','orderEvents'])
    Object.values(state[child]).filter(r => val(r,'orderId') === id).forEach(r => purge(state,child,r.id));
  purge(state,t,id); return true;
}

// ---- Documents ----
const DOCS = {quote:'عرض سعر', invoice:'فاتورة ضريبية (مسودة)', job:'أمر تشغيل', delivery:'إذن تسليم', shipping:'بوليصة شحن', purchase:'أمر شراء'};
function showDocument(type, id) {
  const o = state.orders[id], c = state.customers[rid('customers',val(o,'customerId'))];
  const priced = ['quote','invoice','purchase'].includes(type);
  const party = type === 'purchase' ? ['المورد', prompt('اسم المورد') || ''] : ['العميل', nameOf('customers',val(o,'customerId'))];
  const info = [['رقم الطلب', val(o,'number')], ['التاريخ', new Date().toLocaleDateString('ar-SA-u-ca-gregory')], party];
  if (type === 'invoice') info.push(['الرقم الضريبي للعميل', val(c,'taxNo')]);
  if (val(o,'customerPO')) info.push(['طلب شراء العميل', val(o,'customerPO')]);
  if (type === 'job') info.push(['المسؤول', nameOf('staff',val(o,'assigneeId'))], ['تاريخ التسليم', val(o,'deadline')]);
  if (type === 'delivery' || type === 'shipping') info.push(['المستلم', val(o,'recipient')], ['المدينة', val(o,'city')], ['عدد الكراتين', val(o,'cartons')]);
  if (type === 'shipping') info.push(['شركة الشحن', nameOf('carriers',val(o,'carrierId'))], ['رقم البوليصة', val(o,'tracking')], ['دفع الشحن', val(o,'shippingPayer')]);
  const rows = [['البيان','الوحدة','الكمية', ...(priced ? ['السعر','المبلغ'] : [])],
    ...liveItems(id).map(i => [val(i,'description'), val(i,'unit'), val(i,'quantity'), ...(priced ? [val(i,'price'), (val(i,'quantity') * val(i,'price')).toFixed(2)] : [])])];
  const rate = +(company('vat') || 15), sum = net(id);
  const totals = priced && table([['قبل الضريبة', sum.toFixed(2)], [`الضريبة ${rate}%`, (sum * rate / 100).toFixed(2)], ['الإجمالي', (sum * (1 + rate / 100)).toFixed(2)]]);
  main.oninput = null;
  main.replaceChildren(
    h('div',{className:'noprint'}, button('طباعة أو حفظ PDF', () => print()), button('رجوع', () => editOrder(id))),
    h('h2',{textContent:company('name')}), h('p',{textContent:[company('address'), company('phone'), company('taxNo') && 'الرقم الضريبي: ' + company('taxNo')].filter(Boolean).join(' | ')}),
    h('h3',{textContent:DOCS[type]}), table(info), type === 'shipping' ? '' : table(rows), totals || '',
    h('p',{textContent:type === 'quote' ? company('terms') : ''}));
}
function orderTools(id) {
  const sel = h('select',{}, h('option',{value:'',textContent:'المستندات (من النسخة المحفوظة)'}), ...Object.entries(DOCS).map(([k,v]) => h('option',{value:k,textContent:v})));
  sel.onchange = () => sel.value && showDocument(sel.value,id);
  return h('p',{}, sel, button('إلغاء الطلب', async () => { if (!confirm('إلغاء الطلب؟')) return; cancel(state,'orders',id); await persist(); show('orders'); }));
}

// ---- Reports, company settings, backup, cancelled records ----
function showMore() {
  main.oninput = null;
  const orders = active('orders'), today = new Date().toLocaleDateString('en-CA');
  const byStage = STAGES.map(s => [s, orders.filter(o => val(o,'stage') === s).length]);
  const late = orders.filter(o => val(o,'deadline') && val(o,'deadline') < today && val(o,'stage') !== 'تسليم').map(o => [val(o,'number'), nameOf('customers',val(o,'customerId')), val(o,'deadline')]);
  const totals = {};
  orders.forEach(o => { const c = rid('customers',val(o,'customerId')); totals[c] = (totals[c] || 0) + net(o.id); });

  const inputs = [['name','اسم المطبعة'],['address','العنوان'],['phone','الهاتف'],['taxNo','الرقم الضريبي'],['vat','نسبة الضريبة'],['terms','شروط عرض السعر']]
    .map(([k,l]) => [k, field(l, company(k) || (k === 'vat' ? '15' : ''))]);
  const settings = h('fieldset',{}, h('legend',{textContent:'بيانات المطبعة'}), ...inputs.map(x => x[1].el),
    button('حفظ', async () => { set(state,'company','main',Object.fromEntries(inputs.map(([k,f]) => [k,f.input.value.trim()]))); await persist(); alert('تم الحفظ'); }));

  const cancelled = TABLES.filter(t => FORMS[t] || t === 'orders').flatMap(t => Object.values(state[t]).filter(r => !r.deletedAt && val(r,'canceled')).map(r => {
    const label = val(r,'name') || val(r,'number') || r.id;
    return h('p',{}, label + (val(r,'mergedInto') ? ` ← ${nameOf(t,r.id)} ` : ' '),
      button('استعادة', async () => { restore(state,t,r.id); await persist(); showMore(); }),
      isManager() ? button('حذف نهائي', async () => { if (confirm('حذف نهائي؟') && deleteForever(t,r.id)) { await persist(); showMore(); } }) : '');
  }));
  main.replaceChildren(h('h3',{textContent:'الطلبات حسب المرحلة'}), table(byStage),
    h('h3',{textContent:'المتأخرة'}), table(late), h('h3',{textContent:'مبالغ العملاء (قبل الضريبة)'}),
    table(Object.entries(totals).map(([c,v]) => [nameOf('customers',c) || '—', v.toFixed(2)])),
    settings, button('نسخة احتياطية', shareSync), h('h3',{textContent:'السجلات الملغاة'}), ...cancelled);
}
