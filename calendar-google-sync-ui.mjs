/**
 * HONBIN CRM opt-in Google Calendar bridge. A dedicated named Google calendar
 * is the only target; the same Google account can appear inside iPhone's native
 * Calendar app. NEVER reads iCloud/EventKit, runs in background, or auto-writes.
 * Access token exists solely in module memory and only after explicit reauth.
 */
import {planCalendarSync,todoFingerprint,eventFingerprint,googleEventFromTodo,
 notesWithoutCrmCustomerFooter}
 from './calendar-sync-core.mjs?v=20261027b';
// Load public Firebase config ahead of a returning user's tap; never request
// Calendar access or store an OAuth token without their explicit action.
const $=id=>document.getElementById(id);
const CAL='鴻繽 CRM 待辦';
const CRM_KEY='hongbin_personal_crm_v3';
const MAP_KEY='honbin_calendar_google_links_v1';
const LOCAL_OWNER_KEY='honbin_calendar_local_todos_account_owner_v1';
const AUTO_KEY='honbin_calendar_auto_foreground_v1';
const AUTO_INTERVAL=5*60*1000;
const AUTO_MAX_WRITES=10;
// CRM localStorage is device-wide, not Google-account-scoped. Never let
// switching Google accounts silently upload a previous user's local todos.
function assertLocalTodoOwner(){
 if(!state.user?.uid)throw Error('GOOGLE_ACCOUNT_REQUIRED');
 const saved=localStorage.getItem(LOCAL_OWNER_KEY);
 if(saved&&saved!==state.user.uid)throw Error('LOCAL_TODOS_BELONG_TO_ANOTHER_ACCOUNT_STOP');
 if(!saved){
  const count=allTodos().todos.length;
  if(!confirm('這台裝置目前有 '+count+' 筆本機 CRM 待辦。\\n確定全部屬於目前登入的 Google 帳號（'+state.user.email+'）嗎？\\n確認後將綁定此帳號；切換帳號不會上傳這些待辦。'))throw Error('LOCAL_TODOS_ACCOUNT_BINDING_CANCELLED');
  localStorage.setItem(LOCAL_OWNER_KEY,state.user.uid);
 }
}

const API='https://www.googleapis.com/calendar/v3';
const SCOPES=['https://www.googleapis.com/auth/calendar.events',
 'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
 // Least-privilege permission for creating app-owned secondary calendars only.
 'https://www.googleapis.com/auth/calendar.app.created'];
const state={token:'',expiresAt:0,user:null,calendarId:'',calendarSummary:'',
 events:[],preview:null,running:false,createAttempted:false,createdCalendarId:'',
 autoActive:false,baselineReady:false,lastAutoAt:0};
let eventSnapshot={owner:'',token:'',items:new Map()};
let googleAuthReady=null,authPreparation=null;
function savedCalendarState(){
 try{
  const uid=localStorage.getItem(LOCAL_OWNER_KEY);
  if(!uid)return {uid:'',autoEnabled:false};
  const autoEnabled=Object.keys(localStorage).some(key=>key.startsWith(AUTO_KEY+':'+uid+':')&&localStorage.getItem(key)==='enabled');
  return {uid,autoEnabled};
 }catch{return {uid:'',autoEnabled:false}}
}
function prepareGoogleAuth(){
 if(authPreparation)return authPreparation;
 authPreparation=(async()=>{
  const {firebaseConfig}=await import('/honbin-crm-auth-test/firebase-web-config.mjs');
  if(firebaseConfig.projectId!=='honbin-crm-notes-spark')throw Error('WRONG_FIREBASE_PROJECT');
  const appSdk=await import('https://www.gstatic.com/firebasejs/11.9.1/firebase-app.js');
  const authSdk=await import('https://www.gstatic.com/firebasejs/11.9.1/firebase-auth.js');
  const app=appSdk.getApps().find(x=>x.name==='[DEFAULT]')||appSdk.initializeApp(firebaseConfig);
  if(app.options.projectId!==firebaseConfig.projectId)throw Error('FIREBASE_PROJECT_MISMATCH');
  const auth=authSdk.getAuth(app);
  await auth.authStateReady();
  googleAuthReady={authSdk,auth};
  return googleAuthReady;
 })().catch(error=>{authPreparation=null;throw error});
 return authPreparation;
}
async function waitForLogin(authSdk,auth){
 if(auth.currentUser)return auth.currentUser;
 return new Promise(resolve=>{
  let done=false,stop=()=>{};
  const finish=user=>{if(done)return;done=true;clearTimeout(timer);stop();resolve(user)};
  const timer=setTimeout(()=>finish(auth.currentUser),3000);
  stop=authSdk.onAuthStateChanged(auth,user=>{if(user)finish(user)},()=>finish(null));
 });
}
const safeMessage=message=>{
 const status=$('googleCalendarStatus');if(!status)return;
 status.hidden=false;status.textContent=message;
};
const buttonDisable=disabled=>{
 for(const id of ['googleCalendarConnect','googleCalendarCreate','googleCalendarPreview','googleCalendarConfirm','googleCalendarDisconnect'])
  if($(id))$(id).disabled=disabled;
};
function allTodos(){
 const data=window.honbinLocalCalendarData?.read()||{};
 if(!data||typeof data!=='object'||Array.isArray(data))throw Error('CRM_TODOS_INVALID');
 if(data.todos===undefined)return {...data,todos:[]}; // fresh CRM has no saved tasks yet
 if(!Array.isArray(data.todos))throw Error('CRM_TODOS_INVALID');
 return data;
}
const linkKey=(uid,calendarId)=>MAP_KEY+':'+uid+':'+calendarId;
function savedLinks(){
 const key=linkKey(state.user.uid,state.calendarId);
 const value=JSON.parse(localStorage.getItem(key)||'{}');
 return value&&typeof value==='object'&&!Array.isArray(value)?value:{};
}
function storeLinks(links){
 const key=linkKey(state.user.uid,state.calendarId);
 localStorage.setItem(key,JSON.stringify(links));
}
const autoKey=()=>AUTO_KEY+':'+state.user.uid+':'+state.calendarId;
// Keep the original foreground cadence, but own timers only while relevant.
let calendarAutoTimer=null,calendarGuideTimer=null,calendarPageSuspended=false;
function syncCalendarTimers(){
 const visible=!calendarPageSuspended&&document.visibilityState==='visible';
 const guide=$('calendarLoginGuide');
 const sync=visible&&state.autoActive,wantsGuide=visible&&guide&&!guide.hidden;
 if(sync&&calendarAutoTimer===null)calendarAutoTimer=setInterval(()=>void runAutoSync(),AUTO_INTERVAL);
 if(!sync&&calendarAutoTimer!==null){clearInterval(calendarAutoTimer);calendarAutoTimer=null;}
 if(wantsGuide&&calendarGuideTimer===null)calendarGuideTimer=setInterval(checkCalendarLoginGuide,750);
 if(!wantsGuide&&calendarGuideTimer!==null){clearInterval(calendarGuideTimer);calendarGuideTimer=null;}
}
function checkCalendarLoginGuide(){
 const guide=$('calendarLoginGuide'),frame=$('cloudWorkspace');
 if(!guide||guide.hidden){syncCalendarTimers();return;}
 if(calendarPageSuspended||document.visibilityState!=='visible'||!frame?.contentDocument)return;
 try{
  if(frame.contentDocument.getElementById('logout')?.disabled!==false)return;
  guide.hidden=true;syncCalendarTimers();
  document.querySelector('[data-tab="settings"]')?.click();
  safeMessage('Google 帳號已登入。請按「連線 Google 日曆」繼續授權。');
 }catch{}
}
function calendarVisibilityChanged(){
 syncCalendarTimers();
 if(!calendarPageSuspended&&document.visibilityState==='visible')void runAutoSync({foreground:true});
}

