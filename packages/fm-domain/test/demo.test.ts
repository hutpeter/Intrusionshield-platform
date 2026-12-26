import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createDemo} from '../demo/server.ts';

test('demo HTTP contract, persona lifecycle, UI rendering, PM defect, export and access isolation',async()=>{
 const server=createDemo(':memory:',()=>new Date('2026-12-26T15:00:00.000Z'));
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+(server.address() as {port:number}).port;let cookie='';
 async function req(path:string,body?:unknown,expect=200){
  const res=await fetch(base+path,{headers:{cookie,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})});
  if(res.headers.get('set-cookie'))cookie=res.headers.get('set-cookie')!.split(';')[0];
  assert.equal(res.status,expect,await res.clone().text());
  return res.headers.get('content-type')?.includes('json')?res.json():res.text();
 }
 const snap=()=>req('/api/fm/v1/snapshot');const persona=(key:string)=>req('/api/fm/v1/session',{persona:key});
 const act=(action:string,id:string,version:number,input:any,expect=200)=>req('/api/fm/v1/action',{action,id,version,input},expect);
 try{
  const html=await req('/'),js=await req('/app.js'),css=await req('/styles.css');assert.match(html,/Facilities Management/);assert.match(css,/max-width:720px/);assert.ok(js.length>20000);
  const source=readFileSync(new URL('../demo/public/app.js',import.meta.url),'utf8');
  let s=await snap();assert.equal(s.locations.filter((x:any)=>x.kind==='SITE').length,3);assert.equal(s.assets.length,9);assert.ok(s.orders.length>=9);
  assert.ok(s.report.overdue>0);
  const render=(page:string,state:any)=>vm.runInNewContext(source+'\nstate=fixture; '+page+'()', {fixture:state});
  for(const p of ['overview','locations','assets','stock','requests','orders','plans','scheduler','calendar','inspections','reports','audit','sla','imports']){
   const h=render(p,s);assert.match(h,/<h1>/);assert.doesNotMatch(h,/undefined|\[object Object\]/,p);
  }
  const x=s.locations.find((l:any)=>l.kind==='SPACE');
  await persona('requester');s=await snap();assert.equal(s.orders.length,0);assert.equal(s.stock.length,0);
  const created=await act('request','',0,{location:x.id,description:'<script>alert(1)</script> demo leak'});
  s=await snap();assert.match(render('requests',s),/&lt;script&gt;/);assert.doesNotMatch(render('requests',s),/<script>/);
  await act('assign',created.id,created.version,{assignee:'alex',priority:'P2'},403);
  await persona('dispatcher');let assigned=await act('assign',created.id,created.version,{assignee:'alex',priority:'P2'});
  assigned=await act('reassign',assigned.id,assigned.version,{assignee:'sam',reason:'Handoff test'});
  assigned=await act('reassign',assigned.id,assigned.version,{assignee:'alex',reason:'Handoff back'});
  await persona('plumber');await req('/api/fm/v1/work-detail?id='+assigned.id,undefined,404);
  await persona('hvac');s=await snap();assert.ok(s.orders.every((w:any)=>w.assignee==='alex'));assert.match(render('orders',s),/My work/);
  let w=await act('transition',assigned.id,assigned.version,{action:'START',reason:'Inspected'});
  const part=s.stock.find((p:any)=>p.site===w.site&&p.on_hand>0);assert.ok(part);
  const issue=await act('stock-issue',w.id,w.version,{part:part.id,partVersion:part.version,quantity:2,reason:'Filter replacement'});
  w=issue.work;assert.equal(issue.part.on_hand,part.on_hand-2);
  const returned=await act('stock-return',w.id,w.version,{issue:issue.id,partVersion:issue.part.version,quantity:1,reason:'Unused'});
  w=returned.work;assert.equal(returned.part.on_hand,part.on_hand-1);
  s=await snap();
  const detail=await req('/api/fm/v1/work-detail?id='+w.id),capture={value:''};
  await vm.runInNewContext(source+'\nstate=fixture; api=async()=>detail; modal=(title,body)=>{capture.value=body}; workDetail(workId)',{fixture:s,detail,workId:w.id,capture});
  assert.match(capture.value,/Spare parts used/);assert.match(capture.value,/Return unused/);assert.match(capture.value,/Issue material/);
  assert.doesNotMatch(capture.value,/Reassign technician/);

  w=await act('cost',w.id,w.version,{kind:'LABOR',description:'Inspection labor',minutes:15,amountMinor:2000,currency:'CAD'});
  const base64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1kAAAAASUVORK5CYII=';
  const uploaded=await req('/api/fm/v1/evidence',{id:w.id,version:w.version,input:{filename:'test.png',mime:'image/png',description:'Synthetic photo',base64}});
  w=uploaded.work;const download='/api/fm/v1/evidence?work='+w.id+'&id='+uploaded.id;
  const file=await fetch(base+download,{headers:{cookie}});assert.equal(file.status,200);assert.equal(file.headers.get('content-type'),'application/octet-stream');assert.match(file.headers.get('content-disposition')!,/^attachment;/);assert.equal(Buffer.from(await file.arrayBuffer()).toString('base64'),base64);
  await persona('plumber');await req(download,undefined,404);await persona('hvac');

  w=await act('transition',w.id,w.version,{action:'COMPLETE',reason:'Repaired'});
  await act('transition',w.id,w.version,{action:'CLOSE',reason:'Not allowed'},403);
  await persona('supervisor');await act('transition',w.id,w.version,{action:'CLOSE',reason:'Independent review'});
  let d=await req('/api/fm/v1/work-detail?id='+w.id);assert.equal(d.work.status,'CLOSED');assert.equal(d.costs.length,1);assert.equal(d.evidence.length,1);assert.equal(d.materials.length,2);assert.equal(d.materials[0].returnable,1);assert.ok(d.audit.length>=4);
  s=await snap();const plan=s.plans[0];await act('schedule',plan.id,0,{start:'2026-12-26',horizon:30,enabled:true,reason:'Test'});const ticks=await act('run-schedules','',0,{});assert.equal(ticks[0].status,'SUCCESS');assert.deepEqual(await act('run-schedules','',0,{}),[]);const gen=await act('generate',plan.id,0,{from:'2026-12-19',to:'2027-01-09'});assert.ok(gen.replayed>0);
  const pm=s.orders.find((o:any)=>o.pm&&o.assignee==='alex'&&o.status==='ASSIGNED');
  await persona('hvac');w=await act('transition',pm.id,pm.version,{action:'START',reason:'Inspection'});
  const checklist=await req('/api/fm/v1/work-detail?id='+w.id);const failed=await act('check-item',w.id,w.version,{item:checklist.checklist[0].index,result:'FAIL',note:'Observed defect'});assert.ok(failed.followup);
  await act('transition',w.id,failed.work.version,{action:'COMPLETE',reason:'Incomplete checklist'},400);
  await persona('supervisor');s=await snap();assert.ok(s.requests.some((r:any)=>r.id===failed.followup));assert.ok(s.report.failedOpen>=1);
  const csv='LocationCode,Tag,Name,Category,Manufacturer,Model,Serial,Condition\n'+x.code+',HTTP-IMPORT,Test asset,HVAC,,,,3';
  const preview=await act('preview-import','',0,{csv});assert.equal(preview.valid,true);
  const receipt=await act('commit-import','',0,{csv,digest:preview.digest});assert.equal(receipt.created,1);
  assert.match(await req('/api/fm/v1/export?type=assets'),/HTTP-IMPORT/);assert.match(await req('/api/fm/v1/export?type=stock'),/FILTER-M8/);assert.match(await req('/api/fm/v1/export?type=stock-movements'),/RETURN/);
  await persona('alternate');s=await snap();assert.equal(s.assets.length,0);assert.equal(s.stock.length,0);assert.equal(s.stockHistory.length,0);assert.equal(s.orders.length,0);assert.equal(s.locations.length,1);await req('/api/fm/v1/work-detail?id='+w.id,undefined,404);
  const bad=await fetch(base+'/api/fm/v1/session',{method:'POST',headers:{cookie,'Content-Type':'application/json',Origin:'https://example.org'},body:JSON.stringify({persona:'supervisor'})});assert.equal(bad.status,403);
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()))}
});

