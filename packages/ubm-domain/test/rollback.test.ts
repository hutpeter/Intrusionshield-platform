import {test} from 'node:test';
import assert from 'node:assert/strict';
import {UtilityLedger,type Bill} from '../src/index.ts';
import {createDemo} from '../demo/server.ts';
const account={id:'a',providerId:'p',accountNumber:'123',facilityId:'f',utility:'electricity' as const,unit:'kWh',currency:'USD'};
const invoice={id:'b',accountId:'a',invoiceNumber:'B',periodStart:'2026-01-01',periodEnd:'2026-02-01',invoiceDate:'2026-02-02',dueDate:'2026-02-28',quantity:100,unit:'kWh',currency:'USD',subtotalMinor:10000,taxMinor:500,totalMinor:10500,sourceDocumentId:'synthetic'};
const fixture=()=>{const l=new UtilityLedger();for(const t of ['a','other'])l.createAccount(t,account);return l;};
test('rollback is tenant scoped, restores indexes, and permits explicit reimport',()=>{
 const l=fixture(),a=l.ingest('a',invoice).bill,b=l.ingest('other',invoice).bill;
 assert.throws(()=>l.rollbackImportedReviews('a',[a,b]));
 assert.deepEqual(l.bills('a'),[a]);assert.deepEqual(l.bills('other'),[b]);
 assert.throws(()=>l.rollbackImportedReviews('a',[a,a]));
 assert.deepEqual(l.rollbackImportedReviews('a',[a]),[a]);
 assert.equal(l.bills('a').length,0);assert.deepEqual(l.bills('other'),[b]);
 assert.throws(()=>l.rollbackImportedReviews('a',[a]));
 const replacement=l.ingest('a',invoice);assert.deepEqual(replacement.issues,[]);
});
test('rollback rejects any approved, corrected or superseded record without partial removal',()=>{
 for(const mode of ['approved','corrected','superseded']){
  const l=fixture(),a=l.ingest('a',invoice).bill,b=l.ingest('a',{...invoice,id:'c',invoiceNumber:'C',periodStart:'2026-02-01',periodEnd:'2026-03-01'}).bill;
  if(mode==='approved')l.approve('a','c');
  if(mode==='corrected')l.correctReview('a','c',{...b,quantity:123});
  if(mode==='superseded')l.ingest('a',{...b,id:'d',invoiceNumber:'D',supersedesId:'c'});
  assert.throws(()=>l.rollbackImportedReviews('a',[a,b]),/Rollback blocked/);
  assert.equal(l.bills('a').find(x=>x.id==='b'),a);
 }
});
test('HTTP import rollback preserves counts, currency reconciliation, errors and audit; approval blocks batch',async()=>{
 const server=createDemo(2,3);await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 const addr=server.address();assert.ok(addr&&typeof addr!=='string');const base='http://127.0.0.1:'+addr.port+'/api/';
 const post=(path:string,data:unknown)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 const get=async(path:string)=>(await fetch(base+path)).json();
 const csv=['accountId,invoiceNumber,periodStart,periodEnd,invoiceDate,dueDate,quantity,unit,currency,subtotalMinor,taxMinor,totalMinor,sourceDocumentId','account-0002,ROLLBACK-ONE,2021-04-01,2021-05-01,2021-05-01,2021-06-01,100,kWh,USD,1000,50,1050,evidence','account-0002,ROLLBACK-TWO,2021-05-01,2021-06-01,2021-06-01,2021-07-01,100,kWh,USD,2000,100,2100,evidence','absent,REJECTED,2021-04-01,2021-05-01,2021-05-01,2021-06-01,100,kWh,USD,1000,50,1050,evidence'].join('\n');
 const commit=async()=>{const p=await (await post('import/preview',{csv})).json();assert.equal(p.valid,2);return (await post('import/commit',{id:p.id,confirm:true})).json();};
 try{
  const initial=await get('summary'),b=await commit();assert.equal(b.count,2);assert.equal(b.errors,1);assert.deepEqual(b.totals,{USD:'3150'});assert.match(b.sourceSha256,/^[0-9a-f]{64}$/);
  assert.match(await (await fetch(base+'import/errors?id='+b.id)).text(),/Account not found/);
  assert.equal((await post('import/rollback',{id:b.id,reason:'',confirm:true})).status,400);
  const r=await (await post('import/rollback',{id:b.id,reason:'Wrong synthetic file',confirm:true})).json();assert.equal(r.state,'rolled-back');assert.equal(r.canRollback,false);
  assert.equal((await get('summary')).bills,initial.bills);assert.deepEqual((await get('summary')).totals,initial.totals);
  assert.equal((await get('imports'))[0].rollback.reason,'Wrong synthetic file');
  const audit=await get('audit');assert.equal(audit[0].action,'csv-batch-rolled-back');assert.equal(audit[0].before.bills.length,2);
  assert.equal((await post('import/rollback',{id:b.id,reason:'repeat',confirm:true})).status,400);
  const again=await commit();const list=await get('bills?q=ROLLBACK-ONE');assert.equal((await post('approve',{id:list.items[0].id})).status,200);
  assert.equal((await post('import/rollback',{id:again.id,reason:'attempt',confirm:true})).status,400);assert.equal((await get('summary')).bills,initial.bills+2);
 }finally{await new Promise<void>(r=>server.close(()=>r()));}
});