function autoControls(){
 const on=$('googleCalendarAutoEnable'),off=$('googleCalendarAutoPause');
 if(on)on.disabled=!state.user||!state.calendarId||!state.baselineReady||state.autoActive||state.running||Date.now()>=state.expiresAt;
 if(off)off.disabled=!state.autoActive;
 syncCalendarTimers();
}
function pauseAuto(message,{keepPreference=false}={}){
 if(!keepPreference&&state.user&&state.calendarId)localStorage.removeItem(autoKey());
 state.autoActive=false;state.baselineReady=false;autoControls();
 if(message)$('googleCalendarAutoStatus').textContent=message;
}
function autoSessionReady(){
 return state.autoActive&&state.user?.uid&&state.calendarId&&
  localStorage.getItem(autoKey())==='enabled'&&localStorage.getItem(LOCAL_OWNER_KEY)===state.user.uid&&
  Date.now()<state.expiresAt-5*60*1000&&googleAuthReady?.auth?.currentUser?.uid===state.user.uid;
}
// Convert Google's standard error reasons into safe, actionable codes.
// Never display provider raw bodies: they can include account/project metadata.
function googleCalendarErrorCode(status,payload){
 if(status===401)return 'GOOGLE_TOKEN_EXPIRED';
 if(status===403){
  const error=payload?.error||{};
  const reasons=[
   error.status,
   ...(Array.isArray(error.errors)?error.errors.map(x=>x?.reason):[]),
   ...(Array.isArray(error.details)?error.details.map(x=>x?.reason):[])
  ].filter(x=>typeof x==='string').join(' ').toUpperCase();
  const message=typeof error.message==='string'?error.message.slice(0,1000):'';
  if(/SERVICE_DISABLED|ACCESSNOTCONFIGURED|API_DISABLED|API_NOT_ENABLED/.test(reasons)||
     /API (?:HAS NOT BEEN USED|IS DISABLED)|API.+(?:NOT ENABLED|HAS NOT BEEN ENABLED)/i.test(message))
   return 'GOOGLE_CALENDAR_API_DISABLED';
  if(/ACCESS_TOKEN_SCOPE_INSUFFICIENT|INSUFFICIENTPERMISSIONS|INSUFFICIENT_AUTHENTICATION_SCOPES/.test(reasons)||
     /INSUFFICIENT (?:AUTHENTICATION )?SCOPES|INSUFFICIENT PERMISSIONS/i.test(message))
   return 'GOOGLE_CALENDAR_SCOPE_DENIED';
  return 'GOOGLE_CALENDAR_403_UNCLASSIFIED';
 }
 if(status===404)return 'GOOGLE_EVENT_OR_CALENDAR_NOT_FOUND';
 if(status===409||status===412)return 'GOOGLE_VERSION_CHANGED_PREVIEW_AGAIN';
 if(status===429)return 'GOOGLE_CALENDAR_QUOTA_LIMIT';
 return 'GOOGLE_CALENDAR_HTTP_'+status;
}
async function request(path,options={}){
 if(!state.token||Date.now()>=state.expiresAt)throw Error('GOOGLE_SESSION_EXPIRED_CONNECT_AGAIN');
 const reply=await fetch(API+path,{...options,headers:{
  Authorization:'Bearer '+state.token,
  Accept:'application/json',
  ...(options.body?{'Content-Type':'application/json'}:{}),
  ...(options.headers||{})
 },cache:'no-store'});
 if(!reply.ok){
  let payload=null;
  try{payload=await reply.json()}catch{}
  // The error is classified locally. Never log the token or provider body.
  throw Error(googleCalendarErrorCode(reply.status,payload));
 }
 return reply.status===204?null:reply.json();
}
const eventUrl=(calendarId,rest='')=>'/calendars/'+encodeURIComponent(calendarId)+'/events'+rest;
async function listCalendars(){
 let page='',n=0,found=[];
 do{
  const query=new URLSearchParams({maxResults:'250'});
  if(page)query.set('pageToken',page);
  const data=await request('/users/me/calendarList?'+query);
  found.push(...(data.items||[]));page=data.nextPageToken||'';
  if(++n>10)throw Error('TOO_MANY_CALENDARS_STOP');
 }while(page);
 // Shared writer calendars can disclose confidential CRM notes to other owners.
 return found.filter(x=>x.summary===CAL&&x.accessRole==='owner'&&!x.primary);
}
async function listEvents(){
 const owner=state.user?.uid+':'+state.calendarId;
 const incremental=eventSnapshot.owner===owner&&!!eventSnapshot.token;
 let page='',n=0,items=new Map(incremental?eventSnapshot.items:[]),nextSyncToken='';
 do{
  const query=new URLSearchParams({maxResults:'250',showDeleted:'true',singleEvents:'false',
   fields:'nextPageToken,nextSyncToken,items(id,summary,description,start,end,extendedProperties,etag,status,recurrence,recurringEventId,updated)'});
  if(incremental)query.set('syncToken',eventSnapshot.token);
  if(page)query.set('pageToken',page);
  let data;
  try{data=await request(eventUrl(state.calendarId)+'?'+query)}
  catch(error){
   if(incremental&&error.message==='GOOGLE_CALENDAR_HTTP_410'){
    eventSnapshot={owner:'',token:'',items:new Map()};
    return listEvents(); // expired sync token: one full read, never a stale cached result
   }
   throw error;
  }
  for(const event of data.items||[]){
   if(!event?.id)continue;
   if(event.status==='cancelled')items.delete(event.id);
   else items.set(event.id,event);
  }
  page=data.nextPageToken||'';nextSyncToken=data.nextSyncToken||nextSyncToken;
  if(++n>4||items.size>1000)throw Error('CALENDAR_TOO_MANY_EVENTS_STOP');
 }while(page);
 // No recurrence changes: these require a dedicated expansion/conflict policy.
 const result=[...items.values()];
 const recurring=result.filter(x=>x.recurrence||x.recurringEventId);
 if(recurring.length)throw Error('RECURRING_EVENTS_NOT_SUPPORTED_USE_DEDICATED_CALENDAR');
 eventSnapshot={owner,token:nextSyncToken,items};
 return result;
}
function detailTitle(operation,todos,events){
 const local=todos.find(t=>String(t.id)===String(operation.todoId));
 const remote=events.find(e=>String(e.id)===String(operation.eventId));
 const key={CREATE_GOOGLE:'CRM → Google 新增',UPDATE_GOOGLE:'CRM → Google 更新',
  UPDATE_CRM:'Google → CRM 更新',IMPORT_TO_CRM:'Google → CRM 新增'};
 return (key[operation.type]||operation.type)+'：'+
  String(local?.text||remote?.summary||operation.fields?.text||'未命名行程').slice(0,100);
}
function showPreview(plan,todos,events){
 const box=$('googleCalendarPlan');box.replaceChildren();
 const summary=document.createElement('p');
 summary.textContent='待同步 '+plan.operations.length+' 筆，需人工核對 '+plan.conflicts.length+
  ' 筆，略過 '+plan.skipped.length+' 筆。此時尚未修改 CRM 或 Google 行事曆。';
 box.append(summary);
 const ul=document.createElement('ul');
 for(const op of plan.operations){
  const li=document.createElement('li');li.textContent=detailTitle(op,todos,events);ul.append(li);
 }
 // Every proposed write must be visible before a person approves the batch.
 box.append(ul);
 if(plan.conflicts.length){
  const note=document.createElement('p');
  note.textContent='衝突資料一律不修改：'+plan.conflicts.map(x=>x.reason).slice(0,8).join('、');
  box.append(note);
 }
 $('googleCalendarConfirm').disabled=plan.operations.length===0||state.running;
}
function chooseDedicatedCalendar(available){
 const select=$('googleCalendarSelect');select.replaceChildren();
 for(const c of available){
  const option=document.createElement('option');option.value=c.id;
  option.textContent=c.summary+'（'+c.id+'）';select.append(option);
 }
 if(!available.length){
  state.calendarId='';state.calendarSummary='';state.preview=null;
  return false;
 }
 // An explicitly created calendar takes precedence over similar names.
 const selected=available.find(c=>c.id===state.createdCalendarId)||available[0];
 state.calendarId=selected.id;state.calendarSummary=CAL;select.value=state.calendarId;
 state.createAttempted=false;
 return true;
}
async function createDedicatedCalendar(){
 if(!state.user||!state.token||Date.now()>=state.expiresAt)throw Error('GOOGLE_SESSION_EXPIRED_CONNECT_AGAIN');
 if(state.calendarId)throw Error('DEDICATED_CALENDAR_ALREADY_SELECTED');
 // Read every calendar page again before creating to prevent double submission.
 const existing=await listCalendars();
 if(chooseDedicatedCalendar(existing)){
  safeMessage('重新查詢時已找到你擁有的專用日曆，沒有再建立第二本。現在可預覽同步。');
  return;
 }
 if(state.createAttempted)throw Error('CALENDAR_CREATION_UNCERTAIN_NO_RETRY');
 if(!confirm('確定要在目前授權的 Google 帳號新增一個名為「'+CAL+'」的私人次要日曆嗎？\\n'+
  '不會變更主要、家族或其他既有日曆，也不會立即同步任何 CRM 待辦。'))return;
 // A remote insert may succeed even if its network response is lost.
 // Never retry the insert automatically or twice in the same browser session.
 state.createAttempted=true;
 const created=await request('/calendars',{
  method:'POST',body:JSON.stringify({summary:CAL,timeZone:'Asia/Taipei',
   description:'鴻繽科技 CRM 專用待辦；由使用者手動確認同步'})});
 if(!created?.id)throw Error('GOOGLE_CALENDAR_CREATE_READBACK_UNCERTAIN');
 state.createdCalendarId=created.id;
 const verified=await listCalendars();
 if(!verified.some(c=>c.id===created.id))throw Error('GOOGLE_CALENDAR_CREATED_WAIT_FOR_LIST');
 chooseDedicatedCalendar(verified);
 safeMessage('已建立並確認本人擁有的「'+CAL+'」專用日曆。尚未建立或修改任何待辦行程；下一步可按「預覽雙向差異」。');
}
async function connectGoogle(){
 // Reauthorization always clears prior preview/token/calendar selection.
 // A failed or changed session must never confirm an old preview.
 state.preview=null;state.events=[];state.token='';state.expiresAt=0;
 state.calendarId='';state.calendarSummary='';state.user=null;
 state.autoActive=false;state.baselineReady=false;autoControls();
 $('googleCalendarPlan')?.replaceChildren();
 // iPhone WebKit may block popups if SDK downloads and awaits consume the
 // original user gesture. The first explicit tap loads and validates auth;
 // the second is a fresh direct tap that opens the Google OAuth popup before
 // any await. No silent authorization and no new sign-in.
 if(!googleAuthReady||!googleAuthReady.auth.currentUser){
  if(googleAuthReady){
   const {authSdk,auth}=googleAuthReady;
   const candidate=await waitForLogin(authSdk,auth);
   if(!candidate||!candidate.emailVerified||!candidate.providerData.some(p=>p.providerId==='google.com'))
    throw Error('請先到「雲端記事與任務」登入你自己的 Google 帳號，再連接日曆。');
   $('googleCalendarConnect').textContent='① 繼續 Google 授權';
   safeMessage('登入已確認。請再點一次「繼續 Google 授權」開啟授權視窗。');
   return;
  }
  const {authSdk,auth}=await prepareGoogleAuth();
  const candidate=await waitForLogin(authSdk,auth);
  if(!candidate||!candidate.emailVerified||
     !candidate.providerData.some(p=>p.providerId==='google.com'))
   throw Error('請先到「雲端記事與任務」登入你自己的 Google 帳號，再連接日曆。');
  $('googleCalendarConnect').textContent='① 繼續 Google 授權';
  safeMessage('已準備好。請再點一次「繼續 Google 授權」並在 Google 視窗同意。');
  return;
 }
 const {authSdk,auth}=googleAuthReady;
 const user=auth.currentUser;
 if(!user||!user.emailVerified||!user.providerData.some(p=>p.providerId==='google.com'))
  throw Error('目前尚未登入已驗證的 Google 帳號，請先登入雲端記事與任務。');
 const provider=new authSdk.GoogleAuthProvider();
 for(const scope of SCOPES)provider.addScope(scope);
 // Intentionally executed before the first await on this second click.
 const popup=authSdk.reauthenticateWithPopup(user,provider);
 const result=await popup;
 if(!result.user||result.user.uid!==user.uid)throw Error('GOOGLE_ACCOUNT_CHANGED_STOP');
 const credential=authSdk.GoogleAuthProvider.credentialFromResult(result);
 if(!credential?.accessToken)throw Error('GOOGLE_CALENDAR_CONSENT_NOT_GRANTED');
 state.token=credential.accessToken;
 state.expiresAt=Date.now()+50*60*1000; // conservative; never persist token
 state.user={uid:user.uid,email:user.email};
 const available=await listCalendars();
 if(!chooseDedicatedCalendar(available)){
  state.events=[];state.preview=null;eventSnapshot={owner:'',token:'',items:new Map()};
  safeMessage(state.createAttempted?
   '先前建立專用日曆的結果尚待確認，為避免重複建立已鎖定建立按鈕。請先到 Google 日曆核對，勿反覆按建立。':
   'Google 已授權，目前沒有你擁有的「'+CAL+'」專用日曆。可按「建立我的專用 Google 日曆」，本人確認後才會新增；不會操作主要或家族日曆。');
  $('googleCalendarPreview').disabled=true;return;
 }
 $('googleCalendarPreview').disabled=false;
 if(localStorage.getItem(autoKey())==='enabled'&&localStorage.getItem(LOCAL_OWNER_KEY)===state.user.uid){
  state.autoActive=true;state.baselineReady=true;autoControls();
  $('googleCalendarAutoStatus').textContent='已連線；CRM 開啟期間每 5 分鐘自動核對。';
  setTimeout(()=>void runAutoSync(),0);
 }else autoControls();
 safeMessage('已授權並找到本人擁有的專用 Google 日曆。可先預覽雙向差異。');
}
async function preview(){
 // Any failed new preview must invalidate the previous confirmation.
 state.preview=null;
 $('googleCalendarConfirm').disabled=true;
 if(!state.calendarId)throw Error('SELECT_DEDICATED_GOOGLE_CALENDAR');
 assertLocalTodoOwner();
 const [local,events]=[allTodos().todos,personalCalendarEvents(await listEvents())];
 const links=savedLinks();
 // If we successfully imported an event in a prior interrupted session,
 // restore that local-only association instead of importing a duplicate.
 for(const todo of local){
  if(!todo?.honbinCalendarEventId||links[String(todo.id)])continue;
  const remote=events.find(x=>x.id===todo.honbinCalendarEventId);
  if(remote)links[String(todo.id)]={
   eventId:remote.id,localFingerprint:todoFingerprint(todo),
   remoteFingerprint:eventFingerprint(remote)};
 }
 const plan=planCalendarSync({todos:local,events,links});
 state.events=events;
 state.preview={plan,links,
  localFingerprint:JSON.stringify(local.map(x=>[x.id,todoFingerprint(x)])),
  remoteFingerprint:JSON.stringify(events.map(x=>[x.id,x.etag,x.updated]))};
 showPreview(plan,local,events);
 if(!plan.operations.length&&!plan.conflicts.length){state.baselineReady=true;autoControls()}
 safeMessage('差異預覽完成；只有再次確認後才會修改資料。異常或兩邊都修改的項目不會覆蓋。');
}
async function saveTodoWithId(fields,eventId){
 const crm=allTodos();
 if(crm.todos.some(x=>x.honbinCalendarEventId===eventId)){
  throw Error('GOOGLE_EVENT_ALREADY_IMPORTED_STOP');
 }
 let id=Date.now()+Math.floor(Math.random()*100000);
 while(crm.todos.some(x=>String(x.id)===String(id)))id++;
 crm.todos.unshift({...fields,id,done:false,honbinCalendarEventId:eventId});
 if(!window.honbinLocalCalendarData)throw Error('CRM_LOCAL_DB_NOT_READY');
 await window.honbinLocalCalendarData.save(crm);
 return crm.todos[0];
}
async function patchTodoWithId(todoId,fields){
 const crm=allTodos(),item=crm.todos.find(x=>String(x.id)===String(todoId));
 if(!item)throw Error('CRM_TODO_REMOVED_REPREVIEW');
 // Never clear CRM's internal done or customer relationship fields.
 Object.assign(item,{text:fields.text,date:fields.date,time:fields.time,
  notes:notesWithoutCrmCustomerFooter(fields.notes,item.customerName)});
 if(!window.honbinLocalCalendarData)throw Error('CRM_LOCAL_DB_NOT_READY');
 await window.honbinLocalCalendarData.save(crm);
 return item;
}
async function apply({automatic=false}={}){
 if(!state.preview||!state.calendarId)throw Error('PREVIEW_REQUIRED');
 const {plan,links,localFingerprint,remoteFingerprint}=state.preview;
 if(!plan.operations.length)throw Error('NOTHING_TO_SYNC');
 assertLocalTodoOwner();
 const local=allTodos().todos,events=personalCalendarEvents(await listEvents());
 if(JSON.stringify(local.map(x=>[x.id,todoFingerprint(x)]))!==localFingerprint||
  JSON.stringify(events.map(x=>[x.id,x.etag,x.updated]))!==remoteFingerprint)
  throw Error('CALENDAR_CHANGED_SINCE_PREVIEW_REVIEW_AGAIN');
 if(automatic){
  if(!autoSessionReady()||plan.conflicts.length||plan.operations.length>AUTO_MAX_WRITES)
   throw Error('AUTO_SYNC_SAFETY_STOP');
 }else if(!confirm('確定將 '+plan.operations.length+' 筆非衝突差異寫入選定的「'+CAL+'」專用 Google 日曆與 CRM？\n'+
    '雙方衝突 '+plan.conflicts.length+' 筆將保留，不刪除任何資料。'))return;
 $('googleCalendarConfirm').disabled=true;
 let completed=0;
 try{
  for(const op of plan.operations){
   if(automatic&&!autoSessionReady())throw Error('AUTO_SESSION_CHANGED_STOP');
   if(op.type==='CREATE_GOOGLE'){
    const todo=local.find(x=>String(x.id)===String(op.todoId));
    if(!todo)throw Error('CRM_TODO_REMOVED_REPREVIEW');
    const payload=googleEventFromTodo(todo);
    if(automatic)payload.id=await automaticEventId(todo.id);
    const remote=await request(eventUrl(state.calendarId),{
     method:'POST',body:JSON.stringify(payload)});
    if(!remote?.id)throw Error('GOOGLE_INSERT_READBACK_FAILED');
    links[String(todo.id)]={eventId:remote.id,localFingerprint:todoFingerprint(todo),
     remoteFingerprint:eventFingerprint(remote)};
    storeLinks(links);
   }else if(op.type==='IMPORT_TO_CRM'){
    const event=events.find(x=>x.id===op.eventId);
    if(!event)throw Error('GOOGLE_EVENT_REMOVED_REPREVIEW');
    const todo=await saveTodoWithId(op.fields,event.id);
    links[String(todo.id)]={eventId:event.id,localFingerprint:todoFingerprint(todo),
     remoteFingerprint:eventFingerprint(event)};
    storeLinks(links);
   }else if(op.type==='UPDATE_GOOGLE'){
    const todo=local.find(x=>String(x.id)===String(op.todoId));
    const event=events.find(x=>x.id===op.eventId);
    if(!todo||!event?.etag)throw Error('EVENT_VERSION_MISSING_STOP');
    const change=googleEventFromTodo(todo);
    const remote=await request(eventUrl(state.calendarId,'/'+encodeURIComponent(op.eventId)),{
     method:'PATCH',headers:{'If-Match':event.etag},body:JSON.stringify(change)});
    links[String(todo.id)]={eventId:remote.id,localFingerprint:todoFingerprint(todo),
     remoteFingerprint:eventFingerprint(remote)};
    storeLinks(links);
   }else if(op.type==='UPDATE_CRM'){
    const event=events.find(x=>x.id===op.eventId);
    if(!event)throw Error('GOOGLE_EVENT_REMOVED_REPREVIEW');
    const todo=await patchTodoWithId(op.todoId,op.fields);
    links[String(todo.id)]={eventId:event.id,localFingerprint:todoFingerprint(todo),
     remoteFingerprint:eventFingerprint(event)};
    storeLinks(links);
   }
   completed++;
   safeMessage('已完成 '+completed+'/'+plan.operations.length+' 筆，同步中…');
  }
  state.preview=null;$('googleCalendarPlan').replaceChildren();
  $('googleCalendarConfirm').disabled=true;
  if(!automatic&&!plan.conflicts.length){state.baselineReady=true;autoControls()}
  safeMessage('已同步 '+completed+' 筆。請在 iPhone 行事曆確認「'+CAL+'」已顯示。');
 }catch(error){
  state.preview=null;$('googleCalendarConfirm').disabled=true;
  throw Error('已完成 '+completed+' 筆後中止；對應記錄已保存，請先重新預覽，勿直接重試。原因：'+String(error.message||error));
 }
}
async function automaticEventId(todoId){
 const raw=new TextEncoder().encode(state.user.uid+'|'+state.calendarId+'|'+todoId);
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',raw));
 return 'h'+Array.from(digest.slice(0,16),b=>b.toString(16).padStart(2,'0')).join('');
}
async function runAutoSync({foreground=false}={}){
 if(!state.autoActive||state.running||memberBusy||document.visibilityState!=='visible')return;
 if(!foreground&&Date.now()-state.lastAutoAt<AUTO_INTERVAL)return;
 state.lastAutoAt=Date.now();
 if(!autoSessionReady()){
  pauseAuto('同步設定與既有資料已保留；Google 授權到期或帳號變更，請重新連線。',
   {keepPreference:true});return;
 }
 state.running=true;buttonDisable(true);autoControls();
 try{
  await preview();
  const plan=state.preview?.plan;
  if(!plan||plan.conflicts.length||plan.operations.length>AUTO_MAX_WRITES)
   throw Error('AUTO_SYNC_REVIEW_REQUIRED');
  if(plan.operations.length)await apply({automatic:true});
  $('googleCalendarAutoStatus').textContent='上次核對：'+new Date().toLocaleTimeString('zh-TW')+
   '；'+(plan.operations.length?'同步 '+plan.operations.length+' 筆。':'資料已是最新。');
 }catch(error){
  state.preview=null;$('googleCalendarConfirm').disabled=true;
  // A temporary network failure or a conflict must not erase the user's
  // saved preference. Resume only after a fresh authorization/review; no
  // blind replay of an uncertain Google write.
  pauseAuto('自動同步已安全暫停（'+String(error.message||error)+ '）。設定與資料保留，請重新預覽核對。',
   {keepPreference:true});
 }finally{
  state.running=false;buttonDisable(false);
  $('googleCalendarCreate').disabled=!state.user||!state.token||!!state.calendarId||state.createAttempted||Date.now()>=state.expiresAt;
  $('googleCalendarPreview').disabled=!state.calendarId;
  $('googleCalendarConfirm').disabled=!state.preview?.plan?.operations.length;
  autoControls();
 }
}
async function handleClick(action){
 if(state.running||memberBusy)return;
 invalidateMemberPreview();
 state.running=true;buttonDisable(true);
 try{
  if(action==='connect')await connectGoogle();
  else if(action==='create')await createDedicatedCalendar();
  else if(action==='preview')await preview();
  else if(action==='apply')await apply();
  else if(action==='disconnect'){
   pauseAuto('已關閉自動同步。');
   state.token='';state.expiresAt=0;state.user=null;state.calendarId='';
   state.events=[];state.preview=null;eventSnapshot={owner:'',token:'',items:new Map()};
   $('googleCalendarPlan').replaceChildren();
   safeMessage('已中斷此頁 Google Calendar 的存取權杖。CRM 待辦與 Google 日曆資料均保留。');
  }
 }catch(error){
  // Fail closed: a stale plan must never become confirmable after errors.
  state.preview=null;
  $('googleCalendarConfirm').disabled=true;
  const code=String(error?.message||error);
  if(code.includes('請先到「雲端記事與任務」登入')||code.includes('目前尚未登入已驗證的 Google 帳號')){
   const guide=$('calendarLoginGuide');if(guide)guide.hidden=false;syncCalendarTimers();
   safeMessage('請先登入 Google 帳號；已帶你前往「雲端記事與任務」。登入後返回設定，繼續授權日曆。');
   document.querySelector('[data-tab="cloud"]')?.click();
   return;
  }
  const lookup={
   GOOGLE_CALENDAR_API_DISABLED:'Google 回覆：Calendar API 尚未對目前 OAuth 專案啟用（SERVICE_DISABLED）。請確認 Google Cloud 專案 honbin-crm-notes-spark 的 Google Calendar API 狀態；尚未建立日曆。',
   GOOGLE_CALENDAR_SCOPE_DENIED:'Google 回覆：這次授權缺少 Calendar API 必要範圍（INSUFFICIENT_SCOPE）。請檢查 OAuth 同意畫面的授權範圍後重新授權；尚未建立日曆。',
   GOOGLE_CALENDAR_403_UNCLASSIFIED:'Google Calendar API 回覆 HTTP 403，但無法從回應確認是 API 停用或權限問題。尚未建立日曆；請提供這個錯誤代碼，避免盲目更改 Firebase 設定。',
   GOOGLE_SESSION_EXPIRED_CONNECT_AGAIN:'授權已到期，請按「重新連線」後再預覽。',
   GOOGLE_TOKEN_EXPIRED:'Google 授權已失效，請重新連線。',
   GOOGLE_CALENDAR_QUOTA_LIMIT:'Google Calendar API 配額暫時達上限，沒有自動重試。',
   GOOGLE_VERSION_CHANGED_PREVIEW_AGAIN:'Google 行程已被修改，請重新預覽，不會覆寫。',
   CALENDAR_CHANGED_SINCE_PREVIEW_REVIEW_AGAIN:'CRM 或 Google 行事曆資料在預覽後變動，已安全停止，請重新預覽。',
   CALENDAR_CREATION_UNCERTAIN_NO_RETRY:'前一次建立請求可能已被 Google 接受，已禁止直接重試。請先開 Google 日曆核對是否已建立，再重新連線。',
   GOOGLE_CALENDAR_CREATE_READBACK_UNCERTAIN:'建立請求結果不明，請開 Google 日曆核對，不能直接重試以免建立兩本。',
   GOOGLE_CALENDAR_CREATED_WAIT_FOR_LIST:'Google 已回傳新日曆識別碼，但清單尚未更新。請重新連線讀回確認，不要再按建立。'
  };
  safeMessage(lookup[code]||'無法同步（未清除任何資料）：'+code);
 }finally{
  state.running=false;
  $('googleCalendarConnect').disabled=false;
  $('googleCalendarDisconnect').disabled=false;
  $('googleCalendarCreate').disabled=!state.user||!state.token||!!state.calendarId||state.createAttempted||Date.now()>=state.expiresAt;
  $('googleCalendarPreview').disabled=!state.calendarId;
  $('googleCalendarConfirm').disabled=!state.preview?.plan?.operations.length;
  autoControls();
 }
}
for(const [id,kind] of [
 ['googleCalendarConnect','connect'],['googleCalendarCreate','create'],['googleCalendarPreview','preview'],
 ['googleCalendarConfirm','apply'],['googleCalendarDisconnect','disconnect']
]){
 const el=$(id);if(el)el.addEventListener('click',()=>void handleClick(kind));
}
const returning=savedCalendarState();
const returningOwner=returning.uid;
if(returningOwner){
 const savedLabel=returning.autoEnabled?'自動同步設定':'日曆帳號綁定';
 $('googleCalendarConnect').textContent='重新連線並同步';
 safeMessage(savedLabel+'已保留。正在確認登入狀態；請點「重新連線並同步」。');
 void prepareGoogleAuth().then(({auth})=>{
  if(auth.currentUser?.uid===returningOwner)
   safeMessage(savedLabel+'已保留；點一次「重新連線並同步」取得 Google 日曆存取權。');
  else safeMessage(savedLabel+'已保留；請點「重新連線並同步」檢查 Google 登入。');
 }).catch(()=>{
  safeMessage(savedLabel+'已保留；請點「重新連線並同步」重試登入檢查。');
 });
}else void prepareGoogleAuth().catch(()=>{});
$('googleCalendarSelect')?.addEventListener('change',event=>{
 state.autoActive=false;state.baselineReady=false;
 state.calendarId=event.target.value;autoControls();
 state.preview=null;state.events=[];$('googleCalendarPlan').replaceChildren();
 invalidateMemberPreview();
 $('googleCalendarConfirm').disabled=true;
});


