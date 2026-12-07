// Persistent CRM records, not the expiring shared read cache. No network I/O.
const DB='honbin-crm-local-records-v1', STORE='records';
const DEVICE_KEYS=new Set([
 'hongbin_crm_master_r70','hongbin_personal_crm_v3','hongbin_crm_formal_quotes_r73',
 'hongbin_crm_project_progress_r72','hongbin_crm_simple_project_history_r74',
 'hongbin_crm_quick_notes_r73','hongbin_crm_cards_r70','hongbin_crm_erp_master_before_import_v1',
]);
const DRAFT='honbin-quote-draft-v1:';
const RESET_MINOR='hongbin_personal_crm_settings_v1';
const digestText=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,'0')).join('');
const hashBaseline=strings=>digestText(JSON.stringify(strings));
async function legacyFingerprint(source,keys){
 const baseline=Object.fromEntries(keys.map(k=>[k,source.getItem(k)]));
 const hash=await hashBaseline(baseline);
 const unchanged=()=>keys.every(k=>source.getItem(k)===baseline[k]);
 return {baseline,hash,unchanged};
}
const accountValid=id=>typeof id==='string'&&/^[a-z0-9_-]{1,150}$/i.test(id);
const validate=(key,raw,account)=>{
 if(!DEVICE_KEYS.has(key)&&!(accountValid(account)&&key===DRAFT+account))throw Error('UNKNOWN_LOCAL_RECORD');
 if(raw===null)return;
 if(typeof raw!=='string')throw Error('INVALID_LOCAL_RECORD');
 const parsed=JSON.parse(raw);
 if(!parsed||typeof parsed!=='object')throw Error('INVALID_LOCAL_RECORD');
 if((key==='hongbin_crm_formal_quotes_r73'||key==='hongbin_crm_quick_notes_r73')&&!Array.isArray(parsed))throw Error('INVALID_LOCAL_RECORD');
 if(key===DRAFT+account&&parsed.uid!==account)throw Error('DRAFT_ACCOUNT_MISMATCH');
};
export function openLocalRecords({dbFactory=globalThis.indexedDB,legacy=globalThis.localStorage,currentAccount=()=>null}={}){
 let connection;
 function open(){
  if(!connection)connection=new Promise((resolve,reject)=>{
   if(!dbFactory){reject(Error('INDEXEDDB_UNAVAILABLE'));return;}
   const req=dbFactory.open(DB,1);
   req.onupgradeneeded=()=>req.result.createObjectStore(STORE);
   req.onblocked=()=>reject(Error('LOCAL_DATABASE_BLOCKED'));
   req.onerror=()=>reject(req.error);
   req.onsuccess=()=>{const db=req.result;db.onversionchange=()=>{db.close();connection=null;};resolve(db);};
  }).catch(e=>{connection=null;throw e;});
  return connection;
 }
 async function update(mode,account,callback,onlyKeys=null){
  const db=await open();
  if(account&&currentAccount()!==account)throw Error('ACCOUNT_CHANGED');
  return new Promise((resolve,reject)=>{
   const tx=db.transaction(STORE,mode), s=tx.objectStore(STORE);
   let value,failure;
   const fail=e=>{failure=e;try{tx.abort();}catch{}};
   tx.onabort=()=>reject(failure||tx.error||Error('LOCAL_DATABASE_ABORTED'));
   tx.oncomplete=()=>account&&currentAccount()!==account?reject(Error('ACCOUNT_CHANGED')):resolve(value);
   const rowKey=account?'account:'+account:'device';
   const chunkKey=(k,i)=>[rowKey,k,i];
   const CHUNK=256*1024;
   const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
   const request=s.get(rowKey);
   request.onsuccess=()=>{try{
    const meta=request.result??{revision:0,chunks:{}},records={};
    let pending=0;
    const finish=()=>{
     if(account&&currentAccount()!==account)throw Error('ACCOUNT_CHANGED');
     value=callback({revision:meta.revision,records,legacyHash:meta.legacyHash,reset:meta.reset??null},next=>{
      const chunks={...meta.chunks};
      for(const key of new Set([...Object.keys(records),...Object.keys(next.records)])){
       if(records[key]===next.records[key])continue;
       for(let i=0;i<(chunks[key]||0);i++)s.delete(chunkKey(key,i));
       delete chunks[key];
       if(!Object.hasOwn(next.records,key))continue;
       const bytes=encoder.encode(next.records[key]);
       chunks[key]=Math.ceil(bytes.length/CHUNK);
       for(let i=0;i<chunks[key];i++)s.put(bytes.slice(i*CHUNK,(i+1)*CHUNK).buffer,chunkKey(key,i));
      }
      s.put({revision:next.revision,chunks,legacyHash:next.legacyHash,reset:next.reset??null},rowKey);
     });
    };
    for(const [key,count] of Object.entries(meta.chunks)){
     if(onlyKeys&&!onlyKeys.has(key))continue;
     const parts=new Array(count);let remain=count;
     if(!Number.isSafeInteger(count)||count<1)throw Error('LOCAL_CHUNKS_INVALID');
     for(let i=0;i<count;i++){
      pending++;
      const part=s.get(chunkKey(key,i));
      part.onsuccess=()=>{try{
       if(!(part.result instanceof ArrayBuffer))throw Error('LOCAL_CHUNK_MISSING');
       parts[i]=part.result;remain--;pending--;
       if(!remain)records[key]=parts.map((buffer,j)=>decoder.decode(buffer,{stream:j!==parts.length-1})).join('');
       if(!pending)finish();
      }catch(e){fail(e);}};
     }
    }
    if(!pending)finish();
   }catch(e){fail(e);}};
  });
 }
 async function snapshot(account=null){return update('readonly',account,row=>row);}
 async function migrate(account=null){
  if(account&&(!accountValid(account)||currentAccount()!==account))throw Error('ACCOUNT_CHANGED');
  const keys=account?[DRAFT+account]:[...DEVICE_KEYS];
  if(!account){const prior=await snapshot();if(prior.reset)await finishReset(prior.reset);}
  const {baseline,hash,unchanged}=await legacyFingerprint(legacy,keys);
  Object.entries(baseline).forEach(([k,v])=>validate(k,v,account));
  const result=await update('readwrite',account,(prior,write)=>{
   if(!unchanged()||(prior.revision&&prior.legacyHash!==hash))throw Error('LEGACY_SOURCE_CHANGED');
   if(prior.revision)return prior;
   const records=Object.fromEntries(Object.entries(baseline).filter(([,v])=>v!==null));
   const row={revision:1,records,legacyHash:hash};write(row);return row;
  });
  const verified=await snapshot(account);
  if(verified.revision!==result.revision||Object.keys(verified.records).length!==Object.keys(result.records).length||
    Object.entries(result.records).some(([k,v])=>verified.records[k]!==v))throw Error('LOCAL_IMPORT_READBACK_MISMATCH');
  return verified;
 }
 async function commit({revision,changes,account=null,deltaOnly=false}){
  if(!Number.isSafeInteger(revision)||revision<1)throw Error('LOCAL_IMPORT_REQUIRED');
  if(account&&(!accountValid(account)||currentAccount()!==account))throw Error('ACCOUNT_CHANGED');
  const {hash,unchanged}=await legacyFingerprint(legacy,account?[DRAFT+account]:[...DEVICE_KEYS]);
  const entries=Object.entries(changes);
  entries.forEach(([k,v])=>validate(k,v,account));
  return update('readwrite',account,(prior,write)=>{
   if(prior.revision!==revision)throw Error('LOCAL_REVISION_CONFLICT');
   if(prior.reset)throw Error('LOCAL_RESET_IN_PROGRESS');
   if(!unchanged()||prior.legacyHash!==hash)throw Error('LEGACY_SOURCE_CHANGED');
   const records={...prior.records};
   for(const [k,v] of entries)if(v===null)delete records[k];else records[k]=v;
   const next={revision:revision+1,records,legacyHash:hash};write(next);return deltaOnly?{revision:next.revision,changes}:next;
  },deltaOnly?new Set(Object.keys(changes)):null);
 }
 async function finishReset(plan){
  const keys=[...DEVICE_KEYS,RESET_MINOR],read=()=>Object.fromEntries(keys.map(k=>[k,legacy.getItem(k)]));
  const first=read(),target=new Set(plan.keys);
  const hashes=await Promise.all(keys.map(k=>hashBaseline(first[k])));
  const remaining=Object.fromEntries([...DEVICE_KEYS].map(k=>[k,target.has(k)?null:first[k]]));
  const expectedHash=await hashBaseline(remaining);
  return update('readwrite',null,(prior,write)=>{
   if(!prior.reset){if(prior.legacyHash===expectedHash)return prior;throw Error('RESET_CHANGED');}
   if(prior.revision!==plan.revision)throw Error('RESET_CHANGED');
   for(let i=0;i<keys.length;i++){
    const k=keys[i],actual=legacy.getItem(k);
    if(actual!==first[k]||hashes[i]!==plan.hashes[i]&&!(target.has(k)&&actual===null))
     throw Error('RESET_LEGACY_CHANGED');
   }
   for(const k of target)legacy.removeItem(k);
   if([...target].some(k=>legacy.getItem(k)!==null))throw Error('RESET_LEGACY_NOT_CLEARED');
   const records={...prior.records};
   for(const k of target)if(DEVICE_KEYS.has(k))delete records[k];
   const next={revision:prior.revision+1,records,legacyHash:expectedHash,reset:null};
   write(next);return next;
  });
 }
 async function clearDevice({revision,keys}){
  const target=[...new Set(keys)];
  if(!target.length||target.some(k=>!DEVICE_KEYS.has(k)&&k!==RESET_MINOR))throw Error('RESET_UNKNOWN_KEY');
  const all=[...DEVICE_KEYS,RESET_MINOR];
  const {baseline,hash,unchanged}=await legacyFingerprint(legacy,[...DEVICE_KEYS]);
  const minor=legacy.getItem(RESET_MINOR);
  const hashes=await Promise.all(all.map(k=>hashBaseline(k===RESET_MINOR?minor:baseline[k])));
  const pending=await update('readwrite',null,(prior,write)=>{
   if(prior.revision!==revision||prior.reset)throw Error('LOCAL_REVISION_CONFLICT');
   if(prior.legacyHash!==hash||!unchanged()||legacy.getItem(RESET_MINOR)!==minor)throw Error('RESET_LEGACY_CHANGED');
   const reset={revision:revision+1,keys:target,hashes};write({...prior,revision:reset.revision,reset});return reset;
  });
  await finishReset(pending);
  return snapshot();
 }
 return {migrate,snapshot,commit,clearDevice};
}
