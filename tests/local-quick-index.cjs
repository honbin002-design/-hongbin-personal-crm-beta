const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const text=fs.readFileSync(path.join(__dirname,'../simple-core.js'),'utf8');
const source=text.slice(text.indexOf(' const quickDataKeys='),text.indexOf(' let quickMode='));
const keys={master:'master',crm:'crm',quotes:'quotes',notes:'notes'},m=new Map();let reads=0,parses=0,blocked=false;
const context={KEYS:keys,JSON:{parse:n=>{parses++;return JSON.parse(n)}},localStorage:{getItem:key=>{reads++;if(blocked)throw Error('UNAVAILABLE');return m.get(key)??null}},
 norm:v=>String(v??'').toLocaleLowerCase().trim().replace(/[\s　]+/g,''),
 quickKey:(kind,key)=>kind+':'+key,productName:p=>p.name,productModel:p=>p.model,productSupplier:p=>p.supplier,supplierName:p=>p.name,noteHeading:n=>n.title};
vm.createContext(context);vm.runInContext(source+'; globalThis.openIndex=quickSearchIndex; globalThis.search=quickSearchResults;globalThis.token=quickToken;',context);
const write=(k,v)=>m.set(k,JSON.stringify(v));
write('master',{customers:[{name:'台南　客戶'}],products:[null,...Array.from({length:4000},(_,i)=>({name:'ＰＵＲ 試品 '+i,model:'AB-'+i,supplier:'合成供應商'}))],suppliers:[{name:'合成供應商',shortName:'供應'}]});
write('crm',{customers:[{name:'台南 客戶'},{name:'高雄客戶'}]});write('quotes',[{id:19,fields:{qdNo:'Q-１９',qdCustomer:'高雄客戶'}}]);write('notes',[{id:1,title:'已刪除的合成記事',deletedAt:1},{id:2,title:'可查的記事'}]);
const first=context.openIndex(),search=(value,keys=[])=>context.search(context.openIndex(),context.token(value),keys);
assert.equal(first.items.length,4005);assert.equal(parses,4);assert.equal(search('AB-3999')[0].key,4000);assert.equal(search('PUR 試品').length,24);assert.equal(search('Ｑ－１９')[0].kind,'quote');assert.equal(search('台南客戶').length,1);assert.equal(search('已刪除').length,0);assert.equal(search('', ['note:2','product:1']).length,2);
for(let i=0;i<100;i++)assert.equal(search('AB-'+i).length>=1,true);
assert.equal(parses,4,'typing never reparses saved records if unchanged');
assert.equal(context.openIndex(),first);const oldReads=reads;
write('notes',[{id:3,title:'別視窗更新的記事'}]);const changed=context.openIndex();assert.notEqual(changed,first);assert.equal(search('可查的記事').length,0);assert.equal(search('別視窗更新')[0].key,3);assert.equal(parses,8);
m.delete('quotes');assert.equal(search('Q-19').length,0);m.set('master','invalid');assert.equal(search('AB-1').length,0);blocked=true;assert.equal(context.openIndex().items.length,0);
console.log(JSON.stringify({fixtureRows:first.items.length,consecutiveQueries:100,jsonParsesOnUnchangedQueries:0,localSnapshotReadsBeforeMutation:oldReads,invalidatesOnEditRemoveOrMalformed:true,closedIfStorageUnavailable:true,cloudRequests:0}));