$('googleCalendarAutoEnable')?.addEventListener('click',()=>{
 if(state.running||!state.baselineReady||!state.user||!state.calendarId||
    localStorage.getItem(LOCAL_OWNER_KEY)!==state.user.uid||Date.now()>=state.expiresAt)return;
 if(!confirm('開啟 CRM 且 Google 授權有效期間，每 5 分鐘自動同步「鴻繽 CRM 待辦」與本機待辦？衝突或錯誤會暫停，絕不刪除行程。關閉頁面後不會同步。'))return;
 localStorage.setItem(autoKey(),'enabled');state.autoActive=true;state.lastAutoAt=0;
 autoControls();$('googleCalendarAutoStatus').textContent='已啟用；正在首次核對。';
 void runAutoSync();
});
$('googleCalendarAutoPause')?.addEventListener('click',()=>pauseAuto('已暫停自動同步。'));
$('googleCalendarBackupNow')?.addEventListener('click',()=>$('downloadBackup')?.click());
$('calendarLoginReturn')?.addEventListener('click',()=>{
 const guide=$('calendarLoginGuide');if(guide)guide.hidden=true;syncCalendarTimers();
 document.querySelector('[data-tab="settings"]')?.click();
 safeMessage('已回到日曆設定。請按「連線 Google 日曆」繼續授權。');
});
document.addEventListener('visibilitychange',calendarVisibilityChanged);
window.addEventListener('pagehide',()=>{calendarPageSuspended=true;syncCalendarTimers();});
window.addEventListener('pageshow',event=>{
 if(event.persisted){calendarPageSuspended=false;calendarVisibilityChanged();}
});
syncCalendarTimers();