test('background scheduler generates opted-in work without a manual run action',async()=>{
 const server=createDemo(':memory:',()=>new Date('2026-12-26T15:00:00.000Z'),{schedulerIntervalMs:20});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+(server.address() as {port:number}).port;let cookie='';
 async function req(path:string,body?:unknown){
 const r=await fetch(base+'/api/fm/v1'+path,{headers:{cookie,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})});
 if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie')!.split(';')[0];assert.equal(r.status,200);return r.json();
 }
 try{
 const before=await req('/snapshot'),p=before.plans.find((x:any)=>x.name.includes('Domestic pump'));
 await req('/action',{action:'schedule',id:p.id,version:0,input:{start:'2026-12-26',horizon:30,enabled:true,reason:'Opt in to automation'}});
 let snapshot=before;const deadline=Date.now()+3000;
 while(Date.now()<deadline){snapshot=await req('/snapshot');if(snapshot.scheduleRuns.some((x:any)=>x.actor==='fm-scheduler'&&x.plan===p.id))break;await new Promise(r=>setTimeout(r,20))}
 assert.ok(snapshot.scheduleRuns.some((x:any)=>x.actor==='fm-scheduler'&&x.status==='SUCCESS'&&x.generated>0));
 assert.ok(snapshot.orders.length>before.orders.length);
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()))}
});

