// Exact local reference resolver. Do not use abbreviations to join records.
const itemText=(x,max=120)=>typeof x==='string'?x.trim().slice(0,max):'';
const key=x=>itemText(x).normalize('NFKC').toLocaleUpperCase('zh-TW');
const codePattern=/^[A-Za-z0-9_-]{1,72}$/;
const customerIdentity=r=>{
 for(const name of ['erpCustomerId','customerCode','code'])if(typeof r[name]==='string'&&codePattern.test(r[name]))return 'code:'+key(r[name]);
 return '';
};
const itemIdentity=r=>{
 for(const name of ['erpProductId','productId'])if(typeof r[name]==='string'&&codePattern.test(r[name]))return 'code:'+key(r[name]);
 const s=key(r.supplierShortName||r.supplierName||r.supplier),p=key(r.model||r.productNo||r.partNo);
 return s&&p?'master:'+JSON.stringify([s,p]):'';
};
async function digest(cryptoApi,prefix,anchor){
 const bits=await cryptoApi.subtle.digest('SHA-256',new TextEncoder().encode(anchor));
 return prefix+Array.from(new Uint8Array(bits),x=>x.toString(16).padStart(2,'0')).join('');
}
export function partMasterAdapter({readMaster,allowed,cryptoApi=globalThis.crypto}) {
 if(typeof allowed!=='function'||typeof readMaster!=='function'||!cryptoApi?.subtle)throw Error('無法安全辨識 CRM 主資料。');
 let cached=null;
 function read(){
  if(!allowed())throw Error('主資料授權已改變。');
  const source=readMaster();
  if(!source||!Array.isArray(source.customers)||!Array.isArray(source.products))throw Error('CRM 主資料尚未可用。');
  return source;
 }
 function distinct(rows,field){
  const counts=new Map();for(const x of rows)counts.set(x[field],(counts.get(x[field])||0)+1);
  return rows.filter(x=>x[field]&&counts.get(x[field])===1);
 }
 async function load(){
  const master=read();
  if(cached?.revision!=null&&master.revision===cached.revision)return cached;
  const customers=master.customers.filter(r=>r&&typeof r==='object').map(r=>{
   const name=itemText(r.name);
   return {name,anchor:customerIdentity(r),ownName:key(name)};
  }).filter(r=>r.name);
  const ambiguousNames=new Map();
  for(const c of customers)ambiguousNames.set(c.ownName,(ambiguousNames.get(c.ownName)||0)+1);
  for(const c of customers)if(!c.anchor&&ambiguousNames.get(c.ownName)===1)c.anchor='confirmed-master-name:'+c.ownName;
  const items=master.products.filter(r=>r&&typeof r==='object').map(r=>({anchor:itemIdentity(r),
   name:itemText(r.name||r.productName),code:itemText(r.model||r.productNo||r.partNo),
   vendor:itemText(r.supplierName||r.supplier||r.supplierShortName),vendorKey:key(r.supplierShortName||r.supplierName||r.supplier),
   vendorPart:itemText(r.supplierPartNo||r.model||r.productNo||r.partNo)
  })).filter(r=>r.name&&r.code&&r.anchor);
  const [customerList,itemList]=await Promise.all([
   Promise.all(distinct(customers,'anchor').map(async r=>({id:await digest(cryptoApi,'C_',r.anchor),name:r.name,manualId:r.anchor.startsWith('confirmed-master-name:')}))),
   Promise.all(distinct(items,'anchor').map(async r=>({id:await digest(cryptoApi,'P_',r.anchor),name:r.name,code:r.code,vendor:r.vendor,vendorPart:r.vendorPart,vendorKey:r.vendorKey})))
  ]);
  const cx=new Map(),ix=new Map();
  for(const c of customerList){const k=key(c.name),prior=cx.get(k);cx.set(k,prior===undefined?c:null);}
  for(const item of itemList){const k=JSON.stringify([item.vendorKey,key(item.vendorPart)]),prior=ix.get(k);ix.set(k,prior===undefined?item:null);}
  const byAlias=new Map();let candidatesSkipped=0;
  for(const r of (Array.isArray(master.customerPrices)?master.customerPrices:[])){
   if(!r||typeof r!=='object')continue;
   const alias=itemText(r.customerPartNo),c=cx.get(key(r.customerName));
   const item=ix.get(JSON.stringify([key(r.supplierShortName||r.supplierName),key(r.supplierPartNo)]));
   if(!alias||!c||!item){candidatesSkipped++;continue;}
   const sig=JSON.stringify([c.id,key(alias)]),old=byAlias.get(sig);
   if(old===null)continue;
   if(old&&old.itemId!==item.id){byAlias.set(sig,null);candidatesSkipped++;continue;}
   if(!old)byAlias.set(sig,{sig,customerId:c.id,itemId:item.id,customerPart:alias,internalCode:item.code,vendorPart:item.vendorPart});
  }
  const seedLinks=await Promise.all([...byAlias.values()].filter(Boolean).map(async ({sig,...safe})=>({id:await digest(cryptoApi,'L_',sig),...safe,unitId:null})));
  const current=read();
  if(master.revision!=null&&current.revision!==master.revision)throw Error('主資料已更新，請重新開啟對照。');
  cached={revision:master.revision??null,customers:customerList,items:itemList.map(({vendorKey,...item})=>item),seedLinks,candidatesSkipped,unresolvedCustomers:customers.length-customerList.length,unresolvedItems:items.length-itemList.length};
  return cached;
 }
 return Object.freeze({load});
}
