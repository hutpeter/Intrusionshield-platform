import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDemo} from '../demo/server.ts';

test('local demo HTTP workflow: preview, commit, approve, export and draft profiles',async()=>{
 const server=createDemo(2,3);
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const address=server.address();assert.ok(address&&typeof address!=='string');
 const base='http://127.0.0.1:'+address.port;
 const post=(path:string,data:unknown)=>fetch(base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 const get=async(path:string)=>(await fetch(base+'/api/'+path)).json();
 try{
  assert.equal((await fetch(base)).status,200);
  assert.equal((await get('summary')).bills,7);
  assert.equal((await get('summary')).exceptions,1);
  assert.equal((await post('approve',{id:'demo-exception'})).status,400);
  const csv='accountId,invoiceNumber,periodStart,periodEnd,invoiceDate,dueDate,quantity,unit,currency,subtotalMinor,taxMinor,totalMinor,sourceDocumentId\naccount-0002,TEST-NEW,2021-04-01,2021-05-01,2021-05-01,2021-06-01,100,kWh,USD,1000,50,1050,evidence';
  const p=await (await post('import/preview',{csv})).json();assert.equal(p.valid,1);assert.equal((await get('summary')).bills,7);
  assert.equal((await post('import/commit',{id:p.id,confirm:false})).status,400);
  const batch=await (await post('import/commit',{id:p.id,confirm:true})).json();assert.equal(batch.count,1);
  assert.equal((await post('import/commit',{id:p.id,confirm:true})).status,400);
  assert.equal((await get('summary')).bills,8);
  assert.equal((await (await post('import/preview',{csv})).json()).errors,1);
  const list=await get('bills?q=TEST-NEW');assert.equal(list.total,1);
  const id=list.items[0].id;assert.equal(list.items[0].status,'review');
  assert.ok(!(await (await fetch(base+'/api/export')).text()).includes('TEST-NEW'));
  assert.equal((await post('approve',{id})).status,200);
  const exported=await (await fetch(base+'/api/export')).text();assert.ok(exported.includes('TEST-NEW'));assert.ok(!exported.includes('DEMO-MISSING-EVIDENCE'));
  assert.equal((await post('providers',{name:'Example provider',source:'EDI'})).status,201);
  assert.equal((await get('providers')).at(-1).status,'Draft / not connected');
  const batchExport=await (await post('export/prepare',{})).json();assert.equal(batchExport.rowCount,7);
  const repeated=await (await post('export/prepare',{})).json();assert.equal(repeated.id,batchExport.id);
  const csvSnapshot=await (await fetch(base+'/api/export/download?id='+batchExport.id)).text();assert.ok(csvSnapshot.includes('TEST-NEW'));assert.ok(!csvSnapshot.includes('DEMO-MISSING-EVIDENCE'));
  assert.equal((await post('export/acknowledge',{id:batchExport.id,sha256:'wrong',confirm:true})).status,400);
  const ack=await (await post('export/acknowledge',{id:batchExport.id,sha256:batchExport.sha256,confirm:true})).json();assert.equal(ack.state,'acknowledged');
  assert.equal((await post('ems/compare',{id,periodStart:'2021-04-01',periodEnd:'2021-05-01',unit:'m3',measured:'90',confirm:true})).status,400);
  const comparison=await (await post('ems/compare',{id,periodStart:'2021-04-01',periodEnd:'2021-05-01',unit:'kWh',measured:'90',confirm:true})).json();assert.equal(comparison.variance,10);assert.equal(comparison.variancePercent,10);
  assert.equal((await post('erp/ack',{})).status,200);
  assert.match((await get('erp')).status,/Simulated/);
  assert.equal((await fetch(base+'/api/erp/ack',{method:'POST',headers:{'Content-Type':'application/json','Origin':'https://unknown.example'},body:'{}'})).status,403);
 }finally{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}
});
