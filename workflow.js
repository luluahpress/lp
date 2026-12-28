const STAGES = ['جديد','تصميم','تعميد العميل','طباعة','تشطيب','تسليم'];
const me = () => state.staff[localStorage.getItem('luluah2-user')];
const isManager = () => val(me(),'role') === 'مدير';

function workflowPart(order) {
  const get = (k, d = '') => val(order,k) ?? d;
  const inputs = {}, box = h('div');
  const text = (k, label, type) => { const f = field(label, get(k), type); inputs[k] = () => f.input.value.trim(); box.append(f.el); };
  const choice = (k, label, options) => {
    const sel = h('select',{}, ...options.map(o => h('option',{value:o, textContent:o || '—'})));
    sel.value = get(k, options[0]); inputs[k] = () => sel.value; box.append(h('label',{},label,sel));
  };
  const check = (k, label) => { const c = h('input',{type:'checkbox', checked:!!get(k,false)}); inputs[k] = () => c.checked; box.append(h('label',{},c,' ' + label)); };

  choice('stage','المرحلة',STAGES);
  check('approved','تم التعميد'); check('paused','إيقاف مؤقت'); check('missingFile','ملف ناقص');
  text('customerPO','رقم طلب شراء العميل');
  const assignee = picker('المسؤول','staff',get('assigneeId'));
  box.append(assignee.el);
  text('department','القسم');
  choice('deliveryMethod','طريقة التسليم',['','استلام من المطبعة','مندوب','شركة شحن']);
  text('recipient','المستلم'); text('city','المدينة'); text('cartons','عدد الكراتين','number'); text('tracking','رقم البوليصة');
  choice('shippingPayer','دفع الشحن',['','العميل','المطبعة']);

  // Files are links only.
  const files = [], fileBox = h('fieldset',{}, h('legend',{textContent:'الملفات (روابط)'}));
  const addFile = rec => {
    const name = field('الاسم', val(rec,'name') || ''), link = field('الرابط', val(rec,'link') || '', 'url');
    const open = /^https?:\/\//.test(val(rec,'link')) && h('a',{href:val(rec,'link'), target:'_blank', rel:'noopener', textContent:'فتح'});
    files.push({id:rec?.id, name, link}); fileBox.insertBefore(h('div',{className:'row'},name.el,link.el,open), more);
  };
  const more = h('button',{textContent:'+ ملف', onclick:() => addFile()});
  fileBox.append(more); box.append(fileBox);

  // Events are only added, never edited.
  const note = field('ملاحظة جديدة'); box.append(note.el);
  let received = false;
  if (order) {
    active('orderFiles').filter(f => val(f,'orderId') === order.id).forEach(addFile);
    const btn = h('button',{textContent:'استلمت المهمة', onclick:() => { if (!me()) return alert('حدد المستخدم من صفحة الموظفين'); received = true; btn.textContent = 'سيُسجل الاستلام عند الحفظ'; }});
    box.append(btn, h('ul',{}, ...active('orderEvents').filter(e => val(e,'orderId') === order.id)
      .sort((a,b) => val(b,'at') - val(a,'at'))
      .map(e => h('li',{textContent:`${new Date(val(e,'at')).toLocaleString('ar')} — ${nameOf('staff',val(e,'staffId'))}: ${val(e,'note')}`}))));
  }

  let override = false;
  return {
    el:box,
    // Printing and later stages need customer approval; only the manager may override.
    allowed() {
      override = false;
      if (STAGES.indexOf(inputs.stage()) < STAGES.indexOf('طباعة') || inputs.approved()) return true;
      if (inputs.stage() === get('stage')) return true;
      if (!isManager()) { alert('لا يمكن الطباعة قبل تعميد العميل'); return false; }
      return override = confirm('لم يعمد العميل. تجاوز التعميد؟');
    },
    commit(key) {
      const data = Object.fromEntries(Object.entries(inputs).map(([k,f]) => [k,f()]));
      data.assigneeId = assignee.value();
      const log = text => set(state,'orderEvents',newId(),{orderId:key, staffId:me()?.id || '', note:text, at:Date.now()});
      if (data.stage !== get('stage')) log('المرحلة: ' + data.stage);
      if (data.approved !== !!get('approved',false)) log(data.approved ? 'تم التعميد' : 'أُلغي التعميد');
      if (override) log('تجاوز المدير التعميد');
      if (received) log('استلم المهمة');
      if (note.input.value.trim()) log(note.input.value.trim());
      set(state,'orders',key,data);
      for (const f of files) {
        const link = f.link.input.value.trim();
        if (link) { f.id = f.id || newId(); set(state,'orderFiles',f.id,{orderId:key, name:f.name.input.value.trim(), link}); }
        else if (f.id) cancel(state,'orderFiles',f.id);
      }
    }
  };
}

function showStaff() {
  show('staff');
  const sel = h('select',{}, h('option',{value:'',textContent:'—'}), ...active('staff').map(r => h('option',{value:r.id,textContent:val(r,'name')})));
  sel.value = me()?.id || ''; sel.onchange = () => localStorage.setItem('luluah2-user', sel.value);
  main.prepend(h('label',{},'مستخدم هذا الجهاز',sel));
}