// Candidate B: member-owned Google calendar, CRM-assigned shared tasks only.
// No Firestore writes; Google-side edits never mutate shared tasks or bypass approval.
import {assignedTaskCalendarItems,planAssignedTaskCalendar,personalCalendarEvents} from './calendar-assigned-tasks-v1.mjs';
let memberPreview=null,memberBusy=false;
function invalidateMemberPreview(){
 memberPreview=null;
 const b=$('memberCalendarApply');if(b)b.disabled=true;
}
const memberBox=document.createElement('div');
memberBox.className='card';
memberBox.style.cssText='margin-top:12px;padding:12px;background:#fff';
memberBox.innerHTML='<h4>指派給我的共用任務 → 我的 Google 日曆（預覽後同步）</h4>'+
 '<p class="muted">只同步指派給目前登入者的任務；共用任務的修改與完成仍須回 CRM 操作。請先預覽再確認。</p>'+
 '<div class="actions"><button type="button" class="secondary" id="memberCalendarPreview">預覽我的指派任務</button>'+
 '<button type="button" id="memberCalendarApply" disabled>確認同步指派任務</button></div>'+
 '<p class="muted" id="memberCalendarStatus" role="status">尚未預覽。</p><div id="memberCalendarChanges"></div>';
$('googleCalendarSync')?.append(memberBox);
const memberStatus=m=>$('memberCalendarStatus').textContent=m;
async function readAssignedMemberTasks(){
 if(!state.user?.uid||!state.calendarId||!state.token||Date.now()>=state.expiresAt)
  throw Error('請先登入並連線自己擁有的專用 Google 日曆');
 const {auth}=googleAuthReady||{};
 if(!auth?.currentUser||auth.currentUser.uid!==state.user.uid)throw Error('ACCOUNT_CHANGED_STOP');
 const sdk=await import('https://www.gstatic.com/firebasejs/11.9.1/firebase-firestore.js');
 const {groupService}=await import('/honbin-crm-auth-test/firebase-group-service.mjs');
 const db=sdk.getFirestore(auth.app),uid=state.user.uid;
 const groups=groupService({db,sdk,identity:{
  uid,email:auth.currentUser.email,emailVerified:auth.currentUser.emailVerified}});
 const accessible=await groups.listGroupsFromServer();
 if(accessible.length>12)throw Error('群組超過 12 個，為控制免費讀取額度，請分批設計後再啟用');
 const result=[];
 for(const group of accessible){
  const col=sdk.collection(db,'groups',group.id,'tasks');
  const snap=await sdk.getDocsFromServer(sdk.query(col,
   sdk.where('assignedUid','==',uid),sdk.limit(200)));
  if(snap.size===200)throw Error('單一群組指派任務達 200 筆，為避免漏同步已停止');
  if(auth.currentUser?.uid!==uid)throw Error('ACCOUNT_CHANGED_STOP');
  result.push({groupId:group.id,tasks:snap.docs.map(d=>({id:d.id,...d.data()}))});
 }
 return assignedTaskCalendarItems({uid,groups:result})
  .sort((a,b)=>a.sourceKey.localeCompare(b.sourceKey));
}
const memberHash=items=>JSON.stringify(items.map(x=>[
 x.sourceKey,x.title,x.description,x.status,x.executeDate,x.dueDate]));
