/* R73 simplified seven-module service worker. No legacy script injection. */
const CACHE='hongbin-crm-shell-20261209-noteFirstVisible1';
const CORE=['./','./index.html','./simple-core.js','./simple-core.js?v=20261208-quoteTouch1','./simple-core.js?v=20261208-cloudSettings1','./simple-core.js?v=20261208-supplierRows1','./simple-core.js?v=20261208-partLinks1','./simple-core.js?v=20261208-recordLinks1','./simple-core.js?v=20261208-uiFeedback1','./simple-core.js?v=20261208-uiFeedbackCompat1','./simple-core.js?v=20261208-feedbackReconnect1','./simple-core.js?v=20261209-memberMaster1','./crm-part-master-adapter.mjs?v=20261208-partLinks1','./crm-local-records.mjs','./calendar-ics-ui.mjs','./calendar-ics-export.mjs','./calendar-google-sync-ui.mjs','./calendar-google-sync-ui.mjs?v=20261208-mainmenu1','./calendar-sync-core.mjs','./calendar-assigned-tasks-v1.mjs','./owner-prices.mjs','./owner-prices.mjs?v=20261208-ondemand1','./quote-vector-pdf.js','./quote-letterhead-20261112-v3.png','./crm-push-setup.mjs','./push-public-config.json','./manifest.webmanifest'];
self.addEventListener('install',event=>{event.waitUntil(
  caches.open(CACHE).then(c=>c.addAll(CORE.map(url=>new Request(url,{cache:'reload'})))).then(()=>self.skipWaiting())
)});
self.addEventListener('activate',event=>{event.waitUntil(
  caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('hongbin-crm-shell-')&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())
)});
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  const url=new URL(event.request.url);
  if(url.origin!==self.location.origin)return;
  if(event.request.mode==='navigate'){
    event.respondWith(fetch(event.request,{cache:'no-store'}).then(response=>{
      if(response.ok){const copy=response.clone();caches.open(CACHE).then(c=>c.put('./index.html',copy)).catch(()=>{})}
      return response;
    }).catch(async()=>await caches.match('./index.html')||Response.error()));
    return;
  }
  if(CORE.some(path=>url.pathname.endsWith('/'+path.replace('./','')))){
    event.respondWith(fetch(event.request,{cache:'no-store'}).then(response=>{
      if(response.ok){const copy=response.clone();caches.open(CACHE).then(c=>c.put(event.request,copy)).catch(()=>{})}
      return response;
    }).catch(async()=>await caches.match(event.request,{ignoreSearch:true})||Response.error()));
    return;
  }
  event.respondWith(fetch(event.request).catch(()=>caches.match(event.request)));
});


/* iPhone Home Screen CRM Web Push receiver (no secrets or Firebase in SW).
   Live server delivery remains gated by active membership, approvals, and
   public CRM kill switch; notifications include a bounded preview for authorized recipients. */
const pushId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(id);
const pushKinds=new Set(['TASK_ASSIGNED','TASK_COMPLETED','SHARED_NOTE_CREATED','SHARED_NOTE_UPDATED','SHARED_NOTE_DELETED','ORDER_CREATED','ORDER_UPDATED']);
function safePushEnvelope(payload){
 if(!payload||!pushKinds.has(payload.kind)||!pushId(payload.groupId))return null;
 const isNote=payload.kind.startsWith('SHARED_NOTE_'),isOrder=payload.kind.startsWith('ORDER_');
 const item=isNote?payload.noteId:isOrder?payload.orderId:payload.taskId;
 if(!pushId(item))return null;
 const route=new URL('./',self.registration.scope);
 route.searchParams.set('pushTab',isNote?'Notes':isOrder?'Orders':'Tasks');
 route.searchParams.set('groupId',payload.groupId);
 route.searchParams.set(isNote?'noteId':isOrder?'orderId':'taskId',item);
 const heading=payload.kind==='TASK_ASSIGNED'?'有新任務指派':
   payload.kind==='TASK_COMPLETED'?'你發布的任務已完成':isOrder?'訂貨資料有新動態':'共用記事有新內容';
 return {heading,body:typeof payload.preview==='string'?payload.preview.slice(0,160):'點一下即可開啟 CRM 查看資訊',url:route.href,tag:payload.kind+':'+payload.groupId+':'+item};
}
self.addEventListener('push',event=>{
 let payload=null;
 try{payload=event.data?.json()}catch{}
 const safe=safePushEnvelope(payload);
 event.waitUntil(self.registration.showNotification(safe?.heading||'鴻繽科技 CRM 有新通知',{
  body:safe?.body||'點一下即可開啟 CRM 查看資訊',
  tag:safe?.tag||'honbin-general-update',data:{url:safe?.url||new URL('./',self.registration.scope).href}
 }));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 event.waitUntil((async()=>{
  const base=new URL('./',self.registration.scope);
  const target=new URL(event.notification.data?.url||base.href,base);
  if(target.origin!==base.origin||target.pathname!==base.pathname||
     (target.search&&(!pushId(target.searchParams.get('groupId'))||
       !['Notes','Tasks','Orders'].includes(target.searchParams.get('pushTab'))||
       !pushId(target.searchParams.get(target.searchParams.get('pushTab')==='Notes'?'noteId':target.searchParams.get('pushTab')==='Orders'?'orderId':'taskId')))))
    target.href=base.href;
  const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  for(const client of clients){
   const old=new URL(client.url);
   if(old.origin===base.origin&&old.pathname===base.pathname){
    if(typeof client.navigate==='function')await client.navigate(target.href);
    await client.focus();return;
   }
  }
  await self.clients.openWindow(target.href);
 })());
});

