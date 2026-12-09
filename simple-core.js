(async()=>{'use strict';
const KEYS={master:'hongbin_crm_master_r70',crm:'hongbin_personal_crm_v3',quotes:'hongbin_crm_formal_quotes_r73',progress:'hongbin_crm_project_progress_r72',history:'hongbin_crm_simple_project_history_r74',notes:'hongbin_crm_quick_notes_r73'};
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const norm=v=>String(v??'').toLocaleLowerCase().trim().replace(/[\s　]+/g,'');
const uniqueId=()=>Date.now()+Math.floor(Math.random()*10000);
const localDate=d=>{const x=d||new Date();return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0')};
const deviceKeys=new Set([...Object.values(KEYS),'hongbin_crm_cards_r70','hongbin_crm_erp_master_before_import_v1']);
let idb,deviceState,draftState,quoteDraftIdentity='',persisting=false;
const IDBnotice=msg=>alert(msg);
try{
 const {openLocalRecords}=await import('./crm-local-records.mjs?v=20261208-idb1');
 idb=openLocalRecords({currentAccount:()=>quoteDraftIdentity||null});
 deviceState=await idb.migrate();
}catch(error){
 const box=document.createElement('p');box.setAttribute('role','alert');
 box.textContent=error?.message==='LEGACY_SOURCE_CHANGED'
  ?'發現舊版分頁仍有本機修改。為避免覆蓋，暫停本機編輯；原資料未清除。請先關閉其他 CRM 分頁，分別保存兩份備份。'
  :'本機資料庫尚未能安全開啟。原有資料未清除，請關閉其他 CRM 頁面後重開。';
 const download=(items,label)=>{
  const blob=new Blob([JSON.stringify({format:'hongbin-crm-simple-localstorage',schema:1,exportedAt:new Date().toISOString(),data:items})],{type:'application/json'});
  const url=URL.createObjectURL(blob),link=document.createElement('a');
  link.href=url;link.download='鴻繽CRM_'+label+'_'+localDate()+'.json';
  document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
 };
 if(idb){
  const recover=document.createElement('button');recover.type='button';recover.textContent='下載新版資料庫備份';
  recover.onclick=async()=>{try{const snapshot=await idb.snapshot();if(!snapshot.revision)throw Error('未找到新版資料');download(snapshot.records,'新版');}catch(e){alert('新版備份未能建立：'+e.message);}};
  box.append(' ',recover);
 }
 const older=document.createElement('button');older.type='button';older.textContent='下載舊版裝置備份';
 older.onclick=()=>{try{const values={};for(const k of deviceKeys){const v=localStorage.getItem(k);if(v!==null)values[k]=v;}download(values,'舊版');}catch(e){alert('舊版備份未能建立：'+e.message);}};
 const shared=document.createElement('a');shared.href='/honbin-crm-auth-test/workspace-v2.html';shared.textContent='開啟雲端共用工作區';
 box.append(' ',older,' ',shared);document.body.prepend(box);return;
}
const raw=k=>deviceKeys.has(k)?(deviceState.records[k]??null):
 k==='honbin-quote-draft-v1:'+quoteDraftIdentity&&quoteDraftIdentity?(draftState?.records[k]??null):localStorage.getItem(k);
const read=(key,fallback)=>{try{const v=JSON.parse(raw(key)||'null');return v??fallback}catch{return fallback}};
async function saveRaw(changes,display=true){
 if(persisting){if(display)IDBnotice('正在儲存先前的操作，請稍後重試。');return false;}
 persisting=true;
 try{
   const saved=await idb.commit({revision:deviceState.revision,changes,deltaOnly:true});
   const records={...deviceState.records};
   for(const [k,raw] of Object.entries(saved.changes)){if(raw===null)delete records[k];else records[k]=raw;}
   deviceState={revision:saved.revision,records};return true;
 }
 catch(e){if(e.message==='LOCAL_REVISION_CONFLICT')try{deviceState=await idb.snapshot();}catch{}
    if(display)IDBnotice('儲存沒有完成。請保留輸入內容；若另一個 CRM 頁面已修改資料，請重新開啟後再編輯。');return false;}
 finally{persisting=false;}
}
const store=(key,data)=>saveRaw({[key]:JSON.stringify(data)});
window.honbinLocalCalendarData={
 read:()=>read(KEYS.crm,{}),
 save:async value=>{if(!await store(KEYS.crm,value))throw Error('CRM_LOCAL_DB_WRITE_NOT_CONFIRMED');}
};
document.dispatchEvent(new Event('honbin-local-calendar-ready'));
let quoteDraftAccountEpoch=0,quoteEditEpoch=0,quoteDraftOwnerEditor=-1,quoteFormalSaving=false;
const quoteDraftQueue=[];let quoteDraftPumping=false;
async function pumpQuoteDraft(){
 if(quoteDraftPumping)return;quoteDraftPumping=true;
 try{while(quoteDraftQueue.length){
  const job=quoteDraftQueue.shift();
  const live=()=>job.accountEpoch===quoteDraftAccountEpoch&&job.account===quoteDraftIdentity&&Boolean(draftState);
  try{
   if(!live())throw Error('DRAFT_ACCOUNT_CHANGED');
   const old=draftState.records[job.key]??null;
   if((job.kind==='autosave'||job.kind==='cleanup')&&old!==null&&quoteDraftOwnerEditor!==job.editor)
     throw Error('DRAFT_OTHER_EDITOR');
   if(old!==job.value){
    const next=await idb.commit({revision:draftState.revision,changes:{[job.key]:job.value},account:job.account});
    if(!live())throw Error('DRAFT_ACCOUNT_CHANGED');
    draftState=next;
   }
   quoteDraftOwnerEditor=job.value===null?-1:job.editor;job.resolve();
  }catch(error){job.reject(error);}
 }}finally{quoteDraftPumping=false;}
}
function changeQuoteDraft(account,key,value,kind='discard'){
 const accountEpoch=quoteDraftAccountEpoch,editor=quoteEditEpoch,last=quoteDraftQueue.at(-1);
 if(kind==='autosave'&&last?.kind==='autosave'&&last.accountEpoch===accountEpoch&&last.editor===editor&&last.key===key){
   last.value=value;return last.promise;
 }
 let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
 quoteDraftQueue.push({account,key,value,kind,accountEpoch,editor,promise,resolve,reject});
 void pumpQuoteDraft();return promise;
}
const getMaster=()=>{const m=read(KEYS.master,{});return {...m,customers:Array.isArray(m.customers)?m.customers:[],products:Array.isArray(m.products)?m.products:[],suppliers:Array.isArray(m.suppliers)?m.suppliers:[]}};
const getCRM=()=>{const d=read(KEYS.crm,{});return {...d,customers:Array.isArray(d.customers)?d.customers:[],projects:Array.isArray(d.projects)?d.projects:[],todos:Array.isArray(d.todos)?d.todos:[]}};
const getQuotes=()=>{const q=read(KEYS.quotes,[]);return Array.isArray(q)?q:[]};
const getNotes=(includeTrash=false)=>{const list=read(KEYS.notes,[]);return Array.isArray(list)?(includeTrash?list:list.filter(n=>!n.deletedAt)):[]};
const getProgress=()=>read(KEYS.progress,{});
const getHist=()=>read(KEYS.history,{});
const shownBusinessFields=new WeakMap();
function setBusinessField(id,raw){
 const input=$(id);if(!input)return;
 const original=String(raw??'').trim(),short=shortBusinessName(original);
 if(original&&short!==original)shownBusinessFields.set(input,{full:original,short});else shownBusinessFields.delete(input);
 input.value=short;
}
const field=id=>{const el=$(id),shown=el&&shownBusinessFields.get(el),value=el?.value.trim()||'';return shown&&value===shown.short?shown.full:value;};
document.addEventListener('input',e=>{const shown=shownBusinessFields.get(e.target);if(shown&&e.target.value!==shown.short)shownBusinessFields.delete(e.target);},true);
let currentTab='cloud',editCustomerName=null,editCustomerCrmId=null,editQuoteId=null,editTodoId=null,editProjectId=null,editSupplierIndex=null,editProductIndex=null,editNoteId=null,creatingNote=false,selectedDate=localDate(),monthDate=new Date(),lastPdfUrl=null,customer360Name=null;
const QUOTE_FIELDS=['qdCustomer','qdContact','qdTel','qdFax','qdNo','qdDate','qdDelivery','qdPayment','qdPlace','qdValid','qdSales','qdSalesTel','qdNotes'];
const defaults={qdDelivery:'有庫存 3 天內交貨，如無庫存需 30 天',qdPayment:'次月60天',qdPlace:'貴公司交貨處或指定交貨處',qdValid:'三十日',qdNotes:'1：以上價格為未稅價。\n2：實際價格以訂單確認為準。\n3：特殊規格或需求，請先行告知。'};
let toastTimer=0;
const importantFeedback=[];
function toast(msg,{important=false,source='local'}={}){
 const text=String(msg??'').trim().slice(0,1500);if(!text)return;
 if(important){
  if(!$('crmFeedbackAlert')){window.alert(text);return;}
  if(!importantFeedback.some(x=>x.text===text&&x.source===source))importantFeedback.push({text,source});
  showImportantFeedback();return;
 }
 const n=$('toast');clearTimeout(toastTimer);n.textContent=text;n.style.display='block';
 toastTimer=setTimeout(()=>{n.style.display='none';n.textContent='';},3500);
}
function showImportantFeedback(){
 const current=importantFeedback[0],panel=$('crmFeedbackAlert');if(!panel)return;
 $('crmFeedbackText').textContent=current?.text||'';panel.hidden=!current;
}
const feedbackConfirm=$('crmFeedbackConfirm');
if(feedbackConfirm)feedbackConfirm.onclick=()=>{importantFeedback.shift();showImportantFeedback();};
window.honbinWorkspaceFeedback=(source,kind,message)=>{
 if(source!==$('cloudWorkspace').contentWindow||!['clear','routine','important'].includes(kind))return false;
 if(kind==='clear'){for(let i=importantFeedback.length-1;i>=0;i--)if(importantFeedback[i].source==='workspace')importantFeedback.splice(i,1);showImportantFeedback();return true;}
 if(currentTab!=='cloud'&&kind==='routine')return true;
 toast(message,{important:kind==='important',source:'workspace'});return true;
};
// Separate, read-only record views with a simple back trail; no persisted navigation state.
let recordView=null,recordTrail=[],editorFromRecord=null,customerDetailEditing=false;
const RECORD_TABS={quote:'quotes',supplier:'suppliers',product:'products',project:'projects',todo:'calendar',note:'notes'};
function updateFloatingBack(){
 $('floatingGoBack').hidden=!(recordView||editorFromRecord||recordTrail.length||
  (currentTab==='customers'&&!$('customer360').hidden)||creatingNote);
}
function readonlyRow(label,value){
 return '<div class="detail-row"><div class="detail-key">'+esc(label)+'</div><div class="detail-value">'+esc(value??'—')+'</div></div>';
}
function readonlySection(title,entries){
 return '<section class="detail-section"><h3>'+esc(title)+'</h3>'+
  (entries.length?entries.join(''):htmlListEmpty('尚無資料'))+'</section>';
}
function listContext(){
 if(recordView)return {mode:'detail',...recordView};
 if(currentTab==='customers'&&!$('customer360').hidden)return {mode:'customer',name:customer360Name,section:$('customer360Content').querySelector('[aria-selected=true]')?.dataset.customerSection,scroll:window.scrollY};
 return {mode:'list',tab:currentTab,scroll:window.scrollY||0};
}
function showRecord(kind,key,push=true){
 const tab=RECORD_TABS[kind];if(!tab)return;
 let name='',body='',record;
 const m=getMaster(),crm=getCRM();
 if(kind==='supplier'){
  record=m.suppliers[Number(key)];if(!record)return;
  name=supplierName(record);
  body=[['供應商名稱',name],['簡稱',record.shortName],['聯絡人',record.contact],['電話',record.tel],['Email',record.email],['地址',record.address],['備註',record.note]].map(([a,b])=>readonlyRow(a,b||'—')).join('');
  const children=m.products.map((p,i)=>({...p,__index:i})).filter(p=>norm(productSupplier(p))===norm(name));
  body+=readonlySection('旗下產品（'+children.length+'）',children.map(p=>'<div class="detail-entry"><strong>'+esc(productName(p))+'</strong>'+
   '<div class="sub">品號：'+esc(productModel(p)||'—')+'　｜　規格：'+esc(p.spec||'—')+'</div>'+
   '<button type="button" class="secondary" data-record-kind="product" data-record-id="'+p.__index+'">查看產品</button></div>'));
 }else if(kind==='product'){
  record=m.products[Number(key)];if(!record)return;
  name=productName(record);
  body=[['產品名稱',name],['品號／型號',productModel(record)],['供應商',shortIdentity('supplier',productSupplier(record))],['規格',record.spec],['單位',record.unit],
    ['使用客戶',shortIdentity('customer',productCustomer(record))],['備註',record.notes||record.note],
    ['資料來源',record.source==='legacy-not-verified'?'舊產品待核對':record.source==='ERP_R2_R23'?'ERP 主資料':record.source||'—']].map(([a,b])=>readonlyRow(a,b||'—')).join('');
  const variants=Array.isArray(record.variants)?record.variants:[];
  if(variants.length)body+=readonlySection('同品號其他規格',variants.map(v=>'<div class="detail-entry">'+
    readonlyRow('名稱',v.name||'—')+readonlyRow('規格',v.spec||'—')+readonlyRow('單位',v.unit||'—')+'</div>'));
  const prices=(Array.isArray(m.customerPrices)?m.customerPrices:[]).filter(x=>
    norm(x.supplierShortName)===norm(record.supplierShortName||m.suppliers.find(t=>norm(supplierName(t))===norm(productSupplier(record)))?.shortName||'')&&
    norm(x.supplierPartNo)===norm(productModel(record)));
  body+=readonlySection('ERP 客戶售價（'+prices.length+'）',prices.map(x=>'<div class="detail-entry"><strong>'+esc(shortIdentity('customer',x.customerName))+'</strong>'+
   readonlyRow('客戶品號',x.customerPartNo||'—')+readonlyRow('售價',formatErpPrice(x.price)+'／'+(x.unit||'單位'))+'</div>'));
 }else if(kind==='project'){
  record=crm.projects.find(p=>String(p.id)===String(key));if(!record)return;
  name=record.name||'未命名專案';const progress=projectProgress(record);
  body=[['專案名稱',name],['客戶',shortIdentity('customer',projectCustomerName(record))],['負責人',record.owner],
    ['階段',record.stage],['目前進度',progress.progress||record.progress],['下次追蹤日期',record.followDate]].map(([a,b])=>readonlyRow(a,b||'—')).join('');
  const history=getHist()[record.id]||[],legacy=progress.note?[{date:'歷史舊註記',note:progress.note,stage:record.stage,progress:progress.progress}]:[];
  body+=readonlySection('歷史追蹤紀錄（'+(history.length+legacy.length)+'）',history.slice().reverse().concat(legacy).map(h=>
   '<div class="detail-entry"><strong>'+esc(readableHistoryTime(h.date))+'</strong><div>'+esc(h.note||'—')+'</div>'+
   '<div class="sub">階段：'+esc(h.stage||'—')+'｜進度：'+esc(h.progress||'—')+'</div></div>'));
 }else if(kind==='todo'){
  record=crm.todos.find(t=>String(t.id)===String(key));if(!record)return;
  name=record.text||'未命名待辦';
  body=[['事項',name],['日期',record.date],['時間',record.time||'未設定時間'],
    ['客戶',shortIdentity('customer',linkedTodoCustomer(record))],['狀態',record.done?'已完成':'待處理'],['備註',record.notes]].map(([a,b])=>readonlyRow(a,b||'—')).join('');
 }else if(kind==='note'){
  record=getNotes().find(n=>String(n.id)===String(key));if(!record)return;
  name=noteHeading(record);
  body=readonlyRow('建立時間',readableHistoryTime(record.createdAt))+
    readonlyRow('修改時間',readableHistoryTime(record.updatedAt||record.createdAt))+
    '<section class="detail-section"><h3>記錄內容</h3><div class="quick-note-body">'+esc(record.content||'')+'</div></section>';
 }else if(kind==='quote'){
  record=getQuotes().find(q=>String(q.id)===String(key));if(!record)return;
  const f=record.fields||{};name='報價單 '+(f.qdNo||'未編號');
  body=[['報價編號',f.qdNo],['日期',f.qdDate],['客戶',shortIdentity('customer',f.qdCustomer)],['聯絡人',f.qdContact],
    ['電話',f.qdTel],['傳真',f.qdFax],['交貨時間',f.qdDelivery],['付款條件',f.qdPayment],
    ['交貨地點',f.qdPlace],['有效期限',f.qdValid],['業務代表',f.qdSales],['業務電話',f.qdSalesTel],
    ['備註',f.qdNotes]].map(([a,b])=>readonlyRow(a,b||'—')).join('');
  const items=Array.isArray(record.items)?record.items:[];
  body+=readonlySection('報價明細（'+items.length+'）',items.map(i=>'<div class="detail-entry"><strong>'+esc(i.name||'未命名產品')+'</strong>'+
   readonlyRow('品號',i.model||'—')+readonlyRow('規格',i.spec||'—')+readonlyRow('單價',quotePriceLabel(i)||'—')+
   readonlyRow('數量',i.qty??'—')+readonlyRow('最低訂購量',i.moq||'—')+'</div>'));
 }
 if(push){recordTrail.push(listContext());rememberQuick(kind,key,record);}
 recordView={kind,key:String(key)};editorFromRecord=null;currentTab=tab;
 const tools=$('recordQuickOperations');tools.replaceChildren();tools.hidden=kind!=='product';
 if(kind==='product')for(const [k,label] of [['note','＋記事'],['order','＋訂貨'],['quote','＋報價']]){
  const btn=document.createElement('button');btn.type='button';btn.className='secondary';btn.textContent=label;
  btn.onclick=()=>startQuick(k,{product:record,customer:record.customerName||''});tools.append(btn);
 }
 document.querySelectorAll('.panel').forEach(p=>{p.hidden=true;p.classList.remove('is-editing')});stopCloudSize();
 document.querySelectorAll('[data-tab]').forEach(b=>{b.classList.toggle('active',b.dataset.tab===tab);b.setAttribute('aria-selected',String(b.dataset.tab===tab))});
 $('recordDetailTitle').textContent=name;
 $('recordDetailBody').innerHTML=body;
 $('recordDetailDelete').hidden=kind!=='note';
 $('recordDetailCopyQuote').hidden=kind!=='quote';
 $('recordDetail').hidden=false;
 window.scrollTo({top:0,behavior:'instant'});updateFloatingBack();
}
function editCurrentRecord(){
 if(!recordView)return;
 const state=recordView,tab=RECORD_TABS[state.kind],panel=$('panel-'+tab);
 editorFromRecord={...state};recordView=null;$('recordDetail').hidden=true;
 document.querySelectorAll('.panel').forEach(p=>p.hidden=p!==panel);
 panel.classList.add('is-editing');
 if(state.kind==='quote')editQuote(state.key);
 else if(state.kind==='supplier')editSupplier(state.key);
 else if(state.kind==='product')editProduct(state.key);
 else if(state.kind==='project')editProject(state.key);
 else if(state.kind==='todo')editTodo(state.key);
 else if(state.kind==='note')editNote(state.key);
 const editor=$(state.kind+'Editor');
 if(editor){editor.hidden=false;editor.scrollIntoView({block:'start',behavior:'instant'})}
 updateFloatingBack();
}
function finishRecordEdit(savedId){
 if(!editorFromRecord)return;
 const previous=editorFromRecord;editorFromRecord=null;
 $('panel-'+RECORD_TABS[previous.kind]).classList.remove('is-editing');
 const editor=$(previous.kind+'Editor');if(editor)editor.hidden=true;
 showRecord(previous.kind,savedId??previous.key,false);
}
function goBackView(){
 if(creatingNote){creatingNote=false;editNoteId=null;$('noteEditor').hidden=true;$('panel-notes').classList.remove('is-editing');updateFloatingBack();window.scrollTo({top:0,behavior:'instant'});return}
 if(customerDetailEditing){customerDetailEditing=false;$('customerEditor').hidden=true;$('panel-customers').classList.remove('is-editing');if(customer360Name)showCustomer360(customer360Name);updateFloatingBack();return}
 if(editorFromRecord){finishRecordEdit();return}
 const prior=recordTrail.pop();
 if(prior?.mode==='detail'){showRecord(prior.kind,prior.key,false);return}
 if(prior?.mode==='customer'){const remaining=recordTrail.slice();openTab('customers');recordTrail=remaining;showCustomer360(prior.name,prior.section);window.scrollTo({top:prior.scroll||0,behavior:'instant'});updateFloatingBack();return}
 if(prior?.mode==='list'){const remaining=recordTrail.slice();openTab(prior.tab);recordTrail=remaining;window.scrollTo({top:prior.scroll||0,behavior:'instant'});updateFloatingBack();return}
 if(currentTab==='customers'&&!$('customer360').hidden){openTab('customers');return}
 if(recordView){openTab(RECORD_TABS[recordView.kind]);return}
 updateFloatingBack();
}

function openTab(tab,{localPrivate=false,backupTools=false,privateBackup=false}={}){if(currentTab==='quotes'&&tab!=='quotes')saveQuoteLocalDraft();privateNoteHostMode=tab==='cloud'&&localPrivate;backupHostMode=tab==='cloud'&&backupTools;privateBackupMode=backupHostMode&&privateBackup;recordView=null;recordTrail=[];editorFromRecord=null;customerDetailEditing=false;creatingNote=false;$('noteEditor').hidden=true;$('recordDetail').hidden=true;$('floatingGoBack').hidden=true;document.querySelectorAll('.panel').forEach(p=>p.classList.remove('is-editing'));if(!['home','search','quotes','customers','calendar','projects','suppliers','products','notes','cloud','backup','settings'].includes(tab))tab='quotes';currentTab=tab;document.querySelectorAll('[data-tab]').forEach(b=>{b.classList.toggle('active',b.dataset.tab===tab);b.setAttribute('aria-selected',String(b.dataset.tab===tab))});document.querySelectorAll('.panel').forEach(p=>p.hidden=p.id!=='panel-'+tab);if(tab!=='cloud')stopCloudSize();if(tab==='home')requestHomeSummary();if(tab==='quotes')renderQuotes();if(tab==='customers'){ $('customerListCard').hidden=false; $('customer360').hidden=true; customer360Name=null; renderCustomers() }if(tab==='calendar')renderCalendar();if(tab==='projects')renderProjects();if(tab==='suppliers')renderSuppliers();if(tab==='products')renderProducts();if(tab==='notes')renderNotes();if(tab==='cloud'){const frame=$('cloudWorkspace');if(!frame.getAttribute('src'))frame.src=frame.dataset.src;else observeCloudSize();syncPrivateNoteHost();}if(tab==='backup')renderStorage();if(tab==='settings')$('calendarExportSelectedDate').textContent='目前選定日期：'+selectedDate+'（可在待辦日曆切換）';window.scrollTo({top:0,behavior:'instant'});updateFloatingBack();updateBackToTop()}
function customerEntries(){const m=getMaster().customers,c=getCRM().customers,map=new Map(),legacyIds=new Map();c.forEach(x=>{const k=norm(x.name);if(k&&!legacyIds.has(k))legacyIds.set(k,x.id)});m.forEach(x=>{const key=norm(x.name);if(key)map.set(key,{...x,legacyId:legacyIds.get(key)})});c.forEach(x=>{const key=norm(x.name);if(key&&!map.has(key))map.set(key,{name:x.name,legacyId:x.id})});return [...map.values()].sort((a,b)=>String(a.name).localeCompare(String(b.name),'zh-Hant'))}
function datalist(id,values){const n=$(id);if(!n)return;n.replaceChildren(...[...new Set(values.filter(Boolean).map(x=>String(x).trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-Hant')).map(s=>{const o=document.createElement('option');o.value=s;return o}))}
function fillCustomerNames(){
 datalist('customerNames',customerEntries().map(x=>x.name));
 datalist('supplierNames',supplierEntries().map(x=>supplierName(x)));
 datalist('productNames',productEntries().map(x=>productName(x)));
 datalist('productModels',productEntries().map(x=>productModel(x)));
}
function customerByName(name){
 const k=norm(name),rows=customerEntries(),exact=rows.find(c=>norm(c.name)===k);
 if(exact||!k)return exact;
 const same=rows.filter(c=>norm(shortBusinessName(c.name))===k);
 return same.length===1?same[0]:undefined;
}
function customerId(name){return getCRM().customers.find(c=>norm(c.name)===norm(name))?.id??null}
function htmlListEmpty(label){return '<div class="muted">'+esc(label)+'</div>'}
function customerInfo(c){return [c.contact,c.mobile,c.tel,c.address].filter(Boolean).join(' ｜ ')}
// ── Customer ──
let customerPage=0,customerListMemo=null;
const customerPageSize=40;
function renderCustomers(){
 const master=raw(KEYS.master),crm=raw(KEYS.crm);
 if(!customerListMemo||customerListMemo.master!==master||customerListMemo.crm!==crm){
  fillCustomerNames();customerListMemo={master,crm,rows:customerEntries().map(c=>({
   name:String(c.name||''),summary:[c.contact,c.mobile||c.tel].filter(Boolean).join('｜'),
   terms:norm([c.name,c.shortName,c.alias,c.abbreviation,c.contact,c.tel,c.mobile,c.address,c.taxId].join(' '))
  }))};
 }
 const q=norm(field('customerSearch')),all=q?customerListMemo.rows.filter(c=>c.terms.includes(q)):customerListMemo.rows;
 const last=Math.max(0,Math.ceil(all.length/customerPageSize)-1);
 customerPage=Math.min(last,Math.max(0,customerPage));
 const rows=all.slice(customerPage*customerPageSize,(customerPage+1)*customerPageSize);
 $('customerList').innerHTML=rows.length?rows.map(c=>'<button type="button" class="customer-row" aria-label="'+esc(c.name)+'｜客戶完整資料" data-customer="'+esc(c.name)+'"><strong>'+esc(c.name)+'</strong>'+(c.summary?'<small>'+esc(c.summary)+'</small>':'')+'<b aria-hidden="true">›</b></button>').join(''):htmlListEmpty('目前沒有符合的客戶');
 $('customerPagination').hidden=last===0;
 $('previousCustomers').disabled=customerPage===0;$('nextCustomers').disabled=customerPage>=last;
 $('customerPageCount').textContent=all.length?'第 '+(customerPage+1)+' / '+(last+1)+' 頁｜'+all.length+' 筆':'';
}
function stepCustomerPage(delta){
 customerPage+=delta;renderCustomers();$('customerListCard').scrollIntoView({block:'start'});
}

function editCustomer(name){editCustomerName=name||null;const c=customerByName(name)||{};editCustomerCrmId=c.legacyId??null;const map={cuName:'name',cuTax:'taxId',cuContact:'contact',cuMobile:'mobile',cuTel:'tel',cuFax:'fax',cuAddress:'address',cuEmail:'email'};for(const [id,key] of Object.entries(map))$(id).value=c[key]||'';$('customerEditorTitle').textContent=name?'編輯客戶':'新增客戶';if(name&&!$('customer360').hidden){customerDetailEditing=true;$('customer360').hidden=true;$('panel-customers').classList.add('is-editing')} $('customerEditor').hidden=false;$('customerEditor').scrollIntoView({block:'start',behavior:'smooth'})}
async function saveCustomer(){const name=field('cuName'),m=getMaster(),crm=getCRM();if(!name){alert('請填寫公司名稱');return}
 const collision=customerEntries().some(c=>norm(c.name)===norm(name)&&norm(c.name)!==norm(editCustomerName));if(collision){alert('此客戶已存在，請直接編輯原有資料');return}
 if(editCustomerName&&norm(editCustomerName)!==norm(name)&&!confirm('更改公司名稱不會修改歷史報價上的公司名稱。確定繼續？'))return;
 const values={name,taxId:field('cuTax'),contact:field('cuContact'),mobile:field('cuMobile'),tel:field('cuTel'),fax:field('cuFax'),address:field('cuAddress'),email:field('cuEmail')};
 const mi=m.customers.findIndex(c=>norm(c.name)===norm(editCustomerName||name));if(mi>=0)m.customers[mi]={...m.customers[mi],...values};else m.customers.push(values);
 const ci=crm.customers.findIndex(c=>(editCustomerCrmId!=null&&String(c.id)===String(editCustomerCrmId))||norm(c.name)===norm(editCustomerName||name));if(ci>=0)crm.customers[ci]={...crm.customers[ci],name};else crm.customers.push({id:uniqueId(),name});
 if(!await saveRaw({[KEYS.master]:JSON.stringify(m),[KEYS.crm]:JSON.stringify(crm)}))return;
 const wasViewingDetail=!$('customer360').hidden;editCustomerName=null;editCustomerCrmId=null;$('customerEditor').hidden=true;renderCustomers();if(wasViewingDetail||customerDetailEditing){ customerDetailEditing=false;$('panel-customers').classList.remove('is-editing');showCustomer360(name);updateFloatingBack() }toast('客戶資料已儲存')}
// Local unsent drafts are distinct from formal R73 records and isolated by the
// actor verified on the CRM iframe. Unverified devices can still use the old
// quote workflow; they do not gain access to a retained draft.
let quoteEditorIdentity='',quoteEditorDirty=false,quoteDraftInUse=false,quoteEditBaseline=null;
const quoteUid=/^[A-Za-z0-9_-]{1,150}$/;
const quoteDraftKey=()=>quoteDraftIdentity?'honbin-quote-draft-v1:'+quoteDraftIdentity:null;
function quoteDraft(){
 const key=quoteDraftKey(),value=key&&read(key,null);
 return value&&value.uid===quoteDraftIdentity&&value.data?.fields&&Array.isArray(value.data?.items)?value:null;
}
function renderQuoteDraftButtons(){
 const has=!!quoteDraft();$('resumeQuoteLocalDraft').hidden=!has;$('discardQuoteLocalDraft').hidden=!has;
}
async function saveQuoteLocalDraft(){
 if(!quoteEditorDirty||$('quoteEditor').hidden||currentTab!=='quotes')return;
 const key=quoteDraftKey(),status=$('quoteLocalDraftStatus'),account=quoteDraftIdentity,epoch=quoteDraftAccountEpoch,editor=quoteEditEpoch;
 const stillEditing=()=>epoch===quoteDraftAccountEpoch&&editor===quoteEditEpoch&&account===quoteDraftIdentity;
 if(!key||quoteEditorIdentity!==quoteDraftIdentity){status.textContent='帳號未核對，草稿暫留這個畫面；正式報價仍可照原方式儲存。';return;}
 if(!quoteDraftInUse&&quoteDraft()){status.textContent='已有另一份本機草稿，這次未覆蓋。請先恢復或捨棄舊草稿。';return;}
 const value={uid:quoteDraftIdentity,sourceId:editQuoteId,baseline:quoteEditBaseline,data:quoteData()};
 try{
  const raw=JSON.stringify(value);
  if(raw.length>150000)throw Error('DRAFT_LIMIT');
  await changeQuoteDraft(account,key,raw,'autosave');if(!stillEditing())return;quoteDraftInUse=true;status.textContent='未儲存的報價已留在本機，不是正式報價。';
 }catch(error){if(!stillEditing())return;status.textContent=error.message==='DRAFT_OTHER_EDITOR'?'已有另一份本機草稿，這次未覆蓋。':'草稿未能存入本機，請先保留畫面。';}
 renderQuoteDraftButtons();
}
function resumeQuoteLocalDraft(){
 const saved=quoteDraft();if(!saved)return;
 const source=saved.sourceId===null?null:getQuotes().find(q=>String(q.id)===String(saved.sourceId));
 if(saved.sourceId!==null&&(!source||JSON.stringify(source)!==saved.baseline)){toast('原報價已變動。保留草稿，不會覆蓋新版本。',{important:true});return;}
 editQuote(saved.sourceId);
 for(const field of QUOTE_FIELDS)if(typeof saved.data.fields[field]==='string'){if(field==='qdCustomer')setBusinessField(field,saved.data.fields[field]);else $(field).value=saved.data.fields[field];}
 $('quoteItems').replaceChildren();(saved.data.items.length?saved.data.items:[{}]).slice(0,300).forEach(addItem);
 quoteEditorDirty=true;quoteDraftInUse=true;quoteDraftOwnerEditor=quoteEditEpoch;
 $('quoteLocalDraftStatus').textContent='已恢復本機草稿；正式報價未變更。';
}
async function discardQuoteLocalDraft(){
 const key=quoteDraftKey();if(!key)return false;
 try{await changeQuoteDraft(quoteDraftIdentity,key,null);renderQuoteDraftButtons();return true}catch{return false;}
}
// ── Formal quotations (compatible with R73 snapshots) ──
function nextQuoteNo(){const prefix='Q'+localDate().replaceAll('-','')+'-';const used=new Set(getQuotes().map(x=>norm(x.fields?.qdNo)));for(let i=1;i<=9999;i++){const v=prefix+String(i).padStart(3,'0');if(!used.has(norm(v)))return v}return prefix+String(uniqueId())}
function renderQuotes(){renderQuoteDraftButtons();const q=norm(field('quoteSearch'));const rows=getQuotes().filter(x=>!q||norm([x.fields?.qdNo,x.fields?.qdCustomer,shortIdentity('customer',x.fields?.qdCustomer),x.fields?.qdDate].join(' ')).includes(q)).slice().reverse();const counts=new Map();getQuotes().forEach(x=>{const n=norm(x.fields?.qdNo);if(n)counts.set(n,(counts.get(n)||0)+1)});
 $('quoteList').innerHTML=rows.length?rows.map(x=>{const f=x.fields||{};return '<div class="listItem"><div class="listTitle">'+esc(f.qdNo||'無編號')+'</div><div class="sub">'+esc(shortIdentity('customer',f.qdCustomer)||'未指定客戶')+'　｜　'+esc(f.qdDate||'未設定日期')+'</div>'+(counts.get(norm(f.qdNo))>1?'<div class="warn">舊資料報價編號重複，保留原始紀錄 ID：'+esc(x.id)+'</div>':'')+'<div class="actions"><button type="button" data-quote="'+esc(x.id)+'" class="secondary">查看資料</button></div></div>'}).join(''):htmlListEmpty('尚無符合的正式報價');}
function quotePriceLabel(item){
 return window.honbinQuotePriceLabel?.(item)??String(item.price??'');
}
function addItem(x={}){const node=document.createElement('div');node.className='items';node.innerHTML='<div class="grid"><div><label>品名</label><input class="it-name"></div><div><label>型號</label><input class="it-model"></div><div><label>單價<wbr><span style="white-space:nowrap">（未稅）</span></label><input class="it-price" inputmode="decimal" type="number" min="0" step="any"></div><div><label>計價單位</label><input class="it-unit" placeholder="例：捲、公斤"></div><div><label>數量</label><input class="it-qty" inputmode="decimal" type="number" min="0.01" step="any" value="1"></div><div><label>最低訂購量 MOQ</label><input class="it-moq"></div><div><label>規格</label><input class="it-spec"></div></div><div class="actions"><button type="button" class="weak removeItem">移除此品項</button></div>';const v={name:x.name||'',model:x.model||'',spec:x.spec||'',qty:x.qty??1,price:x.price??'',unit:x.unit??'',moq:x.moq||''};Object.entries(v).forEach(([key,val])=>node.querySelector('.it-'+key).value=val);node.querySelector('.removeItem').onclick=()=>{if($('quoteItems').children.length<=1){alert('至少保留一個品項');return}node.remove();quoteEditorDirty=true;saveQuoteLocalDraft()};$('quoteItems').appendChild(node)}
function collectItems(){return [...$('quoteItems').children].map(el=>({name:el.querySelector('.it-name').value.trim(),model:el.querySelector('.it-model').value.trim(),spec:el.querySelector('.it-spec').value.trim(),qty:Number(el.querySelector('.it-qty').value||1),price:el.querySelector('.it-price').value.trim(),unit:el.querySelector('.it-unit').value.trim(),moq:el.querySelector('.it-moq').value.trim()}))}
function editQuote(id){++quoteEditEpoch;quoteEditorDirty=false;quoteDraftInUse=false;quoteEditorIdentity=quoteDraftIdentity;$('quoteLocalDraftStatus').textContent='';const found=id==null?null:getQuotes().find(x=>String(x.id)===String(id));editQuoteId=found?.id??null;quoteEditBaseline=found?JSON.stringify(found):null;QUOTE_FIELDS.forEach(k=>{const v=found?.fields?.[k]??defaults[k]??'';if(k==='qdCustomer')setBusinessField(k,v);else $(k).value=v;});if(!found){$('qdNo').value=nextQuoteNo();$('qdDate').value=localDate();$('qdCustomer').value='';}
 $('quoteItems').replaceChildren();(found?.items?.length?found.items:[{}]).forEach(addItem);$('quoteEditorTitle').textContent=found?'編輯正式報價':'新增正式報價';$('quoteAdvanced').open=false;$('quickQuoteBack').hidden=false;$('quoteEditor').hidden=false;$('quotePreview').hidden=true;$('quoteEditor').scrollIntoView({block:'start',behavior:'smooth'})}
function copyViewedQuote(){
 if(recordView?.kind!=='quote')return;
 const source=getQuotes().find(q=>String(q.id)===recordView.key);
 if(!source)return;
 openTab('quotes');editQuote(null);
 for(const field of QUOTE_FIELDS)if(!['qdNo','qdDate'].includes(field)&&Object.hasOwn(source.fields||{},field)){if(field==='qdCustomer')setBusinessField(field,source.fields[field]);else $(field).value=source.fields[field]??'';}
 $('quoteItems').replaceChildren();(source.items?.length?source.items:[{}]).forEach(addItem);
 $('quoteEditorTitle').textContent='複製為新報價草稿';quoteEditorDirty=true;saveQuoteLocalDraft();toast('已複製品項與條件，編號及日期已更新，尚未儲存。');
}
function quoteData(){const fields={};QUOTE_FIELDS.forEach(k=>fields[k]=field(k));return {fields,items:collectItems()}}
function validateQuote(x){if(!x.fields.qdCustomer){alert('請輸入報價客戶');return false}if(!x.fields.qdNo){alert('請輸入報價編號');return false}if(!x.items.some(i=>i.name)){alert('請至少輸入一個品項');return false}if(x.items.some(i=>!Number.isFinite(i.qty)||i.qty<=0||!Number.isFinite(Number(i.price||0))||Number(i.price||0)<0)){alert('數量需大於 0，單價不可為負數');return false}return true}
async function saveQuote(){if(quoteFormalSaving)return;const data=quoteData();if(!validateQuote(data))return;const list=getQuotes(),i=list.findIndex(x=>editQuoteId!=null&&String(x.id)===String(editQuoteId));const duplicate=list.some((x,j)=>j!==i&&norm(x.fields?.qdNo)===norm(data.fields.qdNo));if(duplicate&&(i<0||norm(list[i]?.fields?.qdNo)!==norm(data.fields.qdNo))){alert('報價編號已存在。為保護舊資料，請使用不同編號。');return}
 const existing=i>=0?list[i]:null;if(editQuoteId!=null&&(!existing||JSON.stringify(existing)!==quoteEditBaseline)){toast('正式報價已變動，未覆蓋；請重新開啟。',{important:true});return;}const next={...(existing||{}),id:existing?.id??uniqueId(),fields:data.fields,items:data.items};if(i>=0)list[i]=next;else list.unshift(next);const editor=quoteEditEpoch,epoch=quoteDraftAccountEpoch,account=quoteDraftIdentity,key=quoteDraftKey(),panel=$('quoteEditor');
 quoteFormalSaving=true;panel.inert=true;
 try{
 if(!await store(KEYS.quotes,list))return;
 if(editor!==quoteEditEpoch||epoch!==quoteDraftAccountEpoch)return;
 editQuoteId=next.id;quoteEditBaseline=JSON.stringify(next);
 if(key&&quoteEditorIdentity===account)try{await changeQuoteDraft(account,key,null,'cleanup');}catch{}
 if(editor!==quoteEditEpoch||epoch!==quoteDraftAccountEpoch)return;
 quoteEditorDirty=false;$('quoteLocalDraftStatus').textContent='';renderQuotes();toast('正式報價已儲存');if(quickSession?.kind==='quote'){finishQuick();return;}if(editorFromRecord?.kind==='quote')finishRecordEdit(next.id)
 }finally{quoteFormalSaving=false;panel.inert=false;}
}
/* R73 confirmed paper markup; originally in rollback branch (five columns, unchanged business wording). */
const LEGACY_QUOTE_PAPER="<div class=\"quote-paper\" >\n      <div class=\"q-letterhead\"><img class=\"q-letterhead-img\" src=\"quote-letterhead-20261112-v3.png\" alt=\"鴻繽科技原始公司報價抬頭\"></div>\n      <div class=\"q-title\">報價單</div>\n      <div class=\"q-party\">\n        <div><div class=\"q-party-row\"><span class=\"q-party-label\">Messers.</span><b id=\"qpCustomer\"></b></div><div class=\"q-party-row\"><span></span><span>TEL： <span id=\"qpTel\"></span></span></div><div class=\"q-party-row\"><span></span><span>FAX： <span id=\"qpFax\"></span></span></div></div>\n        <div><div>NO： <span id=\"qpNo\"></span></div><div>DATE： <span id=\"qpDate\"></span></div><div>聯絡人： <span id=\"qpContact\"></span></div></div>\n      </div>\n      <table class=\"q-table\"><thead><tr><th>品名</th><th>品號</th><th>規格</th><th>單價 (NT)</th><th>MOQ</th></tr></thead><tbody id=\"qpItems\"></tbody></table>\n      <div class=\"q-terms\">交貨日期：<span id=\"qpDelivery\"></span><br>付款條件：<span id=\"qpPayment\"></span><br>交貨地點：<span id=\"qpPlace\"></span><br>有效期限：<span id=\"qpValid\"></span><br>單筆交易未滿伍仟元整需自行負擔運費<br>報價單價格不含 5% 營業稅</div>\n      <div class=\"q-notes\">備　註：<br><span id=\"qpNotes\"></span></div>\n      <div class=\"q-sales\">業務代表：　<span id=\"qpSales\"></span> <span id=\"qpSalesTel\"></span></div>\n    </div>";
function quoteSheets(data){
 const f=data.fields||{},raw=Array.isArray(data.items)?data.items:[],all=raw.length?raw:[{}],pages=[];
 for(let i=0;i<all.length;i+=4)pages.push(all.slice(i,i+4));
 const binding={qpCustomer:f.qdCustomer,qpContact:f.qdContact,qpTel:f.qdTel,qpFax:f.qdFax,qpNo:f.qdNo,qpDate:(f.qdDate||'').replaceAll('-','/'),qpDelivery:f.qdDelivery,qpPayment:f.qdPayment,qpPlace:f.qdPlace,qpValid:f.qdValid,qpSales:f.qdSales,qpSalesTel:f.qdSalesTel,qpNotes:f.qdNotes};
 return pages.map((subset,idx)=>{
   // Print the saved MOQ beside the unit price.
   const rows=subset.map(x=>'<tr><td>'+esc(x.name)+'</td><td>'+esc(x.model)+'</td><td>'+esc(x.spec)+'</td><td>'+esc(quotePriceLabel(x))+'</td><td>'+esc(x.moq??'')+'</td></tr>');
   while(rows.length<4)rows.push('<tr><td>　</td><td></td><td></td><td></td><td></td></tr>');
   const page=LEGACY_QUOTE_PAPER.replace('class="quote-paper"','class="sheet quote-paper legacy-quote"')
     .replace('<tbody id="qpItems"></tbody>','<tbody>'+rows.join('')+'</tbody>')
     .replace(/<(b|span) id="([^"]+)"><\/\1>/g,(_,tag,id)=>'<'+tag+'>'+esc(binding[id]||'')+'</'+tag+'>')
     .trim();
   return '<div class="legacy-sheet-shell">'+page+'</div>';
 }).join('');
}
function fitLegacyQuotePreview(){
 document.querySelectorAll('#quotePreviewPages .legacy-sheet-shell').forEach(shell=>{
  const paper=shell.querySelector('.legacy-quote');if(!paper)return;
  const available=shell.clientWidth||300,scale=Math.min(1,available/794);
  paper.style.position='absolute';
  paper.style.top='0';
  paper.style.left=Math.max(0,(available-794*scale)/2)+'px';
  paper.style.transformOrigin='top left';
  paper.style.transform='scale('+scale+')';
  shell.style.height=Math.ceil(Math.max(paper.scrollHeight,1123)*scale)+'px';
 });
}
function previewQuote(){
 const data=quoteData();if(!validateQuote(data))return false;
 const pages=quoteSheets(data);
 $('quotePreviewPages').innerHTML=pages;
 $('printRoot').innerHTML=pages;
 $('quotePreview').hidden=false;
 requestAnimationFrame(fitLegacyQuotePreview);
 $('quotePreviewPages').querySelectorAll('img').forEach(img=>img.addEventListener('load',fitLegacyQuotePreview,{once:true}));
 $('quotePreview').scrollIntoView({block:'start',behavior:'smooth'});return true
}
function printQuote(){if(previewQuote())return pdfQuote('print')}
async function loadScript(url,isReady){if(isReady())return;await new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=url;s.onload=resolve;s.onerror=()=>reject(new Error('PDF 元件載入失敗，請使用列印／儲存 PDF'));document.head.appendChild(s)})}
async function pdfQuote(mode='download'){
 const data=quoteData();if(!validateQuote(data))return;
 const isPrint=mode==='print',btn=$(isPrint?'printQuote':'exportPdf'),otherBtn=$(isPrint?'exportPdf':'printQuote');if(btn.disabled||otherBtn.disabled)return;
 const msg=$(isPrint?'printNotice':'pdfNotice');btn.disabled=true;otherBtn.disabled=true;btn.textContent=isPrint?'正在準備列印…':'正在產生 PDF…';msg.textContent=isPrint?'正在準備無網頁頁尾的 PDF，請稍候……':'正在產生 PDF，請稍候……';
 try{
  // 下載不必先開啟預覽，也不會另開 PDF 視窗。
  $('printRoot').innerHTML=quoteSheets(data);
  await loadScript('https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js',()=>!!window.PDFLib);
   await loadScript('https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js',()=>!!window.fontkit);
   if(typeof window.honbinVectorQuotePdf!=='function')throw Error('向量 PDF 產生器尚未載入，請重新整理 CRM');
   const blob=await window.honbinVectorQuotePdf(data);
   const safeNo=String(data.fields.qdNo||'未編號').replace(/[\\/:*?"<>|\u0000-\u001f]/g,'-').trim();
  const filename='報價單_'+safeNo+'.pdf';
  // iPhone Safari：優先一次叫出原生分享選單，讓使用者選「儲存到檔案」。
  // 若瀏覽器因為 PDF 非同步生成而失去 user activation，會自動改用下載，
  // 不顯示第二個小字連結，也不使用 target=_blank。
  if(typeof navigator.share==='function'&&typeof File==='function'){
   const file=new File([blob],filename,{type:'application/pdf'});
   let canShare=true;
   try{if(typeof navigator.canShare==='function')canShare=navigator.canShare({files:[file]})}catch{canShare=false}
   if(canShare){
    try{
     await navigator.share({files:[file],title:filename});
     msg.textContent=isPrint?'已開啟 PDF 分享選單，請選「列印」；不會加入 Safari 網址及日期頁尾。':'已交給分享選單處理，若要儲存請選「儲存到檔案」。';
     return;
    }catch(e){
     if(e?.name==='AbortError'){msg.textContent='已取消 PDF 分享。';return}
     // iPhone 部分情況可能拒絕非同步完成後的 share，改用立即下載。
    }
   }
  }
  downloadBlob(blob,filename);
  msg.textContent=isPrint?'已下載不含 Safari 頁尾的 PDF，請從「檔案」App 開啟後選「列印」。':'已啟動 PDF 下載，請查看 Safari 的下載項目或「檔案」App。';
 }catch(e){
  msg.textContent='PDF 產生失敗：'+String(e.message||e)+'。請稍後重試。';
 }finally{btn.disabled=false;otherBtn.disabled=false;btn.textContent=isPrint?'列印／儲存 PDF':'下載 PDF'}
}
// ── Calendar ──
function todoItems(){return getCRM().todos}
function renderCalendar(){const year=monthDate.getFullYear(),month=monthDate.getMonth();$('calTitle').textContent=year+' 年 '+(month+1)+' 月';$('calendarYear').value=String(year);$('calendarMonth').value=String(month+1);const cal=$('calendarGrid');cal.replaceChildren();'日一二三四五六'.split('').forEach(d=>{const n=document.createElement('div');n.className='weekday';n.textContent=d;cal.appendChild(n)});const first=new Date(year,month,1).getDay(),count=new Date(year,month+1,0).getDate(),items=todoItems();
 for(let i=0;i<first;i++){const n=document.createElement('div');n.className='day empty';cal.appendChild(n)}
 for(let d=1;d<=count;d++){const date=localDate(new Date(year,month,d));const n=document.createElement('button');n.type='button';n.className='day'+(date===localDate()?' today':'')+(items.some(t=>t.date===date)?' dot':'')+(date===selectedDate?' chosen':'');n.textContent=String(d);n.setAttribute('aria-label',date+' 待辦事項');n.setAttribute('aria-pressed',String(date===selectedDate));n.onclick=()=>{selectedDate=date;renderCalendar()};cal.appendChild(n)}renderTodos()}
function renderTodos(){
 const all=todoItems(),day=all.filter(t=>t.date===selectedDate).sort((a,b)=>(a.time||'99:99').localeCompare(b.time||'99:99')),undated=all.filter(t=>!String(t.date||'').trim());
 $('selectedDayTitle').textContent=selectedDate+' 的待辦（'+day.length+'）';
 const item=t=>'<div class="listItem task '+(t.done?'done':'')+'"><div class="taskCheck"><span class="todo-task-main"><span class="todo-time'+(t.time?'':' unscheduled')+'">'+(t.time?'時間：'+esc(t.time):'未設定時間')+'</span><button type="button" class="listTitle record-title-link" data-todo="'+esc(t.id)+'">'+esc(t.text||'未命名待辦')+'</button></span><span class="pill">'+(t.done?'已完成':'待處理')+'</span></div>'+(linkedTodoCustomer(t)?'<div class="sub">客戶：'+esc(shortIdentity('customer',linkedTodoCustomer(t)))+'</div>':'')+(t.notes?'<div class="sub">'+esc(t.notes)+'</div>':'')+'<div class="actions"><button type="button" class="secondary" data-todo="'+esc(t.id)+'">查看</button></div></div>';
 $('todoList').innerHTML=(day.length?day.map(item).join(''):htmlListEmpty('當天沒有待辦'))+(undated.length?'<h3>尚未安排日期的待辦（'+undated.length+'）</h3><div class="muted">舊版未填日期的待辦仍保留，可按修改安排日期。</div>'+undated.map(item).join(''):'');
}
function editTodo(id){const t=id==null?null:todoItems().find(x=>String(x.id)===String(id));editTodoId=t?.id??null;$('tDate').value=t?.date||selectedDate;$('tTime').value=t?.time||'';setBusinessField('tCustomer',t?linkedTodoCustomer(t):'');$('tText').value=t?.text||'';$('tNotes').value=t?.notes||'';$('tDone').checked=!!t?.done;$('panel-calendar').classList.add('is-editing');$('todoEditor').hidden=false;$('todoEditor').scrollIntoView({behavior:'smooth',block:'start'})}
async function saveTodo(){const text=field('tText'),date=field('tDate');if(!text||!date){alert('請輸入待辦日期與內容');return}const d=getCRM(),i=d.todos.findIndex(x=>editTodoId!=null&&String(x.id)===String(editTodoId)),old=i>=0?d.todos[i]:null,next={...(old||{}),id:old?.id??uniqueId(),text,date,time:field('tTime'),customerName:field('tCustomer'),customerId:field('tCustomer')?customerId(field('tCustomer')):null,notes:field('tNotes'),done:$('tDone').checked};if(i>=0)d.todos[i]=next;else d.todos.unshift(next);if(!await store(KEYS.crm,d))return;selectedDate=date;monthDate=new Date(date+'T12:00:00');$('todoEditor').hidden=true;$('panel-calendar').classList.remove('is-editing');renderCalendar();toast('待辦已儲存');if(editorFromRecord?.kind==='todo')finishRecordEdit(next.id)}
async function toggleTodo(id,checked){const d=getCRM(),t=d.todos.find(x=>String(x.id)===String(id));if(!t)return;t.done=checked;if(await store(KEYS.crm,d))renderCalendar()}
// ── Project ──
const STAGES=['進行中','已成交','暫停','結案','取消'],PROGRESS=['','初步接洽','需求確認','送樣中','客戶測試中','報價中','待客戶確認','待採購確認','成交準備'];
function projectProgress(p){const prog=getProgress();return prog[p.id]||prog[p.name]||{}}
function projectCustomerName(p){return p.customerName||getCRM().customers.find(c=>p.customerId!=null&&String(c.id)===String(p.customerId))?.name||''}
function renderProjects(){const q=norm(field('projectSearch'));const list=getCRM().projects.filter(p=>!q||norm([p.name,projectCustomerName(p),shortIdentity('customer',projectCustomerName(p)),p.stage,p.owner].join(' ')).includes(q));$('projectList').innerHTML=list.length?list.map(p=>{const pr=projectProgress(p);return '<div class="listItem"><div class="listTitle">'+esc(p.name||'未命名專案')+'</div><div class="sub">'+esc(shortIdentity('customer',projectCustomerName(p))||'未指定客戶')+'　｜　'+esc(p.stage||'未設定')+'　｜　'+esc(pr.progress||p.progress||'未設定進度')+'</div><div class="sub">下次追蹤：'+esc(p.followDate||'未設定')+'</div><button class="secondary" data-project="'+esc(p.id)+'" type="button">查看資料</button></div>'}).join(''):htmlListEmpty('尚無符合的專案')}
// 歷史原始時間保持不變；顯示時統一為台灣日期及 24 小時制。舊日期文字保留可讀性。
function readableHistoryTime(value){
 const raw=String(value??'').trim();if(!raw)return '未記錄時間';
 if(/^\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?$/.test(raw)&&!/[zZ]|[+-]\d{2}:?\d{2}$/.test(raw)){
  return raw.replaceAll('-','/').replace('T',' ');
 }
 let date;
 if(/^\d{10}$/.test(raw))date=new Date(Number(raw)*1000);
 else if(/^\d{13}$/.test(raw))date=new Date(Number(raw));
 else if(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw))date=new Date(raw);
 else return raw;
 if(Number.isNaN(date.getTime()))return raw;
 try{
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{
   timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',
   hour:'2-digit',minute:'2-digit',hourCycle:'h23'
  }).formatToParts(date).map(p=>[p.type,p.value]));
  return parts.year+'/'+parts.month+'/'+parts.day+' '+parts.hour+':'+parts.minute;
 }catch{return raw}
}
function renderHistory(id){const list=getHist()[id]||[];const original=getCRM().projects.find(p=>String(p.id)===String(id));const legacy=original?projectProgress(original):{};const oldNote=legacy?.note?'<div class="note"><strong>既有進度註記（舊版資料）</strong><div>'+esc(legacy.note)+'</div></div>':'';$('projectHistory').innerHTML=oldNote+(list.length?list.slice().reverse().map(h=>'<div class="note"><strong>'+esc(readableHistoryTime(h.date))+'</strong><div>'+esc(h.note)+'</div><div class="sub">階段：'+esc(h.stage)+'｜進度：'+esc(h.progress||'未設定')+'</div></div>').join(''):oldNote?'':htmlListEmpty('尚無追蹤紀錄'))}
function editProject(id){const p=id==null?null:getCRM().projects.find(x=>String(x.id)===String(id));editProjectId=p?.id??null;const pr=p?projectProgress(p):{};$('pName').value=p?.name||'';setBusinessField('pCustomer',p?projectCustomerName(p):'');$('pOwner').value=p?.owner||'';$('pFollowDate').value=p?.followDate||'';for(const node of $('pStage').querySelectorAll('option[data-legacy]'))node.remove();for(const node of $('pProgress').querySelectorAll('option[data-legacy]'))node.remove();const stage=p?.stage||'進行中';if(!STAGES.includes(stage)){const old=document.createElement('option');old.dataset.legacy='1';old.value=stage;old.textContent='舊階段：'+stage;$('pStage').appendChild(old)}$('pStage').value=stage;const progress=pr.progress||p?.progress||'';if(!PROGRESS.includes(progress)){const opt=document.createElement('option');opt.dataset.legacy='1';opt.value=progress;opt.textContent='舊進度：'+progress;$('pProgress').appendChild(opt)}$('pProgress').value=progress;$('pNote').value='';$('projectEditorTitle').textContent=p?'專案追蹤':'新增專案';renderHistory(p?.id??'new');$('projectEditor').hidden=false;$('projectEditor').scrollIntoView({behavior:'smooth',block:'start'})}
async function saveProject(){const name=field('pName');if(!name){alert('請輸入專案名稱');return}const crm=getCRM(),i=crm.projects.findIndex(p=>editProjectId!=null&&String(p.id)===String(editProjectId)),old=i>=0?crm.projects[i]:null;const nameOf=field('pCustomer'),pr=field('pProgress'),stage=field('pStage'),note=field('pNote'),id=old?.id??uniqueId();
 const next={...(old||{}),id,name,customerId:customerId(nameOf),customerName:nameOf,owner:field('pOwner'),followDate:field('pFollowDate'),stage};
 if(i>=0)crm.projects[i]=next;else crm.projects.unshift(next);
 const progress=getProgress(),hist=getHist();const existingProgress=progress[id]||progress[old?.name]||{};const hadChange=!old||note||old.name!==name||projectCustomerName(old)!==nameOf||old.owner!==next.owner||old.stage!==stage||(old.followDate||'')!==next.followDate||(existingProgress.progress||old.progress||'')!==pr;progress[id]={...existingProgress,progress:pr,note:existingProgress.note||''};if(hadChange){hist[id]=[...(hist[id]||[]),{id:uniqueId(),date:new Date().toISOString(),note:note||(!old?'建立專案':'更新專案資料、階段或追蹤日期'),stage,progress:pr,followDate:next.followDate}]}
 if(!await saveRaw({[KEYS.crm]:JSON.stringify(crm),[KEYS.progress]:JSON.stringify(progress),[KEYS.history]:JSON.stringify(hist)}))return;
 editProjectId=id;$('projectEditor').hidden=true;renderProjects();toast('專案已儲存，追蹤紀錄已保留');if(editorFromRecord?.kind==='project')finishRecordEdit(id)}

// Only these nine CRM-owned localStorage keys may be deleted.
// Other apps may share the GitHub Pages origin and must NOT be touched.
const CRM_TEXT_KEYS=[
 KEYS.master,KEYS.crm,KEYS.quotes,KEYS.progress,KEYS.history,KEYS.notes,
 'hongbin_crm_cards_r70','hongbin_personal_crm_settings_v1',
 'hongbin_crm_erp_master_before_import_v1'
];
function selectedResetKeys(){
 const scope=field('resetScope');
 return scope==='master'?[KEYS.master,'hongbin_crm_erp_master_before_import_v1']:
  scope==='all'?CRM_TEXT_KEYS.slice():[];
}
function expectedResetPhrase(){return field('resetScope')==='all'?'清除所有資料':field('resetScope')==='master'?'清除主資料':''}
function renderResetPreview(){
 const scope=field('resetScope'),keys=selectedResetKeys(),present=keys.filter(k=>raw(k)!==null);
 const m=getMaster(),crm=getCRM();
 const lines=['將清除：'+(scope==='all'?'全部已知 CRM 文字資料':'主資料')+
  '（目前存在 '+present.length+' 個資料項目）',
  '目前主資料：'+m.customers.length+' 筆客戶、'+m.suppliers.length+' 間供應商、'+m.products.length+
  ' 款產品、'+(Array.isArray(m.customerPrices)?m.customerPrices.length:0)+' 筆客戶價格。'];
 if(scope==='all')lines.push('另外會清除：'+getQuotes().length+' 張報價、'+crm.projects.length+
  ' 筆專案、'+crm.todos.length+' 筆待辦、'+getNotes().length+' 則隨手記，及 CRM 追蹤、名片文字與設定；ERP JSON 無法恢復這些紀錄。');
 if(scope==='master')lines.push('保留報價、專案、待辦及舊 CRM 交易資料；舊 CRM 客戶名稱仍可能出現在客戶清單。');
 lines.push('請先備份後，輸入「'+expectedResetPhrase()+'」才能繼續。');
 $('resetPreview').textContent=scope?lines.join('\n'):'尚未選擇清除範圍，不會刪除任何資料。';
}
function updateResetReady(){
 const selected=field('resetScope'),phrase=$('resetPhrase').value.trim();
 $('resetCrmData').disabled=!(selected&&phrase===expectedResetPhrase()&&$('resetBackupConfirmed').checked);
}
function resetScopeChange(){
 $('resetBackupConfirmed').checked=false;$('resetPhrase').value='';$('resetStatus').textContent='';
 $('resetPhrase').placeholder=expectedResetPhrase()||'先選擇清除範圍';
 renderResetPreview();updateResetReady();
}
async function clearCrmData(){
 const scope=field('resetScope'),keys=selectedResetKeys(),phrase=expectedResetPhrase();
 if(!keys.length||!$('resetBackupConfirmed').checked||$('resetPhrase').value.trim()!==phrase){
  $('resetStatus').textContent='未符合備份及文字確認條件；沒有清除任何資料。';return;
 }
 const present=keys.filter(k=>raw(k)!==null);
 const label=scope==='all'?'全部 CRM 已知文字資料（含報價／專案／待辦）':'CRM 主資料（供應商／產品／客戶主檔／價格）';
 if(!confirm('第一步確認：即將清除這台 iPhone 的「'+label+'」。\n目前有 '+present.length+' 個資料項目。已保存 CRM 備份嗎？'))return;
 if(!confirm('最後確認：將永久清除「'+label+'」。\n若沒有外部備份，相關資料將無法恢復。確定執行嗎？'))return;
 if(persisting){$('resetStatus').textContent='正在保存其他資料，未執行清除。';return;}
 persisting=true;
 try{deviceState=await idb.clearDevice({revision:deviceState.revision,keys});}
 catch{$('resetStatus').textContent='清除未確認完成。請保留備份，重開 CRM 核對，不要清除 Safari 資料。';return;}
 finally{persisting=false;}
 erpPending=null;$('resetCrmData').disabled=true;
 alert('已清除 '+present.length+' 個本機 CRM 資料項目。\n其他網站／專案資料未清除。\n下一步請到「備份」選擇 ERP 主資料 JSON，按預覽後重新匯入。');
 location.reload();
}


/* Standalone iPhone quick notes, local-only. No ERP, customer, quote or project master changes. */
function noteHeading(n){
 return String(n.title||'').trim()||String(n.content||'').split('\n').find(x=>x.trim())?.trim().slice(0,42)||'未命名隨手記';
}
let showQuickNoteTrash=false;
function renderNotes(){
 const q=norm(field('noteSearch'));
 $('noteTrash').textContent=showQuickNoteTrash?'返回隨手記':'回收筒';
 $('noteTrash').setAttribute('aria-pressed',String(showQuickNoteTrash));
 $('newNote').hidden=showQuickNoteTrash;
 const list=getNotes(true).filter(n=>Boolean(n.deletedAt)===showQuickNoteTrash&&(!q||norm([n.title,n.content].join(' ')).includes(q)))
  .slice().sort((a,b)=>String(b.updatedAt||b.createdAt||'').localeCompare(String(a.updatedAt||a.createdAt||'')));
 if(showQuickNoteTrash){
  $('noteList').innerHTML=list.length?list.map(n=>'<div class="listItem"><strong>'+esc(noteHeading(n))+'</strong><p class="muted">移入時間：'+esc(readableHistoryTime(n.deletedAt))+'</p><div class="actions"><button type="button" class="secondary" data-restore-note="'+esc(n.id)+'">復原這則隨手記</button></div></div>').join(''):htmlListEmpty('回收筒沒有符合的隨手記。');
  return;
 }
 $('noteList').innerHTML=list.length?list.map(n=>
  '<div class="listItem"><button type="button" class="listTitle record-title-link" data-note="'+esc(n.id)+'">'+esc(noteHeading(n))+'</button>'+
  '<div class="sub">建立：'+esc(readableHistoryTime(n.createdAt))+
  '　｜　更新：'+esc(readableHistoryTime(n.updatedAt||n.createdAt))+'</div>'+
  '<div class="sub quick-note-excerpt">'+esc(n.content||'')+'</div>'+
  '<button type="button" class="secondary" data-note="'+esc(n.id)+'">查看資料</button></div>'
 ).join(''):htmlListEmpty(q?'找不到符合的隨手記':'尚無隨手記。按「＋ 新增隨手記」即可記錄。');
}
function editNote(id){
 const n=id==null?null:getNotes().find(x=>String(x.id)===String(id));
 if(id!=null&&!n){alert('找不到這則隨手記，請回清單確認');return}
 editNoteId=n?.id??null;creatingNote=id==null;
 $('noteTitle').value=n?.title||'';
 $('noteContent').value=n?.content||'';
 $('noteEditorTitle').textContent=n?'編輯隨手記':'新增隨手記';
 $('panel-notes').classList.add('is-editing');
 $('noteEditor').hidden=false;
 $('noteEditor').scrollIntoView({block:'start',behavior:'instant'});
 updateFloatingBack();
 // For both add and edit, reveal the writable field without clearing existing text.
 requestAnimationFrame(()=>{
  $('noteEditor').scrollIntoView({block:'start',behavior:'instant'});
  $('noteContent').focus({preventScroll:true});
 });
}
function cancelNote(){
 if(editorFromRecord?.kind==='note'){finishRecordEdit();return}
 creatingNote=false;editNoteId=null;$('noteEditor').hidden=true;
 $('panel-notes').classList.remove('is-editing');updateFloatingBack();
}
async function saveNote(){
 const title=field('noteTitle'),content=field('noteContent');
 if(!content){alert('請填寫隨手記內容');$('noteContent').focus();return}
 if(content.length>30000){alert('單則隨手記不能超過 30,000 字，請分成數則保存');return}
 const list=getNotes(true),i=list.findIndex(n=>!n.deletedAt&&editNoteId!=null&&String(n.id)===String(editNoteId));
 if(editNoteId!=null&&i<0){alert('原始隨手記不存在，未儲存任何資料');return}
 const old=i<0?null:list[i],now=new Date().toISOString(),id=old?.id??uniqueId();
 const next={...(old||{}),id,title,content,createdAt:old?.createdAt||now,updatedAt:now};
 if(i<0)list.push(next);else list[i]=next;
 if(!await store(KEYS.notes,list))return;
 editNoteId=null;creatingNote=false;
 $('noteEditor').hidden=true;$('panel-notes').classList.remove('is-editing');
 renderNotes();toast(old?'隨手記已更新':'隨手記已儲存');
 if(editorFromRecord?.kind==='note')finishRecordEdit(id);
 else showRecord('note',id);
}
async function deleteViewedNote(){
 if(recordView?.kind!=='note')return;
 const id=recordView.key,list=getNotes(true),note=list.find(n=>!n.deletedAt&&String(n.id)===id);
 if(!note){alert('這則隨手記已不存在');return}
 if(!confirm('將這則隨手記「'+noteHeading(note)+'」移到回收筒？可以從回收筒復原。'))return;
 if(!await store(KEYS.notes,list.map(n=>String(n.id)===id?{...n,deletedAt:new Date().toISOString()}:n)))return;
 toast('已移到本機回收筒');goBackView();
}
async function restoreQuickNote(id){
 const list=getNotes(true);if(!list.some(n=>String(n.id)===id&&n.deletedAt))return;
 const clean=list.map(n=>{if(String(n.id)!==id)return n;const {deletedAt,...rest}=n;return rest;});
 if(await store(KEYS.notes,clean)){renderNotes();toast('已復原隨手記');}
}

// ── Local backup and careful restore ──
async function renderStorage(){
 const el=$('storageStatus');
 try{
  const snapshot=await idb.snapshot(),items=Object.values(snapshot.records),enc=new TextEncoder();
  const bytes=items.reduce((sum,raw)=>sum+enc.encode(raw).byteLength,0);
  const mb=n=>(n/1048576).toFixed(1)+' MB';
  el.textContent='IndexedDB 本機資料：'+items.length+' 類，內容約 '+mb(bytes)+'（不含附件與共用快取）。';
  try{const info=await navigator.storage?.estimate?.();if(Number.isFinite(info?.usage)&&Number.isFinite(info?.quota))
   el.textContent+=' 此網站總空間估算 '+mb(info.usage)+'／'+mb(info.quota)+'，不代表 Firebase 用量。';}catch{}
 }catch{el.textContent='無法核對本機資料庫。請保留目前資料，不要清除瀏覽器儲存。';}
}
function downloadBlob(blob,name){const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;a.style.display='none';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
const calendarBackupKey=k=>k==='honbin_calendar_local_todos_account_owner_v1'||k.startsWith('honbin_calendar_google_links_v1:');
async function backup(){const data={};try{const snap=await idb.snapshot();for(const k of Object.keys(localStorage))if(!deviceKeys.has(k)&&(k.startsWith('hongbin_')||calendarBackupKey(k)))data[k]=localStorage.getItem(k);Object.assign(data,snap.records);const archive={format:'hongbin-crm-simple-localstorage',schema:1,exportedAt:new Date().toISOString(),data};downloadBlob(new Blob([JSON.stringify(archive,null,2)],{type:'application/json;charset=utf-8'}),'鴻繽CRM備份_'+localDate()+'.json');toast('已建立備份檔，請確認存入 iPhone 檔案')}catch(e){alert('備份失敗：'+e.message)}}
function validShape(key,value){
 if(key==='honbin_calendar_local_todos_account_owner_v1'){
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(value))throw new Error('日曆帳號綁定格式錯誤');
  return;
 }
 let obj;
 try{obj=JSON.parse(value)}catch(e){throw new Error('資料格式錯誤：'+key+' 不是有效 JSON')}
 const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
 const arrays=(x,names)=>names.every(k=>x[k]===undefined||Array.isArray(x[k]));
 if(key===KEYS.crm&&(!plain(obj)||!arrays(obj,['customers','projects','todos','contacts','quotes','visits','commands'])))throw new Error('CRM 客戶／專案／待辦格式錯誤');
 if(key===KEYS.master&&(!plain(obj)||!arrays(obj,['customers','products','suppliers'])))throw new Error('客戶主資料格式錯誤');
 if(key===KEYS.quotes&&!Array.isArray(obj))throw new Error('正式報價格式錯誤');
 if(key===KEYS.notes&&(!Array.isArray(obj)||obj.some(n=>!plain(n)||!['number','string'].includes(typeof n.id)||typeof n.content!=='string'||typeof (n.title??'')!=='string')))throw new Error('隨手記資料格式錯誤');
 if((key===KEYS.progress||key===KEYS.history)&&!plain(obj))throw new Error('追蹤紀錄格式錯誤');
 if(key==='hongbin_crm_cards_r70'&&!Array.isArray(obj))throw new Error('舊版名片資料格式錯誤');
 if(key.startsWith('honbin_calendar_google_links_v1:')&&(!plain(obj)||
   Object.values(obj).some(link=>!plain(link)||typeof link.eventId!=='string'||
    typeof link.localFingerprint!=='string'||typeof link.remoteFingerprint!=='string')))
  throw new Error('日曆同步對應紀錄格式錯誤');
}
function normalizeBackup(obj){
 const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
 let entries,source;
 if(obj?.format==='hongbin-crm-simple-localstorage'&&obj.schema===1&&plain(obj.data)){
   source='簡易版完整備份';
   entries=Object.entries(obj.data);
   if(!entries.length||entries.some(([k,v])=>!(k.startsWith('hongbin_')||calendarBackupKey(k))||typeof v!=='string'))throw new Error('備份內容缺少有效 CRM 資料');
 }else if(obj?.app==='鴻繽科技 CRM'&&['R50','R70'].includes(obj.schema)&&plain(obj.data)){
   source='舊版 '+obj.schema+' 備份';
   const d=obj.data;
   if(!['customers','projects','todos','contacts','quotes','visits','commands'].some(k=>Array.isArray(d[k])))throw new Error('舊版 CRM 資料陣列遺失');
   entries=[[KEYS.crm,JSON.stringify(d)]];
   if(obj.schema==='R70'){
     if(obj.masterData!==undefined){if(!plain(obj.masterData))throw new Error('舊版客戶主資料無效');entries.push([KEYS.master,JSON.stringify(obj.masterData)])}
     if(obj.cards!==undefined){if(!Array.isArray(obj.cards))throw new Error('舊版名片資料無效');entries.push(['hongbin_crm_cards_r70',JSON.stringify(obj.cards)])}
     if(obj.settings!==undefined){if(!plain(obj.settings))throw new Error('舊版設定資料無效');entries.push(['hongbin_personal_crm_settings_v1',JSON.stringify(obj.settings)])}
   }
 }else throw new Error('無法辨識此備份版本；不會覆蓋任何資料');
 for(const [key,value] of entries)if(calendarBackupKey(key)||[KEYS.crm,KEYS.master,KEYS.quotes,KEYS.progress,KEYS.history,KEYS.notes,'hongbin_crm_cards_r70'].includes(key))validShape(key,value);
 return {source,entries};
}
async function restore(){
 const file=$('restoreFile').files?.[0];if(!file){alert('請先選擇 JSON 備份檔');return}
 if(file.size>25*1024*1024){alert('檔案過大，請先確認備份格式');return}
 let converted;
 try{converted=normalizeBackup(JSON.parse(await file.text()))}
 catch(e){alert('備份檔檢查未通過：'+String(e.message||e)+'。本次沒有覆蓋任何資料。');return}
 const {entries,source}=converted;
 if(!confirm('辨識到「'+source+'」，共 '+entries.length+' 個資料項目。\n還原將覆蓋相同項目的既有資料。請先確認現有資料已備份，確定繼續？'))return;
 const perDevice=Object.fromEntries(entries.filter(([key])=>deviceKeys.has(key)));
 const minor=entries.filter(([key])=>!deviceKeys.has(key));
 const previous=minor.map(([key])=>localStorage.getItem(key));
 try{
   for(const [key,value] of minor)localStorage.setItem(key,value);
   if(Object.keys(perDevice).length&&!await saveRaw(perDevice,false))throw Error('IndexedDB 未確認還原');
 }catch(e){
   minor.forEach(([key],i)=>{try{previous[i]===null?localStorage.removeItem(key):localStorage.setItem(key,previous[i])}catch{}});
   alert('還原未完成：'+e.message);return;
 }
 // A restored CRM snapshot must be reviewed against live Google events before
 // automatic writes resume, even if this device had an old opt-in preference.
 for(const key of Object.keys(localStorage))if(key.startsWith('honbin_calendar_auto_foreground_v1:'))localStorage.removeItem(key);
 alert(source+'已還原，即將重新載入');location.reload()
}


/* R73 one-time private import. Do NOT bundle customer/price data in the public source. */
let erpPending=null;
// Shared CRM master may contain customer selling prices, never supplier purchase costs.
function containsSupplierCost(value,path=''){
 if(!value||typeof value!=='object')return false;
 return Object.entries(value).some(([key,item])=>{
  const bucket=path.split('.')[0],name=key.toLowerCase();
  // Fail closed on cost aliases even if the source file uses a different label.
  if(/supplier(?:_?price|_?cost)|purchase(?:_?price|_?cost)|buy(?:_?price|_?cost)|vendor(?:_?price|_?cost)|(?:unit|base|landed|standard|actual)_?cost|cost|進價|採購價|採購價格|供應商價格|進貨價|進貨成本|成本價/i.test(key))
   return true;
  if(name==='price'&&!Array.isArray(value)&&(
    bucket==='products'||bucket==='suppliers'||
    ((Object.prototype.hasOwnProperty.call(value,'supplierName')||
      Object.prototype.hasOwnProperty.call(value,'supplierShortName'))&&
     !Object.prototype.hasOwnProperty.call(value,'customerName'))))
   return true;
  return containsSupplierCost(item,path?path+'.'+key:key);
 });
}
function validateErpData(x){
 if(!x||x.format!=='hongbin-crm-erp-master-import'||x.schema!==1||x.source?.fileId!=='13dQzpVerN4XhCiYItoQWZU7GDFO6AVhI')
  throw Error('檔案不是本次指定的 ERP 主資料匯入格式');
 if(containsSupplierCost(x))throw Error('此檔含供應商進價，禁止匯入共用主資料；請改用無進價版本');
 for(const [k,max] of [['customers',10000],['suppliers',1000],['products',20000],['customerPrices',30000]]){
  if(!Array.isArray(x[k])||!x[k].length||x[k].length>max)throw Error(k+' 筆數不合理');
 }
 const customers=new Set(),suppliers=new Set(),products=new Set(),prices=new Set();
 for(const v of x.customers){
  if(!v||typeof v.name!=='string'||!v.name.trim()||customers.has(norm(v.name)))throw Error('客戶名稱重複或空白');
  customers.add(norm(v.name));
 }
 for(const v of x.suppliers){
  if(!v||typeof v.name!=='string'||!v.name.trim()||!v.shortName||suppliers.has(norm(v.shortName)))throw Error('供應商名稱或簡稱重複');
  suppliers.add(norm(v.shortName));
 }
 for(const v of x.products){
  if(!v||!v.model||!v.supplierShortName||!suppliers.has(norm(v.supplierShortName)))throw Error('產品供應商關聯不完整');
  const key=norm(v.supplierShortName)+'|'+norm(v.model);
  if(products.has(key))throw Error('供應商品號重複');
  products.add(key);
 }
 for(const v of x.customerPrices){
  if(!v||!customers.has(norm(v.customerName))||!products.has(norm(v.supplierShortName)+'|'+norm(v.supplierPartNo))||
   !Number.isFinite(Number(v.price))||Number(v.price)<=0)throw Error('客戶售價關聯或價格不正確');
  const key=[v.customerName,v.supplierShortName,v.supplierPartNo,v.customerPartNo].map(norm).join('|');
  if(prices.has(key))throw Error('客戶售價資料重複');
  prices.add(key);
 }
 return {customers:x.customers.length,suppliers:x.suppliers.length,products:x.products.length,prices:x.customerPrices.length};
}
async function previewErpData(){
 const chosen=$('erpImportFile').files[0],status=$('erpImportStatus');erpPending=null;$('erpApplyImport').disabled=true;
 if(!chosen){status.textContent='請選擇匯入 JSON 檔';return}
 if(chosen.size>10000000){status.textContent='檔案超過安全匯入大小（10MB）';return}
 try{
  const x=JSON.parse(await chosen.text()),counts=validateErpData(x),current=getMaster();
  erpPending=x;$('erpApplyImport').disabled=false;
  status.textContent='尚未修改任何資料｜預覽\n客戶：'+counts.customers+' 筆\n供應商：'+counts.suppliers+
   ' 筆\n供應商產品：'+counts.products+' 款\n客戶售價：'+counts.prices+
   ' 筆\n來源待核對衝突：'+(x.report?.sourceConflicts?.length||0)+' 項；其中 '+(x.report?.ambiguousPriceGroupsExcluded||0)+' 組衝突售價已排除\n現有客戶：'+current.customers.length+
   ' 筆（來源外客戶保留）\n現有產品：'+current.products.length+
   ' 款（來源外舊產品會標示待核對）\n「需確認供應商」的紀錄不會匯入。\n請先下載並保存 CRM 備份，再勾選確認。';
 }catch(e){status.textContent='驗證失敗：'+String(e.message||e)}
}
async function applyErpData(){
 if(!erpPending){alert('請先預覽有效的匯入資料');return}
 if(!$('erpBackupConfirmed').checked){alert('請先下載保存 CRM 備份，再勾選確認');return}
 let counts;try{counts=validateErpData(erpPending)}catch(e){alert(e.message);return}
 if(!confirm('確定更新這台 iPhone 的 ERP 供應商、產品、客戶及價格？\n其他客戶、報價、專案及待辦會保留；請確認備份已保存。'))return;
 const current=getMaster(),old=raw(KEYS.master);
 const customers=current.customers.map(c=>({...c}));
 const positions=new Map();customers.forEach((c,i)=>{const key=norm(c.name);if(key&&!positions.has(key))positions.set(key,i)});
 for(const c of erpPending.customers){
  const key=norm(c.name),index=positions.get(key);
  if(index===undefined){positions.set(key,customers.length);customers.push({...c,source:'ERP_R2_R23'})}
  else customers[index]={...customers[index],...c,source:'ERP_R2_R23'};
 }
 const keys=new Set(erpPending.products.map(p=>norm(p.supplierShortName)+'|'+norm(p.model)));
 const legacy=current.products.filter(p=>p.source!=='ERP_R2_R23'&&!keys.has(norm(p.supplierShortName||productSupplier(p))+'|'+norm(productModel(p))))
  .map(p=>({...p,source:'legacy-not-verified'}));
 const next={...current,customers,suppliers:erpPending.suppliers.map(x=>({...x})),
  products:[...erpPending.products.map(x=>({...x})),...legacy],
  customerPrices:erpPending.customerPrices.map(x=>({...x})),
  erpMasterImport:{fileId:erpPending.source.fileId,fileName:erpPending.source.fileName,counts,importedAt:new Date().toISOString(),unverifiedLegacyProducts:legacy.length}};
 const snapshot='hongbin_crm_erp_master_before_import_v1';
 const changes={[KEYS.master]:JSON.stringify(next)};
 if(raw(snapshot)===null)changes[snapshot]=old||JSON.stringify(current);
 if(!await saveRaw(changes)){$('erpImportStatus').textContent='本機資料庫未確認寫入，沒有完成匯入。';return;}
 $('erpImportStatus').textContent='本機匯入完成：'+counts.suppliers+' 間供應商、'+counts.products+
  ' 款產品、'+counts.customers+' 筆來源客戶、'+counts.prices+' 筆客戶售價；保留 '+legacy.length+
  ' 款待核對舊產品。原報價、專案和待辦未修改。';
 erpPending=null;$('erpApplyImport').disabled=true;fillCustomerNames();toast('ERP 主資料已匯入這台 iPhone');
}

/* Supplier and product master records stay in existing hongbin_crm_master_r70. */
function supplierName(x){return String(x.name||x.supplierName||x.company||'').trim()}
function supplierEntries(){return getMaster().suppliers.filter(x=>supplierName(x))}
function shortBusinessName(value){
 const original=String(value??'').trim();
 const stripped=original.replace(/(?:\s*(?:材料應用科技有限公司|交通工業製造|實業有限公司|股份有限公司|有限公司|工業公司|科技材料|工程行|代工所|企業社|實業社|電子|興業|企業|工業|國際|精密|材料))+$/u,'').trim();
 return stripped||original;
}
function shortIdentity(type,value){return shortBusinessName(value);}
window.honbinDisplayName=(type,name)=>['customer','supplier'].includes(type)&&typeof name==='string'&&name.length<=240?shortBusinessName(name):'';
function productName(x){return String(x.name||x.productName||x.materialName||'').trim()}
function productModel(x){return String(x.model||x.productNo||x.partNo||x.code||'').trim()}
function productSupplier(x){return String(x.supplierName||x.supplier||'').trim()}
function productCustomer(x){
 return String(x.customerName||x.customer||customerEntries().find(t=>x.customerId!=null&&String(t.legacyId)===String(x.customerId))?.name||'').trim();
}
function productEntries(){return getMaster().products.filter(x=>productName(x))}
function renderSuppliers(){
 fillCustomerNames();const q=norm(field('supplierSearch')),m=getMaster();
 const list=m.suppliers.map((s,i)=>({...s,__index:i})).filter(s=>supplierName(s)&&(!q||norm([supplierName(s),s.shortName,s.contact,s.tel,s.email].join(' ')).includes(q)));
 const counts=new Map();
 for(const product of m.products){
  const name=norm(productSupplier(product));if(name)counts.set(name,(counts.get(name)||0)+1);
 }
 $('supplierList').innerHTML=list.length?list.map(s=>{
  const name=supplierName(s),count=counts.get(norm(name))||0,short=String(s.shortName||'').trim();
  const contact=[s.contact,s.tel].filter(Boolean).join(' · ');
  const review='供應商全名待核對（由已確認客戶對照補全）';
  return '<div class="listItem supplier-row"><div class="listTitle supplier-row-title">'+esc(name)+'</div>'+
   '<div class="supplier-row-bottom"><div class="supplier-row-meta">'+
   '<div class="supplier-row-summary">'+(short&&short!==name?'<span class="supplier-row-short" title="'+esc(short)+'">'+esc(short)+'</span>':'')+
   '<span class="supplier-row-count">'+count+' 款產品</span></div>'+
   (s.needsSupplierNameReview?'<div class="warn supplier-row-contact" title="'+esc(review)+'" aria-label="'+esc(review)+'">全名待核</div>':
    contact?'<div class="supplier-row-contact" title="'+esc(contact)+'">'+esc(contact)+'</div>':'')+
   '</div><div class="supplier-row-actions">'+
   '<button type="button" class="secondary" aria-label="查看資料：'+esc(name)+'" data-supplier="'+s.__index+'">資料</button>'+
   '<button type="button" class="secondary" aria-label="查看旗下產品：'+esc(name)+'" data-supplier-browse="'+s.__index+'">產品</button>'+
   '</div></div></div>';
 }).join(''):htmlListEmpty('尚無供應商，按新增供應商建立');
}
function editSupplier(index){
 editSupplierIndex=index==null?null:Number(index);
 const s=editSupplierIndex==null?{}:getMaster().suppliers[editSupplierIndex]||{};
 for(const [fieldName,key] of Object.entries({suName:'name',suContact:'contact',suTel:'tel',suEmail:'email',suAddress:'address',suNote:'note'}))$(fieldName).value=key==='name'?supplierName(s):s[key]||'';
 $('supplierEditorTitle').textContent=editSupplierIndex==null?'新增供應商':'編輯供應商';
 $('supplierEditor').hidden=false;$('supplierEditor').scrollIntoView({block:'start'});
}
async function saveSupplier(){
 const name=field('suName');if(!name){alert('請填寫供應商名稱');return}
 const m=getMaster(),idx=editSupplierIndex,duplicate=m.suppliers.some((s,i)=>i!==idx&&norm(supplierName(s))===norm(name));
 if(duplicate){alert('供應商已存在，請直接修改原資料');return}
 const old=idx==null?{}:m.suppliers[idx]||{},next={...old,name,contact:field('suContact'),tel:field('suTel'),email:field('suEmail'),address:field('suAddress'),note:field('suNote')};
 if(idx==null)m.suppliers.push(next);else m.suppliers[idx]=next;
 if(idx!=null&&norm(supplierName(old))!==norm(name)){
  m.products.forEach(p=>{if(norm(productSupplier(p))===norm(supplierName(old)))p.supplierName=name});
  if(Array.isArray(m.customerPrices))m.customerPrices.forEach(p=>{if(norm(p.supplierName)===norm(supplierName(old)))p.supplierName=name});
 }
 if(!await store(KEYS.master,m))return;
 $('supplierEditor').hidden=true;renderSuppliers();fillCustomerNames();toast('供應商已儲存');if(editorFromRecord?.kind==='supplier')finishRecordEdit(editSupplierIndex);
}
function formatErpPrice(v){return Number(v).toLocaleString('zh-TW',{maximumFractionDigits:2})}
const productGroupCap=30,productVisibleCount=new Map();
let lastProductSearch='';
function renderProducts(){
 const expanded=new Set([...$('productList').querySelectorAll('.supplierGroup[open]')].map(node=>node.dataset.supplierGroup));
 fillCustomerNames();const q=norm(field('productSearch')),m=getMaster(),prices=Array.isArray(m.customerPrices)?m.customerPrices:[];
 if(q!==lastProductSearch){lastProductSearch=q;productVisibleCount.clear();}
 const priceLookup=new Map(),supplierNames=new Set(m.suppliers.map(s=>norm(supplierName(s))));
 for(const price of prices){const key=norm(price.supplierShortName)+'|'+norm(price.supplierPartNo);
  if(!priceLookup.has(key))priceLookup.set(key,[]);priceLookup.get(key).push(price)}
 const groups=new Map();
 m.products.forEach((p,i)=>{
  const supplier=productSupplier(p),pricing=priceLookup.get(norm(p.supplierShortName||supplier)+'|'+norm(productModel(p)))||[];
  if(!productName(p)||q&&!norm([productName(p),productModel(p),p.spec,supplier,p.supplierShortName,shortIdentity('supplier',supplier),productCustomer(p),shortIdentity('customer',productCustomer(p)),...pricing.flatMap(x=>[x.customerName,shortIdentity('customer',x.customerName)])].join(' ')).includes(q))return;
  const group=supplierNames.has(norm(supplier))?supplier:'待核對（舊產品）';
  if(!groups.has(group))groups.set(group,[]);groups.get(group).push({p,i,pricing});
 });
 const sorted=[...groups.entries()].sort((a,b)=>a[0]==='待核對（舊產品）'?1:b[0]==='待核對（舊產品）'?-1:a[0].localeCompare(b[0],'zh-Hant'));
 $('productList').innerHTML=sorted.length?sorted.map(([supplier,items])=>
  '<details class="supplierGroup" data-supplier-group="'+esc(supplier)+'" '+(q||sorted.length<=2||expanded.has(supplier)?'open':'')+'><summary>'+esc(supplier==='待核對（舊產品）'?supplier:shortIdentity('supplier',supplier))+'（'+items.length+' 款產品）</summary>'+
  items.slice(0,productVisibleCount.get(supplier)||productGroupCap).map(({p,i,pricing})=>'<div class="listItem"><div class="listTitle">'+esc(productName(p))+
   ' <span class="pill">'+esc(productModel(p)||'無型號')+'</span></div>'+
   '<div class="sub">單位：'+esc(p.unit||'—')+'　｜　包裝／規格：'+esc(p.spec||'—')+'</div>'+
   (p.fromConfirmedCustomerMapping?'<div class="sub">由已確認客戶品項對照補全</div>':'')+
   (p.source==='legacy-not-verified'?'<div class="warn">舊產品，資料待核對</div>':'')+
   (Array.isArray(p.variants)&&p.variants.length?'<details class="priceList"><summary>同品號其他規格（'+p.variants.length+'）</summary>'+
    p.variants.map(v=>'<div class="priceLine">品項：'+esc(v.name||'—')+'　｜　包裝：'+esc(v.spec||'—')+'　｜　單位：'+esc(v.unit||'—')+'</div>').join('')+'</details>':'')+
   (pricing.length?'<details class="priceList"><summary>客戶售價（'+pricing.length+' 筆）</summary>'+
    pricing.map(x=>'<div class="priceLine">'+esc(shortIdentity('customer',x.customerName))+'　｜　客戶品號：'+esc(x.customerPartNo||'—')+
     '　｜　售價：'+esc(formatErpPrice(x.price))+'／'+esc(x.unit||'單位')+'</div>').join('')+'</details>':
     productCustomer(p)?'<div class="sub">使用客戶：'+esc(shortIdentity('customer',productCustomer(p)))+'</div>':'')+
   '<button type="button" class="secondary" data-product="'+i+'">查看資料</button></div>').join('')+
  (items.length>(productVisibleCount.get(supplier)||productGroupCap)
    ?'<button type="button" class="secondary product-more" data-product-more="'+esc(supplier)+'">再顯示 '+Math.min(productGroupCap,items.length-(productVisibleCount.get(supplier)||productGroupCap))+' 款｜共 '+items.length+' 款</button>':'')+
  '</details>').join(''):htmlListEmpty('尚無符合的產品');
}
function editProduct(index,customer){
 editProductIndex=index==null?null:Number(index);
 const p=editProductIndex==null?{}:getMaster().products[editProductIndex]||{};
 const map={pdName:productName(p),pdModel:productModel(p),pdSpec:p.spec||'',pdSupplier:productSupplier(p),pdCustomer:customer||productCustomer(p),pdNotes:p.notes||p.note||''};
 for(const [id,val] of Object.entries(map))$(id).value=val;
 $('productEditorTitle').textContent=editProductIndex==null?'新增產品':'編輯產品';
 if(currentTab!=='products')openTab('products');$('productEditor').hidden=false;$('productEditor').scrollIntoView({block:'start'});
}
async function saveProduct(){
 const name=field('pdName');if(!name){alert('請輸入產品名稱');return}
 const m=getMaster(),idx=editProductIndex,customer=field('pdCustomer'),model=field('pdModel');
 const supplier=field('pdSupplier');
 const match=m.products.some((p,i)=>i!==idx&&(
  (model&&supplier&&norm(productModel(p))===norm(model)&&norm(productSupplier(p))===norm(supplier))||
  (norm(productName(p))===norm(name)&&norm(productModel(p))===norm(model)&&norm(productCustomer(p))===norm(customer))));
 if(match){alert('相同名稱、型號與使用客戶的產品已存在，請編輯原項目');return}
 const old=idx==null?{}:m.products[idx]||{};
 const next={...old,name,model,spec:field('pdSpec'),supplierName:field('pdSupplier'),customerName:customer,customerId:customer?customerId(customer):null,notes:field('pdNotes')};
 if(idx==null)m.products.push(next);else m.products[idx]=next;
 if(!await store(KEYS.master,m))return;
 $('productEditor').hidden=true;renderProducts();fillCustomerNames();toast('產品資料已儲存');if(editorFromRecord?.kind==='product')finishRecordEdit(editProductIndex);
}
function linkedTodoCustomer(t){
 return String(t.customerName||t.customer||getCRM().customers.find(x=>t.customerId!=null&&String(x.id)===String(t.customerId))?.name||'').trim();
}
function relatedCustomer(customer){
 const key=String(customer.name||'').normalize('NFC').trim(),crm=getCRM(),master=getMaster();
 const sameName=value=>!!key&&typeof value==='string'&&value.normalize('NFC').trim()===key;
 const bindingIds=new Set(crm.customers.filter(x=>sameName(x.name)&&x.id!=null&&String(x.id)!=='').map(x=>String(x.id)));
 const uniqueName=bindingIds.size<2&&master.customers.filter(x=>sameName(x.name)).length<2;
 const linked=(id,savedName)=>uniqueName&&(id!=null&&String(id)!==''
  ?bindingIds.size===1&&bindingIds.has(String(id))
  :sameName(savedName));
 const quotes=getQuotes().filter(q=>linked(q.customerId,q.fields?.qdCustomer||q.customerName||q.customer));
 const projects=crm.projects.filter(p=>linked(p.customerId,p.customerName));
 const todos=crm.todos.filter(t=>linked(t.customerId,t.customerName||t.customer));
 // ERP price snapshots use their own record IDs; only their explicit customer field is comparable here.
 const customerPrices=(Array.isArray(master.customerPrices)?master.customerPrices:[]).filter(p=>uniqueName&&sameName(p.customerName));
 return {quotes,projects,todos,customerPrices};
}
function customerTimeline({quotes=[],projects=[],todos=[]}){
 const date=x=>String(x||'').slice(0,10).replaceAll('/','-');
 const events=[
  ...quotes.map(q=>({id:q.id,date:date(q.fields?.qdDate),label:'報價',title:q.fields?.qdNo||'未編號',target:'quote'})),
  ...projects.map(p=>({id:p.id,date:date(p.followDate),label:'專案追蹤',title:p.name||'未命名專案',target:'project'})),
  ...todos.map(t=>({id:t.id,date:date(t.date),label:t.done?'已完成待辦':'待辦',title:t.text||'未命名待辦',target:'todo'}))
 ].filter(x=>x.id!=null&&/^\d{4}-\d{2}-\d{2}$/.test(x.date));
 return events.sort((a,b)=>b.date.localeCompare(a.date)).slice(0,30);
}
function showCustomer360(name,section='basic'){
 const customer=customerByName(name);if(!customer)return;
 customer360Name=customer.name;rememberQuick('customer',customer.name,customer);
 const related=relatedCustomer(customer);
 const timeline=customerTimeline(related);
 const metrics=[['報價單',related.quotes.length],['專案',related.projects.length],['待辦',related.todos.length],['ERP 使用產品',related.customerPrices.length]];
 $('customer360Title').textContent=customer.name;
 const block=(title,items,render,empty,footer='')=>
  '<section class="customer360-block'+(items.length?'':' is-empty')+'"><h3>'+esc(title)+'（'+items.length+'）</h3>'+
  (items.length?items.map(render).join(''):'<div class="customer360-empty">'+esc(empty)+'</div>')+footer+'</section>';
 const facts=[
  ['聯絡人',customer.contact],
  ['手機',customer.mobile],
  ['公司電話',customer.tel],
  ['傳真',customer.fax],
  ['Email',customer.email],
  ['統一編號',customer.taxId],
  ['地址',customer.address]
 ].filter(([,value])=>String(value||'').trim());
 const factsHtml=facts.length?'<div class="customer-info-list">'+facts.map(([key,value])=>
  '<div class="customer-info-row"><span class="customer-info-key">'+esc(key)+'</span><span class="customer-info-value">'+esc(value)+'</span></div>').join('')+'</div>':
  '<div class="customer360-empty">尚未填寫聯絡資料</div>';
 const customerInfoHtml='<section class="customer360-block"><h3>客戶基本資料</h3>'+factsHtml+
  '<button type="button" class="secondary" data-customer-edit="'+esc(name)+'">修改客戶資料</button></section>';
 const customerPriceList=block('ERP 客戶使用產品及售價',related.customerPrices,x=>
  '<div class="customer360-entry"><strong>'+esc(x.productName||x.supplierPartNo)+'</strong>'+
  '<div class="sub">供應商：'+esc(x.supplierName||x.supplierShortName)+'　｜　供應商品號：'+esc(x.supplierPartNo)+'</div>'+
  '<div class="sub">客戶品號：'+esc(x.customerPartNo||'—')+'　｜　售價：'+esc(formatErpPrice(x.price))+'／'+esc(x.unit||'單位')+'</div></div>',
  '此客戶沒有已確認售價');
 const quotes=block('報價單',related.quotes,q=>
  '<div class="customer360-entry"><strong>'+esc(q.fields?.qdNo||'未編號')+'</strong><div class="sub">'+esc(q.fields?.qdDate||'未設定日期')+'</div><button type="button" class="secondary" data-customer-quote="'+esc(q.id)+'">開啟報價</button></div>','尚無報價單');
 const projects=block('專案追蹤',related.projects,p=>
  '<div class="customer360-entry"><strong>'+esc(p.name||'未命名專案')+'</strong><div class="sub">階段：'+esc(p.stage||'—')+'　進度：'+esc(projectProgress(p).progress||p.progress||'—')+'</div><div class="sub">下次追蹤：'+esc(p.followDate||'未設定')+'</div><button type="button" class="secondary" data-customer-project="'+esc(p.id)+'">查看追蹤</button></div>','尚無專案');
 const todos=block('待辦行事曆',related.todos.slice().sort((a,b)=>String(a.date||'').localeCompare(String(b.date||''))),t=>
  '<div class="customer360-entry"><strong>'+esc(t.text||'未命名待辦')+'</strong><div class="sub">'+esc(t.date||'未指定日期')+'　'+esc(t.time||'')+'　'+(t.done?'已完成':'待處理')+'</div><button type="button" class="secondary" data-customer-todo="'+esc(t.id)+'">查看待辦</button></div>','尚無客戶相關待辦');
 const timelineHtml=block('往來時間軸（最近 30 筆有日期資料）',timeline,x=>'<div class="customer360-entry"><small>'+esc(x.date+'｜'+x.label)+'</small><button type="button" class="secondary" data-customer-'+x.target+'="'+esc(x.id)+'">'+esc(x.title)+'</button></div>','尚無有日期的往來資料');
 const content=$('customer360Content'),sections=[['basic','基本資料',customerInfoHtml],['products','產品',customerPriceList],['records','紀錄',timelineHtml+quotes+projects+todos]];
 content.innerHTML='<div class="customer-section-tabs" role="tablist" aria-label="客戶資料分類">'+sections.map(([key,label])=>
  '<button class="secondary" type="button" role="tab" id="customer-section-'+key+'" aria-controls="customer-pane-'+key+'" data-customer-section="'+key+'">'+label+'</button>').join('')+
  '</div><div class="customer360-badges">'+metrics.map(x=>'<span class="pill">'+esc(x[0])+' '+x[1]+' 筆</span>').join('')+'</div>'+
  sections.map(([key,,html])=>'<div id="customer-pane-'+key+'" role="tabpanel" aria-labelledby="customer-section-'+key+'" tabindex="0" hidden>'+html+'</div>').join('');
 const tabs=Array.from(content.querySelectorAll('[data-customer-section]'));
 const select=key=>{for(const tab of tabs){const selected=tab.dataset.customerSection===key;tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1;$(tab.getAttribute('aria-controls')).hidden=!selected;}};
 select(sections.some(([key])=>key===section)?section:'basic');
 for(const [index,tab] of tabs.entries()){
  tab.onclick=()=>select(tab.dataset.customerSection);
  tab.onkeydown=e=>{
   const next=({ArrowLeft:(index+tabs.length-1)%tabs.length,ArrowRight:(index+1)%tabs.length,Home:0,End:tabs.length-1})[e.key];
   if(next===undefined)return;
   e.preventDefault();select(tabs[next].dataset.customerSection);tabs[next].focus();
  };
 }
 $('customerListCard').hidden=true;
 $('customer360').hidden=false;
 $('customer360').scrollIntoView({block:'start'});
 const shortcut=document.createElement('div');shortcut.className='actions';
 for(const [kind,label] of [['note','＋記事'],['order','＋訂貨'],['task','＋任務'],['quote','＋報價']]){
  const btn=document.createElement('button');btn.type='button';btn.className='secondary';btn.textContent=label;btn.onclick=()=>startQuick(kind,{customer:name});shortcut.append(btn);
 }
 $('customer360Content').prepend(shortcut);

}
const QUICK_PREF='honbin_crm_quick_workspace_v1';
const quickKey=(kind,key,record)=>kind==='product'?JSON.stringify([kind,productModel(record),productSupplier(record),productName(record)]):kind==='supplier'?JSON.stringify([kind,supplierName(record)]):JSON.stringify([kind,String(key)]);
function quickPrefs(){const p=read(QUICK_PREF,{});return {recent:Array.isArray(p.recent)?p.recent:[],pins:Array.isArray(p.pins)?p.pins:[]};}
function writeQuick(value){try{localStorage.setItem(QUICK_PREF,JSON.stringify(value));return true;}catch{return false;}}
function rememberQuick(kind,key,record){
 if(!record||!['customer','product','supplier','note','quote'].includes(kind))return;
 const p=quickPrefs(),id=quickKey(kind,key,record);
 p.recent=[id,...p.recent.filter(x=>x!==id)].slice(0,30);writeQuick(p);
}
// Keep this index in memory only. Compare the exact current local snapshots,
 // including restore, import, clearing and another tab's synchronous writes.
 const rawStore=raw;
 const quickDataKeys=[KEYS.master,KEYS.crm,KEYS.quotes,KEYS.notes];
 const quickToken=value=>norm(String(value??'').normalize('NFKC'));
 let quickIndexMemo=null;
 function quickSearchIndex(){
  let raw;
  try{raw=quickDataKeys.map(k=>rawStore(k));}catch{quickIndexMemo=null;return {items:[],byId:new Map()};}
  if(quickIndexMemo&&raw.every((value,i)=>value===quickIndexMemo.raw[i]))return quickIndexMemo;
  const [master,crm,quotes,notes]=raw.map(value=>{try{return JSON.parse(value);}catch{return null;}});
  const list=value=>Array.isArray(value)?value:[];
  const items=[],byId=new Map();
  const add=(kind,key,record,title,more='')=>{
   if(!record||!String(title||'').trim())return;
   const id=quickKey(kind,key,record),row={kind,key,id,title,search:quickToken(title+' '+more)};
   items.push(row);byId.set(id,row);
  };
  const localCustomers=new Map();
  for(const c of [...list(crm?.customers),...list(master?.customers)])if(c&&norm(c.name))localCustomers.set(norm(c.name),c);
  for(const c of localCustomers.values())add('customer',c.name,c,shortIdentity('customer',c.name),c.name);
  // Product/supplier indices still refer to the true source array after invalid rows.
  list(master?.products).forEach((p,i)=>{if(p)add('product',i,p,productName(p),[productModel(p),productSupplier(p)].join(' '));});
  list(master?.suppliers).forEach((p,i)=>{if(p)add('supplier',i,p,shortIdentity('supplier',supplierName(p)),supplierName(p));});
  list(quotes).forEach(q=>{if(q)add('quote',q.id,q,q.fields?.qdNo,(q.fields?.qdCustomer||'')+' '+shortIdentity('customer',q.fields?.qdCustomer));});
  list(notes).forEach(n=>{if(n&&!n.deletedAt)add('note',n.id,n,noteHeading(n));});
  return quickIndexMemo={raw,items,byId};
 }
 function quickSearchResults(index,query,orderedKeys,limit=24){
  const result=[];
  if(query){
   for(const row of index.items)if(row.search.includes(query)){result.push(row);if(result.length===limit)break;}
  }else{
   for(const key of orderedKeys){const row=index.byId.get(key);if(row)result.push(row);if(result.length===limit)break;}
  }
  return result;
 }
 let quickMode='recent',quickTimer=0;
 function renderQuickSearch(){
  const input=$('localQuickQuery'),root=$('localQuickResults');if(!$('localQuickSearch').open)return;
  const token=quickToken(input.value),preferences=quickPrefs();
  const result=quickSearchResults(quickSearchIndex(),token,quickMode==='pinned'?preferences.pins:preferences.recent);
 const groups={customer:'客戶',product:'產品',supplier:'供應商',note:'隨手記',quote:'報價'};
 root.replaceChildren();
 if(!result.length){const line=document.createElement('p');line.className='muted';line.textContent=token?'沒有符合的本機資料。':'尚無此類捷徑；可搜尋條目後加入。';root.append(line);return;}
 for(const item of result){
  const line=document.createElement('div');line.className='actions';
  const open=document.createElement('button');open.className='secondary';open.type='button';open.textContent=groups[item.kind]+'｜'+item.title;
  open.onclick=()=>{
   const current=quickSearchIndex().byId.get(item.id);
   if(!current){renderQuickSearch();return;}
   $('localQuickSearch').open=false;
   if(current.kind==='customer'){openTab('customers');recordTrail=[listContext()];showCustomer360(current.key);updateFloatingBack();}
   else showRecord(current.kind,current.key);
  };
  const pin=document.createElement('button');pin.className='secondary';pin.type='button';pin.textContent=preferences.pins.includes(item.id)?'取消置頂':'置頂';pin.setAttribute('aria-label',pin.textContent+' '+item.title);
  pin.onclick=()=>{if(!quickSearchIndex().byId.has(item.id)){renderQuickSearch();return;}const p=quickPrefs();p.pins=p.pins.includes(item.id)?p.pins.filter(x=>x!==item.id):[item.id,...p.pins].slice(0,30);if(writeQuick(p))renderQuickSearch();else toast('裝置無法保存置頂。');};
  line.append(open,pin);root.append(line);
 }
}
$('homeLocalQuick').onclick=()=>{
 const toggle=$('localQuickSearch');toggle.open=!toggle.open;
 if(toggle.open)$('localQuickQuery').focus({preventScroll:true});
};
$('localQuickSearch').addEventListener('toggle',()=>{
 $('homeLocalQuick').setAttribute('aria-expanded',String($('localQuickSearch').open));
 if($('localQuickSearch').open)renderQuickSearch();
 else{clearTimeout(quickTimer);quickIndexMemo=null;$('localQuickResults').replaceChildren();}
});
window.addEventListener('storage',e=>{
 if(e.key===null||quickDataKeys.includes(e.key)){quickIndexMemo=null;renderQuickSearch();}
});
$('localQuickQuery').oninput=()=>{clearTimeout(quickTimer);quickTimer=setTimeout(renderQuickSearch,150);};
$('openSharedQuickSearch').onclick=()=>{
 const query=$('localQuickQuery').value.slice(0,100);
 $('localQuickSearch').open=false;openTab('cloud');
 // Same-origin iframe renders authorized cached results; do not expose titles
 // directly to the outer page or run Firestore search per keystroke.
 const send=()=>cloudFrame.contentWindow?.postMessage({type:'HONBIN_OPEN_CACHED_WORKSPACE_SEARCH',query},location.origin);
 send();
 if(!cloudDocument()?.getElementById('app'))cloudFrame.addEventListener('load',send,{once:true});
};
for(const [id,mode] of [['localQuickRecent','recent'],['localQuickPinned','pinned']])$(id).onclick=()=>{quickMode=mode;$('localQuickQuery').value='';renderQuickSearch();};

/* Input assistance: touch-friendly candidate list; users may still enter a new value. */
let quoteProductMemo=null;
const quoteProductKey=value=>norm(String(value??'').normalize('NFKC'));
function quoteProductIndex(){
 const master=raw(KEYS.master),quotes=raw(KEYS.quotes);
 if(quoteProductMemo?.master===master&&quoteProductMemo?.quotes===quotes)return quoteProductMemo;
 const index={master,quotes,names:[],models:[],byName:new Map(),byModel:new Map()};
 const add=(key,map,display,p)=>{
  const value=String(display||'').trim();if(!value)return;
  key.push(value);const id=quoteProductKey(value),rows=map.get(id)||[];
  rows.push(p);map.set(id,rows);
 };
 for(const p of productEntries()){
  add(index.names,index.byName,productName(p),p);add(index.models,index.byModel,productModel(p),p);
 }
 for(const q of getQuotes())for(const line of q.items||[])if(line.name)index.names.push(line.name);
 quoteProductMemo=index;return index;
}
function completeQuoteProduct(el){
 if(!el?.matches('.it-name,.it-model'))return;
 const item=el.closest('.items'),productValue=quoteProductKey(el.value);
 if(!item||!productValue)return;
 const index=quoteProductIndex(),byModel=el.classList.contains('it-model');
 let matches=(byModel?index.byModel:index.byName).get(productValue)||[];
 if(matches.length>1){
  const hint=quoteProductKey(item.querySelector(byModel?'.it-name':'.it-model')?.value);
  if(hint)matches=matches.filter(p=>quoteProductKey(byModel?productName(p):productModel(p))===hint);
 }
 if(matches.length!==1){if(matches.length>1)toast('有同名或同品號的多筆產品，請核對後自行填寫規格及單位。',{important:true});return;}
 const p=matches[0],fields={name:productName(p),model:productModel(p),spec:p.spec||p.specification||'',unit:p.unit??p.salesUnit??p.inventoryUnit??''};
 for(const [name,value] of Object.entries(fields)){const field=item.querySelector('.it-'+name);if(field&&!field.value.trim()&&value)field.value=value;}
 quoteEditorDirty=true;void saveQuoteLocalDraft();
}
function identityKindForInput(el){
 if(['qdCustomer','pCustomer','tCustomer','pdCustomer'].includes(el?.id))return 'customer';
 if(el?.id==='pdSupplier')return 'supplier';return '';
}
function candidateValues(el){
 const id=el.id||'',cls=el.classList;
 if(['qdCustomer','pCustomer','tCustomer','pdCustomer'].includes(id))return customerEntries().map(x=>x.name);
 if(id==='pdSupplier')return supplierEntries().map(supplierName);
 if(cls.contains('it-name'))return quoteProductIndex().names;
 if(id==='pdName')return productEntries().map(productName);
 if(cls.contains('it-model'))return quoteProductIndex().models;
 if(id==='pdModel')return productEntries().map(productModel);
 if(id==='qdDelivery')return getQuotes().map(q=>q.fields?.qdDelivery);
 if(id==='qdPayment')return getQuotes().map(q=>q.fields?.qdPayment);
 if(id==='pName')return getCRM().projects.map(p=>p.name);
 if(id==='tText')return getCRM().todos.map(t=>t.text);
 if(id==='cuContact')return customerEntries().map(c=>c.contact);
 if(id==='suContact')return supplierEntries().map(s=>s.contact);
 if(cls.contains('it-spec')||id==='pdSpec')return productEntries().map(p=>p.spec);
 return [];
}
let suggestionTarget=null,suggestionFrame=0,applyingSuggestion=false,suggestionFingerprint='',suggestionTouchClick=null;
function stopSuggestionTouchReplay(e){
 const tap=suggestionTouchClick;
 if(!tap||performance.now()>tap.until||!e.detail||Math.hypot(e.clientX-tap.x,e.clientY-tap.y)>12)return;
 e.preventDefault();e.stopImmediatePropagation();
}
function hideCandidates(){
 suggestionFingerprint='';
 if(suggestionFrame){cancelAnimationFrame(suggestionFrame);suggestionFrame=0;}
 $('smartSuggestions').hidden=true;$('smartSuggestions').replaceChildren();suggestionTarget=null;
}
function positionCandidates(){
 const field=suggestionTarget,box=$('smartSuggestions');
 if(!field||!field.isConnected||!field.getClientRects().length){hideCandidates();return;}
 const v=window.visualViewport,rect=field.getBoundingClientRect();
 const top=v?.offsetTop||0,left=v?.offsetLeft||0;
 const bottom=top+(v?.height||innerHeight),right=left+(v?.width||innerWidth);
 const below=bottom-rect.bottom-9,above=rect.top-top-9;
 if(rect.bottom<=top||rect.top>=bottom||rect.right<=left||rect.left>=right||Math.max(above,below)<44||right-left<64){
  box.hidden=true;return;
 }
 box.hidden=false;
 const width=Math.min(right-left-12,Math.max(rect.width,210));
 box.style.width=width+'px';
 box.style.left=Math.max(left+6,Math.min(rect.left,right-width-6))+'px';
 const desired=Math.min(232,box.scrollHeight+2);
 const down=below>=desired||below>=above;
 box.style.maxHeight=Math.min(232,down?below:above)+'px';
 box.style.top=(down?rect.bottom+3:rect.top-3-box.offsetHeight)+'px';
}
function queueCandidatePosition(){
 if(!suggestionTarget||suggestionFrame)return;
 suggestionFrame=requestAnimationFrame(()=>{suggestionFrame=0;if(suggestionTarget)positionCandidates();});
}
window.addEventListener('scroll',queueCandidatePosition,{passive:true});
window.addEventListener('resize',queueCandidatePosition,{passive:true});
window.visualViewport?.addEventListener('resize',queueCandidatePosition,{passive:true});
window.visualViewport?.addEventListener('scroll',queueCandidatePosition,{passive:true});
function showCandidates(el){
 if(applyingSuggestion)return;
 const values=[...new Set(candidateValues(el).filter(Boolean).map(x=>String(x).trim()))];
 if(!values.length){hideCandidates();return}
 const typed=norm(el.value),identityKind=identityKindForInput(el);
 const results=values.filter(v=>!typed||norm(v).includes(typed)||identityKind&&norm(shortIdentity(identityKind,v)).includes(typed)).sort((a,b)=>(norm(a).startsWith(typed)?0:1)-(norm(b).startsWith(typed)?0:1)||a.localeCompare(b,'zh-Hant')).slice(0,8);
 if(!results.length){hideCandidates();return}
 const box=$('smartSuggestions'),signature=JSON.stringify(results);
 if(suggestionTarget===el&&suggestionFingerprint===signature){positionCandidates();return;}
 const pick=v=>{
  if(suggestionTarget!==el||!el.isConnected||!el.getClientRects().length)return;
  applyingSuggestion=true;
  try{
   if(identityKind&&el.id)setBusinessField(el.id,v);else el.value=v;
   el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
   el.focus({preventScroll:true});
  }finally{hideCandidates();applyingSuggestion=false;}
 };
 box.replaceChildren(...results.map(v=>{
  const b=document.createElement('button');b.type='button';b.role='option';b.textContent=identityKind?shortIdentity(identityKind,v):v;
  let touch=null,recent=0;
  b.addEventListener('pointerdown',e=>{
   if(e.pointerType==='touch'){touch={id:e.pointerId,x:e.clientX,y:e.clientY};return;}
   e.preventDefault();
  });
  b.addEventListener('pointercancel',()=>{touch=null;});
  b.addEventListener('pointerup',e=>{
   const start=touch;touch=null;
   if(!start||e.pointerType!=='touch'||start.id!==e.pointerId||Math.hypot(e.clientX-start.x,e.clientY-start.y)>10)return;
   recent=Date.now();
   suggestionTouchClick={x:e.clientX,y:e.clientY,until:performance.now()+550};
   e.preventDefault();e.stopPropagation();pick(v);
  });
  b.addEventListener('mousedown',e=>e.preventDefault());
  b.onclick=()=>{if(Date.now()-recent>=800)pick(v);};
  return b;
 }));
 suggestionTarget=el;suggestionFingerprint=signature;positionCandidates();
}
$('quoteItems').addEventListener('change',e=>completeQuoteProduct(e.target));
document.addEventListener('focusin',e=>{if(e.target.matches('input')&&!e.target.matches('[type=date],[type=time],[type=number],[type=file]'))showCandidates(e.target)});
document.addEventListener('input',e=>{if(e.target===suggestionTarget||candidateValues(e.target).length)showCandidates(e.target)});
document.addEventListener('mousedown',stopSuggestionTouchReplay,true);
document.addEventListener('click',stopSuggestionTouchReplay,true);
document.addEventListener('pointerdown',e=>{suggestionTouchClick=null;if(!e.target.closest('#smartSuggestions')&&!e.target.closest('input'))hideCandidates()});
document.addEventListener('focusout',e=>{if(e.target===suggestionTarget)setTimeout(()=>{if(document.activeElement!==suggestionTarget)hideCandidates()},160)});

// ── Events ──
$('recordDetailBack').onclick=goBackView;
$('recordDetailEdit').onclick=editCurrentRecord;
$('recordDetailBody').onclick=e=>{const b=e.target.closest('[data-record-kind][data-record-id]');if(b)showRecord(b.dataset.recordKind,b.dataset.recordId)};
$('floatingGoBack').onclick=goBackView;
document.querySelectorAll('[data-tab]').forEach(b=>b.addEventListener('click',()=>{if(quickSession)finishQuick();searchRecordOpen=false;$('globalRecordBack').hidden=true;openTab(b.dataset.tab)}));
$('quoteSearch').addEventListener('input',renderQuotes);$('newQuote').onclick=()=>editQuote(null);$('quoteList').onclick=e=>{const b=e.target.closest('[data-quote]');if(b)showRecord('quote',b.dataset.quote)};
$('qdCustomer').addEventListener('change',()=>{const c=customerByName(field('qdCustomer'));if(c){if(!field('qdContact'))$('qdContact').value=c.contact||'';if(!field('qdTel'))$('qdTel').value=c.tel||'';if(!field('qdFax'))$('qdFax').value=c.fax||''}});
$('addQuoteItem').onclick=()=>{addItem();quoteEditorDirty=true;saveQuoteLocalDraft()};
$('resumeQuoteLocalDraft').onclick=resumeQuoteLocalDraft;
$('discardQuoteLocalDraft').onclick=()=>{if(confirm('捨棄本機報價草稿？正式報價不受影響。')){discardQuoteLocalDraft();quoteEditorDirty=false;}};
$('quoteEditor').addEventListener('input',()=>{quoteEditorDirty=true;saveQuoteLocalDraft()});
document.addEventListener('visibilitychange',()=>{if(document.hidden)saveQuoteLocalDraft()});
window.addEventListener('pagehide',saveQuoteLocalDraft);$('saveQuote').onclick=saveQuote;$('previewQuote').onclick=previewQuote;$('printQuote').onclick=printQuote;$('exportPdf').onclick=pdfQuote;$('hideQuotePreview').onclick=()=>$('quotePreview').hidden=true;$('cancelQuote').onclick=()=>{saveQuoteLocalDraft();if(quickSession?.kind==='quote'){finishQuick();return;}if(editorFromRecord?.kind==='quote')finishRecordEdit();else $('quoteEditor').hidden=true};
$('customerSearch').addEventListener('input',()=>{customerPage=0;renderCustomers()});$('previousCustomers').onclick=()=>stepCustomerPage(-1);$('nextCustomers').onclick=()=>stepCustomerPage(1);$('newCustomer').onclick=()=>editCustomer(null);$('customerList').onclick=e=>{const b=e.target.closest('[data-customer]');if(b){recordTrail=[listContext()];showCustomer360(b.dataset.customer);updateFloatingBack()}};$('closeCustomer360').onclick=goBackView;$('customer360Content').onclick=e=>{const t=e.target;if(t.closest('[data-customer-edit]')){editCustomer(t.closest('[data-customer-edit]').dataset.customerEdit);return}let b=t.closest('[data-customer-quote]');if(b){showRecord('quote',b.dataset.customerQuote);return}b=t.closest('[data-customer-project]');if(b){showRecord('project',b.dataset.customerProject);return}b=t.closest('[data-customer-todo]');if(b){const rec=todoItems().find(x=>String(x.id)===String(b.dataset.customerTodo));if(rec?.date){selectedDate=rec.date;monthDate=new Date(rec.date+'T12:00:00')}showRecord('todo',b.dataset.customerTodo)}};$('saveCustomer').onclick=saveCustomer;$('cancelCustomer').onclick=()=>{$('customerEditor').hidden=true;if(customerDetailEditing){customerDetailEditing=false;$('panel-customers').classList.remove('is-editing');if(customer360Name)showCustomer360(customer360Name);updateFloatingBack()}};
function shiftMonth(delta){const d=Math.max(1,Number(selectedDate.slice(-2))||1);monthDate=new Date(monthDate.getFullYear(),monthDate.getMonth()+delta,1);const max=new Date(monthDate.getFullYear(),monthDate.getMonth()+1,0).getDate();selectedDate=localDate(new Date(monthDate.getFullYear(),monthDate.getMonth(),Math.min(d,max)));renderCalendar()}
function selectMonth(y,m){const day=Math.min(Number(selectedDate.slice(-2))||1,new Date(y,m+1,0).getDate());monthDate=new Date(y,m,1);selectedDate=localDate(new Date(y,m,day));renderCalendar()}
const yr=$('calendarYear'),mo=$('calendarMonth');for(let y=1980;y<=2100;y++){const o=document.createElement('option');o.value=String(y);o.textContent=y+' 年';yr.appendChild(o)}
for(let m=1;m<=12;m++){const o=document.createElement('option');o.value=String(m);o.textContent=m+' 月';mo.appendChild(o)}
yr.onchange=()=>selectMonth(Number(yr.value),monthDate.getMonth());mo.onchange=()=>selectMonth(monthDate.getFullYear(),Number(mo.value)-1);
$('calendarToday').onclick=()=>{selectedDate=localDate();monthDate=new Date();renderCalendar()};
let swipeStart=null;
$('calendarSwipeArea').addEventListener('touchstart',e=>{if(e.touches.length===1)swipeStart={x:e.touches[0].clientX,y:e.touches[0].clientY}},{passive:true});
$('calendarSwipeArea').addEventListener('touchend',e=>{if(!swipeStart||!e.changedTouches.length)return;const dx=e.changedTouches[0].clientX-swipeStart.x,dy=e.changedTouches[0].clientY-swipeStart.y;swipeStart=null;if(Math.abs(dx)>=55&&Math.abs(dx)>Math.abs(dy)*1.3)shiftMonth(dx<0?1:-1)},{passive:true});
$('prevMonth').onclick=()=>shiftMonth(-1);$('nextMonth').onclick=()=>shiftMonth(1);$('newTodo').onclick=()=>editTodo(null);$('todoList').onchange=e=>{if(e.target.matches('[data-complete]'))toggleTodo(e.target.dataset.complete,e.target.checked)};$('todoList').onclick=e=>{const b=e.target.closest('[data-todo]');if(b)showRecord('todo',b.dataset.todo)};$('saveTodo').onclick=saveTodo;$('cancelTodo').onclick=()=>{if(editorFromRecord?.kind==='todo')finishRecordEdit();else {$('todoEditor').hidden=true;$('panel-calendar').classList.remove('is-editing')}};
$('projectSearch').addEventListener('input',renderProjects);$('newProject').onclick=()=>editProject(null);$('projectList').onclick=e=>{const b=e.target.closest('[data-project]');if(b)showRecord('project',b.dataset.project)};$('saveProject').onclick=saveProject;$('cancelProject').onclick=()=>{if(editorFromRecord?.kind==='project')finishRecordEdit();else $('projectEditor').hidden=true};
$('supplierSearch').oninput=renderSuppliers;$('newSupplier').onclick=()=>editSupplier(null);$('supplierList').onclick=e=>{const b=e.target.closest('[data-supplier-browse]');if(b){
 const item=getMaster().suppliers[Number(b.dataset.supplierBrowse)];if(item){const origin=listContext();$('productSearch').value=supplierName(item);openTab('products');recordTrail.push(origin);updateFloatingBack()}return}
 const edit=e.target.closest('[data-supplier]');if(edit)showRecord('supplier',edit.dataset.supplier)};$('saveSupplier').onclick=saveSupplier;$('cancelSupplier').onclick=()=>{if(editorFromRecord?.kind==='supplier')finishRecordEdit();else $('supplierEditor').hidden=true};
$('productSearch').oninput=renderProducts;$('newProduct').onclick=()=>editProduct(null);$('productList').onclick=e=>{
 const next=e.target.closest('[data-product-more]');
 if(next){const key=next.dataset.productMore;const current=productVisibleCount.get(key)||productGroupCap;
  productVisibleCount.set(key,current+productGroupCap);renderProducts();
  const group=[...$('productList').querySelectorAll('.supplierGroup')].find(node=>node.dataset.supplierGroup===key);
  group?.querySelectorAll('[data-product]')[current]?.focus({preventScroll:true});return;}
 const b=e.target.closest('[data-product]');if(b)showRecord('product',b.dataset.product);
};$('saveProduct').onclick=saveProduct;$('cancelProduct').onclick=()=>{if(editorFromRecord?.kind==='product')finishRecordEdit();else $('productEditor').hidden=true};
$('noteSearch').oninput=renderNotes;
$('newNote').onclick=()=>editNote(null);
$('noteTrash').onclick=()=>{showQuickNoteTrash=!showQuickNoteTrash;$('noteSearch').value='';renderNotes();};
$('noteList').onclick=e=>{const r=e.target.closest('[data-restore-note]');if(r){restoreQuickNote(r.dataset.restoreNote);return;}const b=e.target.closest('[data-note]');if(b)showRecord('note',b.dataset.note)};
$('saveNote').onclick=saveNote;$('cancelNote').onclick=cancelNote;
$('recordDetailDelete').onclick=deleteViewedNote;
$('recordDetailCopyQuote').onclick=copyViewedQuote;
$('downloadBackup').onclick=backup;$('restoreBackup').onclick=restore;
function memberMasterModel(){
 const format='honbin-crm-member-master', limit=20000;
 const names=['customers','suppliers','products'];
 const fields={customers:{name:150,shortName:80},suppliers:{name:150,shortName:80},products:{name:150,model:100,supplierName:150,customerName:150,unit:20}};
 const key=s=>String(s??'').normalize('NFKC').trim().toLowerCase().replace(/[\s　]+/g,'');
 const obj=o=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&[Object.prototype,null].includes(Object.getPrototypeOf(o));
 const str=(v,n)=>typeof v==='string'&&v.trim().length<=n&&!/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u.test(v)?v.trim():'';
 const arr=v=>Array.isArray(v)?v:[];
 const sameKeys=(a,b)=>Object.keys(a).length===b.length&&b.every(k=>Object.prototype.hasOwnProperty.call(a,k));
 const productKey=p=>JSON.stringify(p.model?[key(p.supplierName),key(p.model)]:[key(p.supplierName),'',key(p.name),key(p.customerName)]);
 const supplierName=x=>x?.name||x?.supplierName||x?.company;
 function aliases(rows){
   const m=new Map();
   const put=(x,n)=>{const k=key(x);if(!k)return;if(!m.has(k))m.set(k,n);else if(m.get(k)!==n)m.set(k,'');};
   rows.forEach(r=>{put(r.name,r.name);put(r.shortName,r.name);});
   return val=>m.get(key(val))||'';
 }
 function make(master={},customersSource=[]){
   const records={};for(const kind of ['customers','suppliers']){
    const used=new Set(),source=kind==='customers'?arr(customersSource):arr(master.suppliers);
    records[kind]=source.flatMap(x=>{
      const name=str(kind==='suppliers'?supplierName(x):x?.name,150), k=key(name);
      if(!k||used.has(k))return [];
      used.add(k);return [{name,shortName:str(x?.shortName||x?.alias||x?.abbreviation,80)}];
    });
   }
   const findSupplier=aliases(records.suppliers),findCustomer=aliases(records.customers),seen=new Set();
   records.products=arr(master.products).flatMap(x=>{
    const model=str(x?.model||x?.productNo||x?.partNo||x?.code,100);
    const name=str(x?.name||x?.productName||x?.materialName,150)||model;
    if(!name)return [];
    const product={name,model,supplierName:findSupplier(x?.supplierName||x?.supplier||x?.supplierShortName),
      customerName:findCustomer(x?.customerName||x?.customer),unit:str(x?.unit||x?.salesUnit||x?.inventoryUnit,20)};
    const k=productKey(product);if(seen.has(k))return [];seen.add(k);return [product];
   });
   return validate({format,version:1,...records});
 }
 function validate(x){
   if(!obj(x)||!sameKeys(x,['format','version',...names])||x.format!==format||x.version!==1)throw Error('請選擇「鴻繽 CRM 成員主資料」檔，不可用整份備份。');
   const out={format,version:1};
   for(const k of names){
    if(!Array.isArray(x[k])||x[k].length>limit)throw Error('檔案的資料筆數或格式不正確。');
    const seen=new Set(),cols=Object.keys(fields[k]);
    out[k]=x[k].map(r=>{
      if(!obj(r)||!sameKeys(r,cols))throw Error('檔案含非基本資料欄位，未匯入。');
      const row={};
      for(const c of cols){
       if(typeof r[c]!=='string'||r[c]!==str(r[c],fields[k][c]))throw Error('有欄位超長或格式不正確，未匯入。');
       row[c]=r[c];
      }
      const id=k==='products'?productKey(row):key(row.name);
      if(!key(row.name)||seen.has(id))throw Error('檔案有重複或空白資料，未匯入。');
      seen.add(id);return row;
    });
   }
   const sup=new Set(out.suppliers.map(x=>key(x.name))),cust=new Set(out.customers.map(x=>key(x.name)));
   if(out.products.some(p=>(p.supplierName&&!sup.has(key(p.supplierName)))||(p.customerName&&!cust.has(key(p.customerName)))))throw Error('產品與公司對應不完整，未匯入。');
   return out;
 }
 function merge(input,current={},existingCustomers=[]){
   const v=validate(input), next={...current},added={},skipped={};
   const resolveSupplier=aliases([...arr(current.suppliers).map(s=>({name:supplierName(s),shortName:s?.shortName})),...v.suppliers]);
   const canonicalSupplier=p=>{const n=p.supplierName||p.supplier||p.supplierShortName;return resolveSupplier(n)||n;};
   const known={
    customers:new Set([...arr(current.customers),...arr(existingCustomers)].map(x=>key(x?.name))),
    suppliers:new Set(arr(current.suppliers).map(x=>key(supplierName(x)))),
    products:new Set(arr(current.products).filter(x=>x&&typeof x==='object').map(x=>productKey({
      model:x.model||x.productNo||x.partNo||x.code,name:x.name||x.productName||x.materialName,
      supplierName:canonicalSupplier(x),customerName:x.customerName||x.customer
    })))
   };
   for(const k of names){
    const incoming=v[k].filter(x=>!known[k].has(k==='products'?productKey(x):key(x.name)));
    next[k]=[...arr(current[k]),...incoming];added[k]=incoming.length;skipped[k]=v[k].length-incoming.length;
   }
   return {next,added,skipped,total:names.reduce((n,k)=>n+added[k],0)};
 }
 return Object.freeze({make,validate,merge,names});
}
// Member master transfer: one allowlisted device file; no sync or price service.
const crmMemberMaster=memberMasterModel();
let crmMemberImportPreview=null,crmMemberExportPreview=null,crmMemberImportSequence=0,crmMemberApplying=false;
const crmMemberNames={customers:'客戶',suppliers:'供應商',products:'產品'};
const memberCounts=m=>crmMemberMaster.names.map(k=>crmMemberNames[k]+' '+(Array.isArray(m[k])?m[k].length:m[k])+' 筆').join('、');
const memberStatus=msg=>{$('memberMasterStatus').textContent=msg;};
$('memberMasterExportPreview').onclick=()=>{
 try{
  crmMemberExportPreview=crmMemberMaster.make(getMaster(),customerEntries());
  $('memberMasterExportSave').disabled=!crmMemberMaster.names.some(k=>crmMemberExportPreview[k].length);
  memberStatus('可匯出：'+memberCounts(crmMemberExportPreview)+'。不含成本、售價、報價或私人記事。');
 }catch(e){crmMemberExportPreview=null;$('memberMasterExportSave').disabled=true;memberStatus(e.message);}
};
$('memberMasterExportSave').onclick=()=>{
 if(!crmMemberExportPreview)return;
 downloadBlob(new Blob([JSON.stringify(crmMemberExportPreview)],{type:'application/json'}),'鴻繽CRM_成員主資料_無價格_'+localDate()+'.json');
 crmMemberExportPreview=null;$('memberMasterExportSave').disabled=true;
 memberStatus('檔案已產生。請只交給需要此資料的成員，不要公開分享。');
};
$('memberMasterFile').onchange=()=>{crmMemberImportSequence++;crmMemberImportPreview=null;$('memberMasterImportApply').disabled=true;memberStatus('選好檔案後，請先按「預覽匯入」。');};
$('memberMasterImportPreview').onclick=async()=>{
 if(crmMemberApplying)return;
 const seq=++crmMemberImportSequence;
 const input=$('memberMasterFile'),file=input.files[0];crmMemberImportPreview=null;$('memberMasterImportApply').disabled=true;
 if(!file){memberStatus('請先選擇成員主資料檔。');return;}
 const revision=deviceState.revision;
 try{
  if(file.size>8*1024*1024)throw Error('檔案過大，未匯入。');
  const data=JSON.parse(await file.text());
  if(seq!==crmMemberImportSequence||input.files[0]!==file)return;
  if(revision!==deviceState.revision){memberStatus('本機資料有變更，請再預覽一次。');return;}
  const plan=crmMemberMaster.merge(data,getMaster(),customerEntries());
  crmMemberImportPreview={plan,revision,file};$('memberMasterImportApply').disabled=!plan.total;
  memberStatus('新增：'+memberCounts(plan.added)+'。已存在、不覆蓋：'+memberCounts(plan.skipped)+'。尚未寫入。');
 }catch(e){
  if(seq!==crmMemberImportSequence)return;
  memberStatus(e instanceof SyntaxError?'檔案不是正確的成員主資料 JSON，未匯入。':e.message);
 }
};
$('memberMasterImportApply').onclick=async()=>{
 const p=crmMemberImportPreview;
 if(crmMemberApplying||!p?.plan.total)return;
 if(p.revision!==deviceState.revision||p.file!==$('memberMasterFile').files[0]){
   crmMemberImportPreview=null;$('memberMasterImportApply').disabled=true;memberStatus('資料有變更，請重新預覽。');return;
 }
 crmMemberApplying=true;$('memberMasterImportApply').disabled=true;
 try{
  if(!await saveRaw({[KEYS.master]:JSON.stringify(p.plan.next)},false)){
   crmMemberImportPreview=null;memberStatus('未完成匯入。請重新整理 CRM，再預覽一次。');return;
  }
  crmMemberImportPreview=null;fillCustomerNames();memberStatus('已加到這台手機：'+memberCounts(p.plan.added)+'。Lot、訂貨、報價等功能可直接使用候選。');
 }finally{crmMemberApplying=false;}
};

$('erpImportFile').onchange=()=>{erpPending=null;$('erpApplyImport').disabled=true;$('erpBackupConfirmed').checked=false;$('erpImportStatus').textContent='已選擇匯入檔，請按預覽';};
$('erpPreviewImport').onclick=previewErpData;$('erpApplyImport').onclick=applyErpData;
$('resetScope').onchange=resetScopeChange;$('resetPhrase').oninput=updateResetReady;
$('resetBackupConfirmed').onchange=updateResetReady;$('resetCrmData').onclick=clearCrmData;
window.addEventListener('beforeunload',()=>{if(lastPdfUrl)URL.revokeObjectURL(lastPdfUrl)});

window.addEventListener('resize',fitLegacyQuotePreview);
document.addEventListener('keydown',e=>{
  if(e.key!=='Enter'||e.shiftKey||e.ctrlKey||e.altKey||e.metaKey||e.isComposing||e.keyCode===229)return;
  const el=e.target;
  if(!(el instanceof HTMLElement)||!el.matches('input:not([type="submit"]):not([type="button"]),select'))return;
  const form=el.closest('.editor');
  if(!form||form.hidden||form.closest('[hidden]'))return;
  const nodes=[...form.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="file"]),select,textarea')].filter(n=>!n.disabled&&n.getClientRects().length);
  if(form.id==='quoteEditor'&&!$('panel-quotes').classList.contains('quick-quote')){
   const legacy=['qdNo','qdDate','qdCustomer','qdContact','qdTel','qdFax','qdDelivery','qdPayment','qdPlace','qdValid','qdSales','qdSalesTel','qdNotes'];
   const rank=new Map(legacy.map((id,i)=>[id,i]));nodes.sort((a,b)=>(rank.get(a.id)??100)-(rank.get(b.id)??100));
  }
  const i=nodes.indexOf(el);if(i<0)return;
  const next=nodes[i+1]||form.querySelector('.actions button:not([disabled])');
  if(!next)return;
  e.preventDefault();next.focus();
  if(next.matches('input[type="text"],input:not([type])')&&typeof next.select==='function')next.select();
},true);

let quickSession=null,homeSummary=null;
function requestHomeSummary(){
 if(homeSummary)paintHomeSummary(homeSummary);
 document.getElementById('cloudWorkspace')?.contentWindow?.postMessage({type:'HONBIN_HOME_SUMMARY_ONLY'},location.origin);
}
function paintHomeSummary(summary){
 for(const [id,value] of [['homeOpenTasks',summary.open],['homeLateOrders',summary.orders],['homeOverdue',summary.overdue],['homeUnreadCount',summary.unread]]){
  $(id).textContent=Number.isSafeInteger(value)&&value>=0?String(value):'—';
 }
 $('homeUnread').hidden=!(summary.unread>0);$('homeUnread').textContent=summary.unread>0?String(summary.unread):'';
 $('homeAsOf').textContent=summary.at>0?'已讀資料 · '+new Date(summary.at).toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit'}):'尚未讀取';
}
function cloudPost(type,data={}){
 $('cloudWorkspace')?.contentWindow?.postMessage({type,...data},location.origin);
}
let lotSuppliersMemo=null;
window.honbinRecordCandidates=(type,term,exact=false)=>{
 if(currentTab!=='cloud'||!['customer','product','supplier'].includes(type)||typeof term!=='string'||term.length>120)return [];
 const q=norm(term);
 if(type==='supplier')return supplierEntries().filter(x=>!q||[supplierName(x),shortBusinessName(supplierName(x)),x.shortName].map(norm).some(k=>exact?k===q:k.includes(q))).slice(0,40).map(x=>({value:supplierName(x),label:shortIdentity('supplier',supplierName(x)),keys:[x.shortName]}));
 const {rows}=catalogLookup(type,term,'',true,exact);
 return type==='customer'?rows.map(([name,alt])=>({value:name,label:shortIdentity('customer',name),keys:[alt]})):
   rows.map(([name,code,unit,supplier])=>({value:code||name,label:[code||name,code&&code!==name?name:'',shortIdentity('supplier',supplier)].filter(Boolean).join('｜'),keys:[name,unit,supplier,shortIdentity('supplier',supplier)],unit,supplier}));
};
window.honbinLotMasterCandidates=window.honbinRecordCandidates;
window.honbinLotSupplierFor=code=>{
 if(currentTab!=='cloud'||typeof code!=='string'||code.length>100)return '';
 const key=x=>String(x??'').normalize('NFKC').trim().toLocaleLowerCase('zh-TW');
 const masterRaw=raw(KEYS.master);
 if(!lotSuppliersMemo||lotSuppliersMemo.raw!==masterRaw){
  const values=new Map();
  for(const product of getMaster().products){
   if(!product||typeof product!=='object')continue;
   const model=key(productModel(product));if(!model)continue;
   const name=productSupplier(product),k=key(name);
   if(!values.has(model))values.set(model,{k,name});
   else if(values.get(model)?.k!==k)values.set(model,null);
  }
  lotSuppliersMemo={raw:masterRaw,values};
 }
 return lotSuppliersMemo.values.get(key(code))?.name||'';
};
let quickCatalogMemo=null;
function catalogLookup(kind,query,customer,all,exact=false){
 const term=norm(String(query||'').normalize('NFKC')),who=norm(String(customer||'').normalize('NFKC'));
 const key=x=>norm(String(x??'').normalize('NFKC'));
 const masterRaw=raw(KEYS.master),crmRaw=raw(KEYS.crm);
 if(!quickCatalogMemo||quickCatalogMemo.masterRaw!==masterRaw||quickCatalogMemo.crmRaw!==crmRaw){
  quickCatalogMemo={masterRaw,crmRaw,customers:customerEntries().map(c=>({
   row:[String(c.name).slice(0,130),String(c.shortName??c.alias??c.abbreviation??'').slice(0,80)],
   keys:[c.name,shortBusinessName(c.name),c.shortName,c.alias,c.abbreviation,c.customerCode,c.code].map(key).filter(Boolean)
  })),products:getMaster().products.filter(p=>p&&typeof p==='object').map(p=>{
   const who=String(p.customerName??p.customer??'').slice(0,130),name=productName(p),model=productModel(p);
   return {who:key(who),row:[name,model,String(p.unit??p.salesUnit??p.inventoryUnit??'').slice(0,20),productSupplier(p),who],
    keys:[name,model,p.customerModel,p.supplierModel,p.code].map(key).filter(Boolean)};
  })};
 }
 const matches=entry=>!term||entry.keys.some(x=>exact?x===term:x.includes(term));
 if(kind==='customer')return {rows:quickCatalogMemo.customers.filter(matches).slice(0,35).map(x=>x.row),common:false};
 const common=[],others=[];let hasCommon=false;
 for(const p of quickCatalogMemo.products){
  const preferred=!!who&&p.who===who;
  if(preferred)hasCommon=true;
  if(!matches(p))continue;
  const bucket=preferred?common:others;
  if(bucket.length<35)bucket.push(p.row);
 }
 const rows=hasCommon&&!all?common:[...common,...others].slice(0,35);
 return {rows,common:hasCommon};
}
let partMasterLoader=null,partMasterInstance=null;
function allowPartMaster(source){
 return currentTab==='cloud'&&source===$('cloudWorkspace').contentWindow&&!backupHostMode;
}
window.honbinPartMaster=async source=>{
 if(!allowPartMaster(source)||!window.crypto?.subtle)throw Error('請從 CRM 雲端記事開啟。');
 if(!partMasterLoader)partMasterLoader=import('./crm-part-master-adapter.mjs?v=20261208-partLinks1').catch(err=>{partMasterLoader=null;throw err;});
 const {partMasterAdapter}=await partMasterLoader;
 if(!allowPartMaster(source))throw Error('雲端工作區已離開。');
 if(!partMasterInstance)partMasterInstance=partMasterAdapter({allowed:()=>allowPartMaster(source),readMaster:()=>{
  const m=getMaster();
  return {revision:raw(KEYS.master),customers:m.customers,products:m.products,customerPrices:m.customerPrices};
 }});
 const result=await partMasterInstance.load();
 if(!allowPartMaster(source))throw Error('雲端工作區已離開。');
 return result;
};
window.honbinOpenLinkedMaster=async(source,kind,id)=>{
 if(!allowPartMaster(source)||!['customer','product'].includes(kind)||!/^([CP])_[a-f0-9]{64}$/.test(id))return false;
 const master=await window.honbinPartMaster(source);
 if(!allowPartMaster(source))return false;
 const from=listContext();
 if(kind==='customer'){
  const entity=master.customers.find(r=>r.id===id);
  if(!entity||!customerByName(entity.name))return false;
  openTab('customers');recordTrail.push(from);showCustomer360(entity.name);updateFloatingBack();return true;
 }
 const entity=master.items.find(r=>r.id===id);
 if(!entity)return false;
 const m=getMaster().products,matched=m.map((x,i)=>[x,i]).filter(([x])=>productModel(x)===entity.code&&productName(x)===entity.name&&
  (productSupplier(x)||String(x.supplierShortName||'').trim())===entity.vendor);
 if(matched.length!==1)return false;
 openTab('products');recordTrail.push(from);showRecord('product',matched[0][1],false);updateFloatingBack();return true;
};
function quickFormContext(context){
 const customer=context.customer?String(context.customer).slice(0,130):'';
 const product=context.product||null;
 const alias=customer&&norm(customer);
 return {customer,product:product?{name:productName(product),model:productModel(product),unit:String(product.unit??product.salesUnit??product.inventoryUnit??'').slice(0,20),supplier:productSupplier(product)}:null,
  customers:customerEntries().slice(0,35).map(c=>[String(c.name).slice(0,130),String(c.shortName??c.alias??c.abbreviation??'').slice(0,80)]),
  products:getMaster().products.filter(Boolean).slice(0,35).map(p=>[productName(p),productModel(p),String(p.unit??p.salesUnit??p.inventoryUnit??'').slice(0,20),productSupplier(p),String(p.customerName??p.customer??'').slice(0,130)])};
}
function startQuick(kind,context={}){
 if(!['note','order','task','quote'].includes(kind))return;
 if(quickSession){toast('請先返回或保存目前的快速作業。');return;}
 const previous={tab:currentTab,scroll:window.scrollY,record:recordView?{...recordView}:null,customer:currentTab==='customers'&&!$('customer360').hidden?customer360Name:null};
 quickSession={kind,previous,id:crypto.randomUUID(),context:quickFormContext(context)};
 document.documentElement.classList.add('crm-quick-mode');
 if(kind==='quote'){
  openTab('quotes');editQuote(null);$('panel-quotes').classList.add('quick-quote');
  $('quickQuoteBack').hidden=false;$('quickQuoteDraft').hidden=false;$('quoteEditorTitle').textContent='快速報價';$('quoteAdvanced').open=false;
  if(context.customer){setBusinessField('qdCustomer',context.customer);$('qdCustomer').dispatchEvent(new Event('change'));}
  if(context.product){const p=quickSession.context.product;$('quoteItems').replaceChildren();addItem({name:p.name,model:p.model,unit:p.unit});}
  return;
 }
 openTab('cloud');$('panel-cloud').classList.add('quick-entry-host');$('quickBridgeCancel').hidden=false;
 $('quickBridgeStatus').hidden=false;$('quickBridgeStatus').textContent='正在開啟表單…';
 const request=quickSession;
 function deliver(){if(quickSession===request)cloudPost('HONBIN_QUICK_ENTRY',{id:request.id,kind:request.kind,context:request.context});}
 deliver();
 const timeout=setTimeout(()=>{if(quickSession===request&&!request.ready)$('quickBridgeStatus').textContent='請先登入或等待既有雲端工作區就緒。';},1800);
 request.retry=deliver;request.timer=timeout;
}
function finishQuick(){
 if(!quickSession)return;
 const {previous,kind,id,timer}=quickSession;clearTimeout(timer);if(kind==='quote')saveQuoteLocalDraft();
 quickSession=null;document.documentElement.classList.remove('crm-quick-mode');$('quoteAdvanced').open=false;
 if(kind!=='quote')cloudPost('HONBIN_QUICK_CANCEL',{id});
 $('panel-cloud').classList.remove('quick-entry-host');$('panel-quotes').classList.remove('quick-quote');
 $('quickBridgeCancel').hidden=true;$('quickBridgeStatus').hidden=true;$('quickQuoteBack').hidden=true;$('quickQuoteDraft').hidden=true;
 $('quoteEditor').hidden=true;$('quotePreview').hidden=true;
 openTab(previous.tab);
 if(previous.customer)showCustomer360(previous.customer);
 else if(previous.record)showRecord(previous.record.kind,previous.record.key,false);
 requestAnimationFrame(()=>window.scrollTo(0,previous.scroll||0));
}
function openHomeView(tab,metric=''){openTab('cloud');cloudPost('HONBIN_HOME_OPEN_VIEW',{tab,metric});}
$('settingsGoBackups').onclick=()=>openTab('backup');
for(const btn of document.querySelectorAll('[data-cloud-setting]'))btn.onclick=()=>{
 openTab('cloud');cloudPost('HONBIN_CLOUD_SETTINGS_SECTION',{section:btn.dataset.cloudSetting});
};

$('quickBridgeCancel').onclick=finishQuick;
$('quickQuoteBack').onclick=()=>{if(quickSession?.kind==='quote'){saveQuoteLocalDraft();finishQuick();return;}$('cancelQuote').click();};
$('quickQuoteDraft').onclick=()=>{quoteEditorDirty=true;saveQuoteLocalDraft();};
$('homeNavigate').onclick=()=>quickSession?finishQuick():openTab('home');
$('homeSettings').onclick=()=>{if(quickSession)finishQuick();openTab('settings');};$('homeNotifications').onclick=()=>{if(quickSession)finishQuick();openHomeView('notifications');};
for(const button of document.querySelectorAll('[data-quick-kind]'))button.onclick=()=>startQuick(button.dataset.quickKind);
for(const button of document.querySelectorAll('[data-home-tab]'))button.onclick=()=>openTab(button.dataset.homeTab);
for(const button of document.querySelectorAll('[data-home-view]'))button.onclick=()=>openHomeView(button.dataset.homeView,button.dataset.homeMetric);
let searchOrigin=null,searchRecordScroll=0,pendingSearchScroll=null,globalSearchMode='all',globalSearchTicket=0,globalSearchTimer=0,globalRows=[],searchRecordOpen=false;
let manualSearchSession=0,manualSearchJob=null,manualSearchLimit=false,manualCloudReady=false;
const manualStatus=()=>$('manualNotesStatus');
function clearManualSearch({newSession=false}={}){
 if(manualSearchJob)clearTimeout(manualSearchJob.timer);
 manualSearchJob=null;manualStatus().textContent='';
 if(newSession){manualSearchSession++;manualSearchLimit=false;manualCloudReady=false;}
}
function paintManualSearch(query){
 const button=$('manualNotesMore');
 button.hidden=!manualCloudReady||!navigator.onLine||query.length<2||!['all','notes'].includes(globalSearchMode);
 button.disabled=!!manualSearchJob||manualSearchLimit;
}
$('manualNotesMore').onclick=()=>{
 const q=$('globalSearchInput').value.trim().slice(0,100);
 if(currentTab!=='search'||!manualCloudReady||!navigator.onLine||manualSearchJob||manualSearchLimit||q.length<2||!['all','notes'].includes(globalSearchMode))return;
 clearTimeout(globalSearchTimer);
 const ticket=++globalSearchTicket;
 const timer=setTimeout(()=>{if(manualSearchJob?.ticket!==ticket)return;manualSearchJob=null;manualStatus().textContent='這批尚未完成讀取，可稍後重試。';paintManualSearch(q);},12500);
 manualSearchJob={ticket,timer};
 manualStatus().textContent='只讀取目前記事簿一批（最多 10 筆），不搜尋全部雲端。';
 paintManualSearch(q);
 cloudPost('HONBIN_MANUAL_NOTES_NEXT',{ticket,searchSession:manualSearchSession,query:q,mode:globalSearchMode});
};
const resultLabels={customers:'客戶',products:'產品',notes:'共用記事／隨手記','private-notes':'私人記事',tasks:'任務',orders:'訂貨',quotes:'報價',suppliers:'供應商'};
const localSearchKinds={customer:'customers',product:'products',note:'notes',quote:'quotes',supplier:'suppliers'};
function useHomeSearch(){
 clearManualSearch({newSession:true});searchOrigin={tab:currentTab,scroll:window.scrollY};
 $('globalSearchInput').value=$('homeSearch').value;globalSearchMode='all';globalRows=[];
 openTab('search');renderGlobalSearch(true);$('globalSearchInput').focus();
}
function renderGlobalSearch(request=false){
 if(currentTab!=='search')return;
 const query=$('globalSearchInput').value.trim(),root=$('globalSearchResults');root.replaceChildren();paintManualSearch(query);
 const groups={};
 if(query){
  for(const item of quickSearchResults(quickSearchIndex(),quickToken(query),[],120)){
   const kind=localSearchKinds[item.kind];
   if(!kind||globalSearchMode!=='all'&&kind!==globalSearchMode)continue;
   (groups[kind]??=[]).push({kind,title:item.title,local:item});
  }
  for(const item of globalRows)if(globalSearchMode==='all'||item.kind===globalSearchMode||globalSearchMode==='notes'&&item.kind==='private-notes')(groups[item.kind]??=[]).push(item);
 }
 for(const [kind,group] of Object.entries(groups)){
  const heading=document.createElement('h3');heading.textContent=resultLabels[kind]||kind;root.append(heading);
  for(const item of group.slice(0,15)){
   const button=document.createElement('button');button.type='button';button.textContent=item.title+'  ›';
   button.onclick=()=>openGlobalResult(item);root.append(button);
  }
 }
 if(!Object.keys(groups).length)root.textContent=query?'沒有符合的本機或已讀記錄。':'輸入名稱、品號或關鍵字。';
 $('globalSearchStatus').textContent='本機與已讀共用資料，不含未載入的紀錄。';
 if(request){
  for(const b of document.querySelectorAll('[data-search-type]'))b.setAttribute('aria-pressed',String(b.dataset.searchType===globalSearchMode));
  cloudPost('HONBIN_GLOBAL_CACHED_SEARCH',{ticket:++globalSearchTicket,query:query.slice(0,100),mode:globalSearchMode});
 }
}
function openGlobalResult(item){
 searchRecordScroll=window.scrollY;searchRecordOpen=true;$('globalRecordBack').hidden=false;
 if(item.local){
  const row=quickSearchIndex().byId.get(item.local.id);
  if(!row){backToGlobalSearch();return;}
  if(row.kind==='customer'){openTab('customers');showCustomer360(row.key);}else showRecord(row.kind,row.key);
 }else{openTab('cloud');cloudPost('HONBIN_OPEN_GLOBAL_RECORD',{id:item.id,kind:item.kind,group:item.group});}
}
function backToGlobalSearch(){
 searchRecordOpen=false;$('globalRecordBack').hidden=true;openTab('search');renderGlobalSearch(true);
 const job={y:searchRecordScroll,ticket:globalSearchTicket};pendingSearchScroll=job;
 requestAnimationFrame(()=>{if(currentTab==='search'&&pendingSearchScroll===job)window.scrollTo(0,job.y);});
 setTimeout(()=>{if(pendingSearchScroll===job)pendingSearchScroll=null;},2000);
}
function restoreSearchAfterResults(ticket){
 const job=pendingSearchScroll;if(!job||job.ticket!==ticket)return;
 pendingSearchScroll=null;
 requestAnimationFrame(()=>{if(currentTab==='search'&&ticket===globalSearchTicket)window.scrollTo(0,job.y);});
}
$('globalSearchInput').addEventListener('input',()=>{pendingSearchScroll=null;});
$('globalRecordBack').onclick=backToGlobalSearch;
$('closeGlobalSearch').onclick=()=>{clearManualSearch();searchRecordOpen=false;$('globalRecordBack').hidden=true;openTab(searchOrigin?.tab||'home');requestAnimationFrame(()=>window.scrollTo(0,searchOrigin?.scroll||0));};
$('globalSearchInput').oninput=()=>{clearManualSearch();globalSearchTicket++;globalRows=[];renderGlobalSearch();clearTimeout(globalSearchTimer);globalSearchTimer=setTimeout(()=>renderGlobalSearch(true),160);};
$('clearGlobalSearch').onclick=()=>{clearManualSearch();$('globalSearchInput').value='';globalRows=[];renderGlobalSearch(true);};
for(const b of document.querySelectorAll('[data-search-type]'))b.onclick=()=>{clearManualSearch();globalSearchMode=b.dataset.searchType;globalRows=[];renderGlobalSearch(true);};
$('homeSearchOpen').onclick=useHomeSearch;
$('homeSearch').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();useHomeSearch();}};
$('homePinned').onclick=()=>{$('localQuickSearch').open=true;$('localQuickPinned').click();};
$('homeRecent').onclick=()=>{$('localQuickSearch').open=true;$('localQuickRecent').click();};

/* Single continuous iPhone scroll: expand the same-origin cloud frame to
   its real body height. One CRM scrollport owns all vertical touch gestures.
   Fixed cloud controls live in the host, never at the bottom of a tall iframe. */
const backToTop=$('backToTop');
const cloudFrame=$('cloudWorkspace');
const queryQuoteDraftIdentity=()=>cloudFrame.contentWindow?.postMessage({type:'HONBIN_QUERY_QUOTE_DRAFT_IDENTITY'},location.origin);
cloudFrame.addEventListener('load',()=>{queryQuoteDraftIdentity();if(quickSession?.retry)quickSession.retry();if(currentTab==='home')requestHomeSummary();});
window.addEventListener('message',event=>{
 if(event.source!==cloudFrame.contentWindow||event.origin!==location.origin)return;
 const data=event.data||{};
 if(data.type==='HONBIN_HOME_SUMMARY'){homeSummary=data.summary||{};paintHomeSummary(homeSummary);return;}
 if(data.type==='HONBIN_INVALIDATE_CLOUD_CACHE_VIEW'){clearManualSearch({newSession:true});globalSearchTicket++;globalRows=[];homeSummary=null;paintHomeSummary({});if(currentTab==='search')renderGlobalSearch();return;}
 if(data.type==='HONBIN_MANUAL_NOTES_RESULT'&&data.ticket===manualSearchJob?.ticket&&data.ticket===globalSearchTicket&&currentTab==='search'){
  clearManualSearch();
  const name=typeof data.groupName==='string'?data.groupName.slice(0,100):'目前記事簿';
  if(data.status==='SEARCH_OK'){
   if(data.canContinue!==true)manualSearchLimit=true;
   manualStatus().textContent='已補讀「'+name+'」'+Number(data.count||0)+' 筆；其餘使用已讀快取。'+(manualSearchLimit?'本次補讀已結束。':'');
   renderGlobalSearch(true);
  }else{
   if(['SEARCH_END','SEARCH_LIMIT'].includes(data.status))manualSearchLimit=true;
   manualStatus().textContent=({SEARCH_END:'目前記事簿沒有下一批。',SEARCH_LIMIT:'本次已達 3 批上限。',SEARCH_UNAVAILABLE:'請先登入並選擇有權限的記事簿。',SEARCH_CHANGED:'帳號、記事簿或連線已切換，沒有使用舊結果。',SEARCH_WAIT:'請稍等一下再讀下一批。',SEARCH_BUDGET:'已達短時間補讀上限，仍可搜尋本機已讀資料。'}[data.status]||'這批尚未讀取，請稍後重試。');
   paintManualSearch($('globalSearchInput').value.trim());
  }
  return;
 }
 if(data.type==='HONBIN_GLOBAL_CACHED_RESULTS'&&data.ticket===globalSearchTicket&&currentTab==='search'){
  manualCloudReady=data.manualNotes===true;globalRows=(Array.isArray(data.rows)?data.rows:[]).slice(0,45).filter(x=>x&&typeof x.title==='string'&&['notes','private-notes','tasks','orders'].includes(x.kind));
  renderGlobalSearch();restoreSearchAfterResults(data.ticket);
  if(Number.isFinite(data.at)&&data.at>0)$('globalSearchStatus').textContent+=' 最後讀取：'+new Date(data.at).toLocaleString('zh-TW');
  return;
 }
 if(data.type==='HONBIN_GLOBAL_RETURN'&&searchRecordOpen){backToGlobalSearch();return;}
 if(data.id!==quickSession?.id)return;
 if(data.type==='HONBIN_QUICK_CATALOG'&&quickSession?.kind==='order'&&currentTab==='cloud'&&Number.isSafeInteger(data.seq)&&
  ['customer','product'].includes(data.kind)&&typeof data.query==='string'&&data.query.length<=130&&typeof data.customer==='string'&&data.customer.length<=130){
  cloudPost('HONBIN_QUICK_CATALOG_RESULT',{id:data.id,kind:data.kind,seq:data.seq,...catalogLookup(data.kind,data.query,data.customer,data.all===true,data.exact===true)});return;
 }
 if(data.type==='HONBIN_QUICK_READY'){observeCloudSize();quickSession.ready=true;$('quickBridgeStatus').hidden=true;$('quickBridgeCancel').hidden=true;}
 if(data.type==='HONBIN_QUICK_FINISHED')finishQuick();
});
window.addEventListener('message',async event=>{
 if(event.source!==cloudFrame.contentWindow||event.origin!==location.origin||event.data?.type!=='HONBIN_QUOTE_DRAFT_IDENTITY'||event.data.version!==1)return;
 const incoming=typeof event.data.uid==='string'&&quoteUid.test(event.data.uid)?event.data.uid:'';
 if(incoming===quoteDraftIdentity)return;
 if(quoteDraftIdentity&&quoteEditorIdentity===quoteDraftIdentity&&!$('quoteEditor').hidden){
  $('quoteEditor').hidden=true;$('quoteItems').replaceChildren();
  for(const field of QUOTE_FIELDS)$(field).value='';
  quoteEditorDirty=false;quoteDraftInUse=false;quoteEditorIdentity='';$('panel-quotes').classList.remove('is-editing');
 }
 const accountEpoch=++quoteDraftAccountEpoch;quoteDraftIdentity=incoming;draftState=null;quoteDraftOwnerEditor=-1;renderQuoteDraftButtons();
 if(incoming)try{const snap=await idb.migrate(incoming);if(quoteDraftAccountEpoch===accountEpoch&&quoteDraftIdentity===incoming)draftState=snap;}catch{}
 renderQuoteDraftButtons();
});
queryQuoteDraftIdentity();
let privateNoteHostMode=false,privateReadyWait=0,backupHostMode=false,backupReadyWait=0,privateBackupMode=false;
window.addEventListener('message',event=>{
 if(event.source!==cloudFrame.contentWindow||event.origin!==location.origin||event.data?.version!==1)return;
 if(event.data.type==='HONBIN_RETURN_SETTINGS'&&currentTab==='cloud'){openTab('settings');$('homeSettings').focus({preventScroll:true});return;}
 if(event.data.type==='HONBIN_OPEN_BACKUP_SHELL'&&currentTab==='cloud'){openTab('backup');return;}
 if(event.data.type==='HONBIN_OPEN_PHONE_SETTINGS'&&currentTab==='cloud'){openTab('settings');$('phoneNotificationSettings').scrollIntoView({block:'start'});}
 if(event.data.type==='HONBIN_LOCAL_PRIVATE_READY'&&privateNoteHostMode){
  clearTimeout(privateReadyWait);$('hostPrivateCompatibility').hidden=true;
 }
 if(event.data.type==='HONBIN_BACKUP_READY'&&backupHostMode){
  clearTimeout(backupReadyWait);$('hostBackupCompatibility').hidden=true;
 }
});
function syncPrivateNoteHost(){
 clearTimeout(privateReadyWait);clearTimeout(backupReadyWait);
 if(currentTab!=='cloud')return;
 const compatible=$('hostPrivateCompatibility');compatible.hidden=true;
 if(privateNoteHostMode)privateReadyWait=setTimeout(()=>{
  if(currentTab==='cloud'&&privateNoteHostMode){compatible.hidden=false;compatible.textContent='記事版面尚未就緒。請使用上方重新整理回到最新版；資料不會被清除。';}
 },3500);
 $('hostPrivateNoteTabs').hidden=!privateNoteHostMode;
 $('hostBackupTools').hidden=!backupHostMode;$('hostBackupCompatibility').hidden=true;
 if(backupHostMode){
  for(const b of document.querySelectorAll('[data-tab]')){b.classList.toggle('active',b.dataset.tab==='backup');b.setAttribute('aria-selected',String(b.dataset.tab==='backup'));}
  backupReadyWait=setTimeout(()=>{if(currentTab==='cloud'&&backupHostMode)$('hostBackupCompatibility').hidden=false;},3500);
 }
 if(privateNoteHostMode)document.querySelectorAll('[data-tab]').forEach(b=>{b.classList.toggle('active',b.dataset.tab==='notes');b.setAttribute('aria-selected',String(b.dataset.tab==='notes'))});
 cloudFrame.contentWindow?.postMessage({type:privateNoteHostMode?'HONBIN_OPEN_LOCAL_PRIVATE_NOTES':backupHostMode?(privateBackupMode?'HONBIN_OPEN_PRIVATE_BACKUP':'HONBIN_OPEN_BACKUP_WORKSPACE'):'HONBIN_OPEN_SHARED_WORKSPACE'},location.origin);
}
$('openPrivateNoteTab').onclick=()=>openTab('cloud',{localPrivate:true});
$('hostReturnQuickNote').onclick=()=>openTab('notes');
$('openCloudBackup').onclick=event=>{if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;event.preventDefault();openTab('cloud',{backupTools:true});};
$('hostReturnBackup').onclick=()=>openTab('backup');
$('openCloudPrivateBackup').onclick=()=>openTab('cloud',{backupTools:true,privateBackup:true});
cloudFrame.addEventListener('load',syncPrivateNoteHost);
let cloudResizeObserver=null,cloudResizeFrame=0,cloudRecordDockObserver=null;
let dockedBack=null,dockedBackDisplay='';
function currentFloatingNote(){
 const doc=cloudDocument(),record=doc?.getElementById('cloudRecordView');
 const back=doc?.getElementById('cloudRecordBack'),note=doc?.getElementById('pinSharedNote');
 // The pin control is unique to a shared note, even for read-only viewers.
 return record&&!record.hidden&&record.dataset.mode==='view'&&note&&!note.hidden&&back&&!back.hidden?{record,back}:null;
}
function syncCloudRecordDock(){
 const info=currentFloatingNote(),back=info?.back;
 if(dockedBack!==back){
  if(dockedBack)dockedBack.style.display=dockedBackDisplay;
  dockedBack=back||null;
  if(dockedBack){dockedBackDisplay=dockedBack.style.display;dockedBack.style.display='none'}
 }
 $('cloudRecordDock').hidden=!info;
 document.documentElement.classList.toggle('cloud-note-dock-open',!!info);
}
$('cloudRecordDockBack').onclick=()=>{
 const info=currentFloatingNote();if(!info)return;
 // Reuse the original return path, including search-result and scroll restoration.
 info.back.click();syncCloudRecordDock();queueCloudSize();
};
$('cloudRecordDockTop').onclick=()=>{
 const info=currentFloatingNote();if(!info)return;
 const top=window.scrollY+cloudFrame.getBoundingClientRect().top+info.record.getBoundingClientRect().top;
 if(Number.isFinite(top))window.scrollTo({top:Math.max(0,top-12),behavior:window.matchMedia?.('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
};
let observedCloudDoc=null,cloudBlurTimer=0;
function onCloudBlur(){clearTimeout(cloudBlurTimer);cloudBlurTimer=setTimeout(updateBackToTop,0);}
function cloudDocument(){
 if(currentTab!=='cloud'||$('panel-cloud').hidden)return null;
 try{
  const inside=cloudFrame?.contentWindow;
  return inside?.location.origin===location.origin?inside.document:null;
 }catch{return null}
}
function resizeCloudFrame(){
 const doc=cloudDocument();
 if(!doc?.body)return;
 // Don't use documentElement.scrollHeight: it includes the previous iframe
 // viewport and can prevent shrinking or create an endless resize loop.
 const body=doc.body;
 const natural=Math.max(body.scrollHeight,body.offsetHeight,
  Math.ceil(body.getBoundingClientRect().height));
 if(!Number.isFinite(natural)||natural<1)return;
 const pixels=Math.max(240,Math.min(100000,Math.ceil(natural)+4));
 if(Math.abs(cloudFrame.getBoundingClientRect().height-pixels)>2)
  cloudFrame.style.height=pixels+'px';
}
function queueCloudSize(){
 if(!cloudDocument())return;
 if(cloudResizeFrame)cancelAnimationFrame(cloudResizeFrame);
 cloudResizeFrame=requestAnimationFrame(()=>{
  cloudResizeFrame=0;resizeCloudFrame();updateBackToTop();
 });
}
function stopCloudSize(){
 if(cloudResizeObserver){cloudResizeObserver.disconnect();cloudResizeObserver=null;}
 if(cloudRecordDockObserver){cloudRecordDockObserver.disconnect();cloudRecordDockObserver=null;}
 if(cloudResizeFrame){cancelAnimationFrame(cloudResizeFrame);cloudResizeFrame=0;}
 if(cloudBlurTimer){clearTimeout(cloudBlurTimer);cloudBlurTimer=0;}
 if(observedCloudDoc){
  observedCloudDoc.removeEventListener('focusin',updateBackToTop);
  observedCloudDoc.removeEventListener('blur',onCloudBlur,true);
  observedCloudDoc=null;
 }
 syncCloudRecordDock();
}
function observeCloudSize(){
 const doc=cloudDocument();
 if(!doc?.body){stopCloudSize();return;}
 if(doc===observedCloudDoc){queueCloudSize();updateBackToTop();return;}
 stopCloudSize();observedCloudDoc=doc;
 if(typeof MutationObserver==='function'){
  cloudRecordDockObserver=new MutationObserver(syncCloudRecordDock);
  for(const id of ['cloudRecordView','cloudRecordBack','pinSharedNote']){
   const node=doc.getElementById(id);
   if(node)cloudRecordDockObserver.observe(node,{attributes:true,attributeFilter:['hidden','data-mode']});
  }
 }
 try{
  doc.documentElement.style.overflowY='hidden';
  doc.body.style.overflowY='visible';
  doc.documentElement.style.height='auto';
  doc.body.style.height='auto';
 }catch{}
 if(typeof ResizeObserver==='function'){
  cloudResizeObserver=new ResizeObserver(queueCloudSize);
  cloudResizeObserver.observe(doc.body);
  for(const id of ['app','ordersMount','tasksPanel','quickEntryHeader']){const element=doc.getElementById(id);if(element)cloudResizeObserver.observe(element);}
 }
 doc.addEventListener('focusin',updateBackToTop);
 doc.addEventListener('blur',onCloudBlur,true);
 doc.fonts?.ready?.then(()=>{if(observedCloudDoc===doc)queueCloudSize();}).catch(()=>{});
 queueCloudSize();updateBackToTop();
}
function updateBackToTop(){
 const offset=window.scrollY||document.documentElement.scrollTop||0;
 const typing=!!cloudDocument()?.activeElement?.matches('#richNoteEditor .rn-input,#localPrivateNotesPanel input,#localPrivateNotesPanel textarea,#ordersMount');
 backToTop.hidden=offset<180||typing||currentTab==='cloud';
 syncCloudRecordDock();
}
// The cloud iframe has no independent scrollbar on iPhone. An edit click in
// that frame must move the parent CRM window to the real note input instead.
window.addEventListener('message',event=>{
 if(event.origin!==location.origin||event.source!==cloudFrame.contentWindow||
    !['HONBIN_CLOUD_NOTE_EDITOR','HONBIN_CLOUD_RECORD_VIEW'].includes(event.data?.type)||currentTab!=='cloud')return;
 const doc=cloudDocument(),editor=doc?.getElementById(event.data.type==='HONBIN_CLOUD_RECORD_VIEW'?'cloudRecordView':'noteEditor');
 if(!editor||editor.hidden)return;
 queueCloudSize();
 requestAnimationFrame(()=>requestAnimationFrame(()=>{
  resizeCloudFrame();
  const inner=editor.getBoundingClientRect(),outer=cloudFrame.getBoundingClientRect();
  const target=Math.max(0,window.scrollY+outer.top+inner.top-78);
  if(Number.isFinite(target))window.scrollTo({top:target,behavior:'smooth'});
 }));
});
// After a server-confirmed task publication, the embedded form collapses.
 // Scroll the *host CRM*, not the no-scroll iframe, back to the task landing
 // area. Without this, iPhone remains visually at the old editor position
 // even when the form is hidden, inviting another accidental publication.
window.addEventListener('message',event=>{
 if(event.origin!==location.origin||event.source!==cloudFrame.contentWindow||
    event.data?.type!=='HONBIN_CLOUD_TASK_PUBLISHED'||currentTab!=='cloud')return;
 const doc=cloudDocument(),tasksPanel=doc?.getElementById('tasksPanel');
 if(!tasksPanel||tasksPanel.hidden||!doc?.getElementById('taskForm')?.hidden)return;
 queueCloudSize();
 requestAnimationFrame(()=>requestAnimationFrame(()=>{
  resizeCloudFrame();
  const inner=tasksPanel.getBoundingClientRect(),outer=cloudFrame.getBoundingClientRect();
  const target=Math.max(0,window.scrollY+outer.top+inner.top-78);
  if(Number.isFinite(target))window.scrollTo({top:target,behavior:'instant'});
 }));
});
cloudFrame.addEventListener('load',observeCloudSize);
window.addEventListener('message',event=>{
 if(event.origin!==location.origin||event.source!==cloudFrame.contentWindow||currentTab!=='cloud'||event.data?.type!=='HONBIN_REVEAL_ORDER_CONTROL'||event.data.id!=='saveArrival')return;
 const control=cloudDocument()?.getElementById('ordersMount')?.shadowRoot?.getElementById('saveArrival');
 if(!control||!control.getClientRects().length)return;
 queueCloudSize();requestAnimationFrame(()=>requestAnimationFrame(()=>{
  resizeCloudFrame();
  const bottom=cloudFrame.getBoundingClientRect().top+control.getBoundingClientRect().bottom;
  const visibleBottom=(window.visualViewport?.height||innerHeight)+(window.visualViewport?.offsetTop||0);
  if(bottom>visibleBottom-20)window.scrollBy({top:bottom-visibleBottom+24,behavior:'instant'});
 }));
});
window.addEventListener('message',event=>{
 if(event.origin!==location.origin||event.source!==cloudFrame.contentWindow||currentTab!=='cloud'||event.data?.type!=='HONBIN_RESTORE_LIST_SCROLL')return;
 const top=event.data.top;if(Number.isFinite(top)&&top>=0&&top<=1000000){queueCloudSize();requestAnimationFrame(()=>requestAnimationFrame(()=>window.scrollTo({top,behavior:'instant'})));}
});
backToTop.onclick=()=>{
 const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
 window.scrollTo({top:0,behavior:reduced?'instant':'smooth'});
};
$('cloudBackToTop').onclick=backToTop.onclick;
window.addEventListener('scroll',updateBackToTop,{passive:true});
window.visualViewport?.addEventListener('resize',updateBackToTop,{passive:true});
window.addEventListener('pageshow',()=>{
 updateBackToTop();
 if(currentTab==='cloud')queueCloudSize();
});


fillCustomerNames();renderQuotes();openTab(location.hash==='#backup'?'backup':'home');
// A push opens the existing CRM shell, NOT the legacy separate notes site.
// The cloud iframe remains the only authorized Firestore reader.
const pushRoute=new URLSearchParams(location.search);
const pushMode=pushRoute.get('pushTab'),pushGroup=pushRoute.get('groupId');
const pushItem=pushMode==='Notes'?pushRoute.get('noteId'):pushMode==='Orders'?pushRoute.get('orderId'):pushRoute.get('taskId');
if(['Tasks','Notes','Orders'].includes(pushMode)&&
  /^[A-Za-z0-9_-]{1,150}$/.test(pushGroup||'')&&
  /^[A-Za-z0-9_-]{1,150}$/.test(pushItem||'')){
 const childUrl=new URL(cloudFrame.dataset.src,location.origin);
 childUrl.searchParams.set('tab',pushMode);
 childUrl.searchParams.set('groupId',pushGroup);
 childUrl.searchParams.set(pushMode==='Notes'?'noteId':pushMode==='Orders'?'orderId':'taskId',pushItem);
 cloudFrame.dataset.src=childUrl.pathname+childUrl.search;
 if(cloudFrame.getAttribute('src')!==cloudFrame.dataset.src)cloudFrame.src=cloudFrame.dataset.src;
 openTab('cloud');
 // Never leak push item parameters into a future copied CRM URL.
 history.replaceState(null,'',location.pathname+location.hash);
}
updateBackToTop();
})();