async function previewMember(){
 memberPreview=null;$('memberCalendarApply').disabled=true;
 const items=await readAssignedMemberTasks();
 const events=await listEvents();
 const plan=planAssignedTaskCalendar({items,events});
 memberPreview={uid:state.user.uid,calendarId:state.calendarId,plan,
  taskHash:memberHash(items),
  remoteHash:JSON.stringify(events.map(x=>[x.id,x.etag,x.updated]))};
 $('memberCalendarChanges').textContent='待新增 '+plan.operations.filter(x=>x.type==='CREATE').length+
  ' 筆、待更新 '+plan.operations.filter(x=>x.type==='UPDATE').length+
  ' 筆、重複衝突 '+plan.conflicts.length+' 筆。';
 $('memberCalendarApply').disabled=plan.operations.length===0;
 memberStatus('唯讀預覽完成；尚未寫入。請確認後再同步。');
}
async function applyMember(){
 if(!memberPreview)throw Error('請先預覽');
 const p=memberPreview;
 memberPreview=null;$('memberCalendarApply').disabled=true;
 if(p.uid!==state.user?.uid||p.calendarId!==state.calendarId)throw Error('ACCOUNT_CHANGED_STOP');
 const items=await readAssignedMemberTasks(),events=await listEvents();
 if(memberHash(items)!==p.taskHash||
  JSON.stringify(events.map(x=>[x.id,x.etag,x.updated]))!==p.remoteHash)
  throw Error('資料已變動，請重新預覽');
 if(!confirm('確定同步 '+p.plan.operations.length+' 筆指派給自己的共用任務到專用 Google 日曆？不會修改 Firestore 任務。'))return;
 let count=0;
 try{
  for(const op of p.plan.operations){
   if(state.user?.uid!==p.uid||state.calendarId!==p.calendarId)
    throw Error('ACCOUNT_CHANGED_STOP');
   if(op.type==='CREATE'){
    await request(eventUrl(state.calendarId),{
     method:'POST',body:JSON.stringify(op.event)});
   }else if(op.type==='UPDATE'){
    if(!op.expectedEtag)throw Error('GOOGLE_EVENT_ETAG_MISSING');
    await request(eventUrl(state.calendarId,'/'+encodeURIComponent(op.eventId)),{
     method:'PATCH',headers:{'If-Match':op.expectedEtag},body:JSON.stringify(op.event)});
   }
   count++;memberStatus('已同步 '+count+'/'+p.plan.operations.length+' 筆。');
  }
  memberStatus('指派任務同步完成 '+count+' 筆。若同事修改 Google 日曆，仍以 CRM 任務為準。');
 }catch(e){throw Error('已完成 '+count+' 筆後停止；請重新預覽，避免重複。'+e.message)}
}
for(const [id,fn] of [['memberCalendarPreview',previewMember],['memberCalendarApply',applyMember]]){
 $(id)?.addEventListener('click',async()=>{
  if(memberBusy||state.running)return;memberBusy=true;
  $('memberCalendarPreview').disabled=true;$('memberCalendarApply').disabled=true;
  try{await fn()}catch(e){memberPreview=null;memberStatus('安全停止：'+e.message)}
  finally{memberBusy=false;$('memberCalendarPreview').disabled=false;
   $('memberCalendarApply').disabled=!memberPreview?.plan?.operations.length}
 });
}