test('commercial HTTP and HTML workflow: supplier, contract referral, independent approval and partial delivery',async()=>{
 const server=createDemo(':memory:',()=>new Date('2026-12-26T15:00:00Z'));
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+(server.address() as {port:number}).port;let cookie='';
 async function req(path:string,body?:unknown,expect=200){
  const r=await fetch(base+path,{headers:{cookie,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})});
  if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie')!.split(';')[0];assert.equal(r.status,expect,await r.clone().text());return r.headers.get('content-type')?.includes('json')?r.json():r.text();
 }
 const snap=()=>req('/api/fm/v1/snapshot'),persona=(key:string)=>req('/api/fm/v1/session',{persona:key}),act=(action:string,id:string,version:number,input:any,expect=200)=>req('/api/fm/v1/action',{action,id,version,input},expect);
 const source=readFileSync(new URL('../demo/public/app.js',import.meta.url),'utf8'),render=(page:string,state:any)=>vm.runInNewContext(source+'\nstate=fixture; '+page+'()', {fixture:state});
 try{
 let s=await snap();assert.equal(s.vendors.length,3);assert.equal(s.contracts.length,2);assert.equal(s.purchases.length,1);assert.equal(s.engagements.length,1);
 for(const p of ['vendors','contracts','purchases']){const markup=render(p,s);assert.match(markup,/<h1>/);assert.doesNotMatch(markup,/undefined|\[object Object\]/)}
 const seeded=s.purchases[0],stock=s.stock.find((x:any)=>x.id===seeded.part);
 await persona('dispatcher');s=await snap();assert.match(render('stock',s),/Request purchase/);
 const denied=await act('purchase-action',seeded.id,seeded.version,{action:'APPROVE',note:'Self approval'},403);
 assert.equal(denied.error,'DENIED');
 await persona('supervisor');let p=await act('purchase-action',seeded.id,seeded.version,{action:'APPROVE',note:'Approved'});
 p=await act('purchase-action',p.id,p.version,{action:'ORDER',note:'External order',orderRef:'PO-DEMO'});
 const r1=await act('purchase-receive',p.id,p.version,{partVersion:stock.version,quantity:5,reference:'D-1'});
 assert.equal(r1.purchase.status,'PART_RECEIVED');
 await act('purchase-receive',p.id,r1.purchase.version,{partVersion:r1.part.version,quantity:7,reference:'d-1'},409);
 const r2=await act('purchase-receive',p.id,r1.purchase.version,{partVersion:r1.part.version,quantity:7,reference:'D-2'});
 assert.equal(r2.purchase.status,'RECEIVED');assert.equal(r2.part.on_hand,stock.on_hand+12);
 s=await snap();assert.match(render('purchases',s),/PO-DEMO/);
 const capture={value:''};vm.runInNewContext(source+'\nstate=fixture; modal=(title,body)=>{capture.value=body}; purchaseDetail(purchaseId)',{fixture:s,purchaseId:p.id,capture});
 assert.match(capture.value,/D-1/);assert.match(capture.value,/D-2/);assert.doesNotMatch(capture.value,/Receive delivery/);
 let e=s.engagements[0];e=await act('engagement-action',e.id,e.version,{action:'ACKNOWLEDGE',note:'Provider confirmed'});
 e=await act('engagement-action',e.id,e.version,{action:'COMPLETE',note:'Provider service complete'});assert.equal(e.status,'COMPLETED');
 const site=s.locations.find((x:any)=>x.kind==='SITE'),v=await act('vendor-register','',0,{site:site.id,code:'TST',name:'<script>Provider</script>',kind:'BOTH',contact:'Demo'});
 const contract=await act('contract-register','',0,{vendor:v.id,reference:'TEST-1',title:'Test contract',scope:'Example',starts:'2026-12-25',ends:'2027-01-31',responseMinutes:30,resolutionMinutes:120});
 let request=await act('request','',0,{location:site.id,description:'Contract test'});
 let work=await act('assign',request.id,request.version,{assignee:'alex',priority:'P3'});
 const referral=await act('contract-refer',work.id,work.version,{contract:contract.id,reason:'Test referral'});
 assert.equal(referral.work,work.id);s=await snap();assert.match(render('vendors',s),/&lt;script&gt;Provider/);
 assert.match(await req('/api/fm/v1/export?type=contracts'),/TEST-1/);assert.match(await req('/api/fm/v1/export?type=purchases'),/PO-DEMO/);
 await persona('hvac');s=await snap();assert.deepEqual([s.vendors.length,s.contracts.length,s.engagements.length,s.purchases.length],[0,0,0,0]);
 await act('engagement-action',referral.id,referral.version,{action:'CANCEL',note:'Denied'},403);
 await req('/api/fm/v1/export?type=purchases',undefined,403);
 await persona('alternate');s=await snap();assert.deepEqual([s.vendors.length,s.contracts.length,s.engagements.length,s.purchases.length],[0,0,0,0]);
 await act('purchase-receive',p.id,r2.purchase.version,{partVersion:r2.part.version,quantity:1,reference:'D-3'},404);
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()))}
});

