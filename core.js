// Data core. Record: {id, f:{field:[value,time]}} or {id, deletedAt}
const TABLES = ['customers','services','priceTiers','carriers','staff','orders','orderItems','orderFiles','orderEvents','company'];
const REFS = {
  priceTiers:{serviceId:'services'},
  orders:{customerId:'customers',carrierId:'carriers',assigneeId:'staff'},
  orderItems:{orderId:'orders',serviceId:'services'},
  orderFiles:{orderId:'orders'},
  orderEvents:{orderId:'orders',staffId:'staff'}
};
const emptyState = () => Object.fromEntries(TABLES.map(t => [t, {}]));
const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k) ? o[k] : undefined;
const val = (r,k) => r && r.f && own(r.f,k) ? r.f[k][0] : undefined;
const newId = () => crypto.randomUUID();

function set(state, table, id, changes, now = Date.now()) {
  const r = own(state[table],id) || (state[table][id] = {id, f:{}});
  if (r.deletedAt) throw new Error('deleted record');
  for (const [k,v] of Object.entries(changes)) {
    const old = own(r.f,k);
    if (old && JSON.stringify(old[0]) === JSON.stringify(v)) continue;
    r.f[k] = [v, old ? Math.max(now, old[1] + 1) : now];
  }
  return r;
}
const cancel = (s,t,id,now) => set(s,t,id,{canceled:true},now);
const restore = (s,t,id,now) => set(s,t,id,{canceled:false,mergedInto:''},now);
const purge = (s,t,id,now = Date.now()) => { s[t][id] = {id, deletedAt:now}; };

function resolveId(state, table, id) {
  const seen = new Set();
  while (val(own(state[table],id),'mergedInto') && !seen.has(id)) {
    seen.add(id);
    id = val(state[table][id],'mergedInto');
  }
  return id;
}
function mergeInto(state, table, fromId, toId, now) {
  const to = resolveId(state,table,toId);
  if (to === fromId || !own(state[table],to)) throw new Error('invalid merge');
  set(state,table,fromId,{canceled:true,mergedInto:to},now);
}
// Loops can only arise from sync: drop the oldest redirect (same result on every device).
function breakLoops(state) {
  for (const t of TABLES) for (const start of Object.keys(state[t]).sort()) {
    const path = []; let id = start;
    while (val(own(state[t],id),'mergedInto') && !path.includes(id)) {
      path.push(id); id = val(state[t][id],'mergedInto');
    }
    if (!path.includes(id)) continue;
    const age = x => state[t][x].f.mergedInto[1];
    const old = path.slice(path.indexOf(id)).sort((a,b) => age(a) - age(b) || (a < b ? -1 : 1))[0];
    set(state,t,old,{mergedInto:'',canceled:false},age(old) + 1);
  }
}

// The only way incoming data enters: later field wins, permanent deletion always wins.
function merge(state, data) {
  for (const t of TABLES) for (const inc of (data && data[t]) || []) {
    if (!inc || typeof inc.id !== 'string' || inc.id === '__proto__') continue;
    const cur = own(state[t],inc.id);
    if (cur && cur.deletedAt) continue;
    if (inc.deletedAt) { purge(state,t,inc.id,inc.deletedAt); continue; }
    const r = cur || (state[t][inc.id] = {id:inc.id, f:{}});
    for (const [k,c] of Object.entries(inc.f || {})) {
      if (k === '__proto__' || !Array.isArray(c) || !Number.isFinite(c[1])) continue;
      const old = own(r.f,k);
      if (!old || c[1] > old[1] || (c[1] === old[1] && JSON.stringify(c[0]) > JSON.stringify(old[0]))) r.f[k] = [c[0],c[1]];
    }
  }
  breakLoops(state);
  return state;
}

function missingRefs(state) {
  const out = new Map();
  for (const [t,refs] of Object.entries(REFS)) for (const r of Object.values(state[t]))
    for (const [field,target] of Object.entries(refs)) {
      const id = val(r,field) && resolveId(state,target,val(r,field));
      if (id && !own(state[target],id)) out.set(target + ':' + id, {table:target,id});
    }
  return [...out.values()];
}
// Records for a routed order or a request reply, with everything they depend on.
function bundle(state, wanted) {
  const data = Object.fromEntries(TABLES.map(t => [t, []])), seen = new Set();
  function add(t,id) {
    const r = id && own(state[t],id);
    if (!r || seen.has(t + id)) return;
    seen.add(t + id); data[t].push(r);
    for (const [field,target] of Object.entries(REFS[t] || {})) add(target,val(r,field));
    add(t,val(r,'mergedInto'));
    for (const [child,refs] of Object.entries(REFS)) for (const [field,target] of Object.entries(refs))
      if (target === t && (t === 'orders' || t === 'services'))
        for (const c of Object.values(state[child])) if (val(c,field) === id) add(child,c.id);
  }
  wanted.forEach(w => add(w.table,w.id));
  return data;
}
const makeFile = (type, data, sentBy) => JSON.stringify({app:'luluahpress',schemaVersion:1,type,sentAt:Date.now(),sentBy,data});
function readFile(text) {
  const file = JSON.parse(text);
  if (file.app !== 'luluahpress' || file.schemaVersion !== 1) throw new Error('unsupported file');
  return file;
}

// IndexedDB: a new database name, so the old app's data is not touched.
const request = r => new Promise((ok,no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
function openDb() {
  const r = indexedDB.open('luluah-v2',1);
  r.onupgradeneeded = () => r.result.createObjectStore('state');
  return request(r);
}
const load0 = async db => (await request(db.transaction('state').objectStore('state').get('all'))) || {};
const load = async db => ({...emptyState(), ...await load0(db)});
function save(db, state) {
  return new Promise((ok,no) => {
    const tx = db.transaction('state','readwrite');
    tx.objectStore('state').put(state,'all');
    tx.oncomplete = () => ok(); tx.onabort = () => no(tx.error);
  });
}
if (typeof module !== 'undefined') module.exports = {emptyState,set,val,newId,cancel,restore,purge,resolveId,mergeInto,merge,missingRefs,bundle,makeFile,readFile,openDb,load,save};
