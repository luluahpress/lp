const everything = s => Object.fromEntries(TABLES.map(t => [t, Object.values(s[t])]));
const stamp = () => new Date().toISOString().slice(0,16).replace(/\D/g,'');
async function pipe(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }
async function encode(text) {
  const z = await pipe(new TextEncoder().encode(text), new CompressionStream('deflate-raw'));
  let s = ''; for (const b of z) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
async function decode(code) {
  const s = atob(code.replace(/-/g,'+').replace(/_/g,'/'));
  return new TextDecoder().decode(await pipe(Uint8Array.from(s, c => c.charCodeAt(0)), new DecompressionStream('deflate-raw')));
}

async function shareFile(name, content, type) {
  const file = new File([content], name, {type});
  if (navigator.canShare?.({files:[file]})) {
    try { await navigator.share({files:[file]}); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = h('a',{href:URL.createObjectURL(file), download:name}); a.click(); URL.revokeObjectURL(a.href);
}
// An HTML file that opens the app with the data after "#".
async function shareLink(name, type, data) {
  const url = location.href.split('#')[0] + '#f=' + await encode(makeFile(type, data, me()?.id || ''));
  await shareFile(name + '.html', `<!DOCTYPE html><meta charset="UTF-8"><meta name="viewport" content="width=device-width"><p dir="rtl"><a href="${url}">فتح في لؤلؤة</a></p><script>location.replace(${JSON.stringify(url)})<\/script>`, 'text/html');
}
const routeOrder = id => shareLink('order-' + String(val(state.orders[id],'number')).replace(/[^\w-]/g,''), 'order', bundle(state,[{table:'orders',id}]));
const shareSync = () => shareFile(`luluah-sync-${stamp()}.txt`, makeFile('sync', everything(state), me()?.id || ''), 'text/plain');
const requestMissing = () => shareLink('request-' + stamp(), 'request', missingRefs(state));

async function receive(text) {
  try {
    const file = readFile(text);
    const sender = nameOf('staff', file.sentBy) || 'غير معروف';
    if (file.type === 'request') {
      const wanted = file.data.filter(w => TABLES.includes(w.table));
      main.oninput = null;
      return main.replaceChildren(h('p',{textContent:`${sender} يطلب ${wanted.length} من السجلات`}),
        h('button',{className:'main', textContent:'إرسال السجلات', onclick:() => shareFile(`luluah-reply-${stamp()}.txt`, makeFile('reply', bundle(state,wanted), me()?.id || ''), 'text/plain')}));
    }
    const count = TABLES.reduce((n,t) => n + (file.data[t]?.length || 0), 0);
    if (!confirm(`استيراد ${count} سجلاً من ${sender}؟`)) return;
    merge(state, file.data); await persist();
    const order = file.type === 'order' && file.data.orders?.[0]?.id;
    order && !state.orders[order].deletedAt ? editOrder(order) : show('orders');
  } catch (e) { alert('تعذر قراءة الملف'); }
}

// Called on start: a link after "#", or a file delivered by Web Share Target.
async function checkIncoming() {
  if (location.hash.startsWith('#f=')) {
    const code = location.hash.slice(3);
    history.replaceState(null,'',location.pathname);
    try { await receive(await decode(code)); } catch (e) { alert('الرابط غير صالح'); }
  }
  if (!self.caches) return;
  const inbox = await caches.open('luluah2-inbox'), item = await inbox.match('file');
  if (item) { await inbox.delete('file'); await receive(await item.text()); }
}
function exchangeBar() {
  const pick = h('input',{type:'file', accept:'.txt,text/plain', hidden:true, onchange:async () => { if (pick.files[0]) await receive(await pick.files[0].text()); pick.value = ''; }});
  return h('p',{}, h('button',{textContent:'مزامنة', onclick:shareSync}), h('button',{textContent:'استيراد ملف', onclick:() => pick.click()}), pick);
}