test('calendar and contractor compliance HTTP and UI contracts, revoked credential blocks new referral',async()=>{
 const server=createDemo(':memory:',()=>new Date('2026-12-26T15:00:00Z'));
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+(server.address() as {port:number}).port;let cookie='';
 async function req(path:string,body?:unknown,expect=200){
  const r=await fetch(base+path,{headers:{cookie,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})});
  if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie')!.split(';')[0];assert.equal(r.status,expect,await r.clone().text());return r.headers.get('content-type')?.includes('json')?r.json():r.text();
 }
 const snap=()=>req('/api/fm/v1/snapshot'),persona=(key:string)=>req('/api/fm/v1/session',{persona:key}),act=(action:string,id:string,version:number,input:any,expect=200)=>req('/api/fm/v1/action',{action,id,version,input},expect);
 const source=readFileSync(new URL('../demo/public/app.js',import.meta.url),'utf8'),render=(page:string,state:any)=>vm.runInNewContext(source+'\nstate=fixture; '+page+'()', {fixture:state});
 try{
 let s=await snap();assert.equal(s.businessCalendars.length,1);assert.match(render('sla',s),/Business v1/);assert.match(render('vendors',s),/Compliant/);assert.match(render('contracts',s),/Business calendar v1/);
 const site=s.businessCalendars[0].site,v=s.vendors.find((x:any)=>x.code==='MECH-SVC'),contract=s.contracts.find((x:any)=>x.vendor===v.id);
 const c2=await act('business-calendar',site,1,{weekdays:[1,2,3,4,5],opens:'08:00',closes:'16:00',holidays:['2026-12-28'],reason:'Revised'});
 assert.equal(c2.version,2);await act('business-calendar',site,1,{weekdays:[1],opens:'08:00',closes:'16:00',holidays:[],reason:'Stale'},409);
 await act('sla','',0,{site,priority:'P2',responseMinutes:60,resolutionMinutes:120,calendarVersion:2});
 let r=await act('request','',0,{location:site,description:'Business test'});let w=await act('assign',r.id,r.version,{assignee:'alex',priority:'P2'});
 assert.equal(w.due,'2026-12-29T15:00:00.000Z');
 const cred=v.compliance.credentials.find((x:any)=>x.kind==='INSURANCE');
 await act('credential-revoke',v.id,0,{credential:cred.id,reason:'Synthetic revocation'});
 await act('contract-refer',w.id,w.version,{contract:contract.id,reason:'Blocked'},403);
 s=await snap();assert.match(render('vendors',s),/Blocked/);
 const capture={value:''};vm.runInNewContext(source+'\nstate=fixture; modal=(title,body)=>{capture.value=body}; vendorDetail(vendorId)',{fixture:s,vendorId:v.id,capture});assert.match(capture.value,/Revoked/);assert.match(capture.value,/Insurance and certification evidence/);
 await act('vendor-credential',v.id,0,{kind:'INSURANCE',reference:'DEMO-INS-NEW',issuer:'Renewed insurer',starts:'2026-12-26',ends:'2027-12-26'});
 const referral=await act('contract-refer',w.id,w.version,{contract:contract.id,reason:'Valid renewal'});
 // Contract still pins calendar version 1: Saturday -> Monday 09:00 Toronto + 2h.
 assert.equal(referral.response_due,'2026-12-28T16:00:00.000Z');
 assert.match(await req('/api/fm/v1/export?type=credentials'),/DEMO-INS-NEW/);assert.match(await req('/api/fm/v1/export?type=work-costs'),/Inspection labor/);
 await persona('hvac');s=await snap();assert.equal(s.businessCalendars.length,0);assert.equal(s.vendors.length,0);
 await act('vendor-credential',v.id,0,{kind:'INSURANCE',reference:'DENIED',issuer:'x',starts:'2026-12-26',ends:'2027-12-26'},403);
 await persona('alternate');s=await snap();assert.equal(s.businessCalendars.length,0);assert.equal(s.vendors.length,0);await act('business-calendar',site,2,{weekdays:[1],opens:'08:00',closes:'16:00',holidays:[],reason:'Denied'},404);
 }finally{await new Promise<void>(r=>server.close(()=>r()))}
});
