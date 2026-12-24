import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../store.mjs';
import {createServer} from '../server.mjs';
import {demoUsers as u} from '../domain.mjs';
import {parseHrisCsv} from '../public/hris-client.js';
import {managementReport} from '../reporting.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const withStore=fn=>{const s=openStore(':memory:');try{fn(s)}finally{s.close()}};
const baseRow={externalId:'EMP-0001',name:'Alex Rivera',department:'Operations',site:'Central campus',status:'Active'};
const importRows=(s,records,actor=u.specialist)=>{let p=s.hris.preview(actor,records);return s.hris.apply(actor,{records,revision:p.revision,digest:p.digest})};
const patch=(s,c,action,data)=>s.update(u.specialist,c.id,{version:c.version,action,data});
const caseData={type:'Workplace accommodation',priority:'Normal',opened:'2026-12-24',review:'2026-12-30',summary:'Synthetic'};

test('CSV canonical mapping, quotes, BOM and malformed rows',()=>{
 const rows=parseHrisCsv('\uFEFFstatus,externalId,site,name,department\r\nActive,emp-0008,"North, campus","Kim ""K"" Lee",Facilities\r\n');
 assert.deepEqual(rows,[{externalId:'emp-0008',name:'Kim "K" Lee',department:'Facilities',site:'North, campus',status:'Active'}]);
 assert.throws(()=>parseHrisCsv('a,b\n1,2'),/headers/);
 assert.throws(()=>parseHrisCsv('externalId,name,department,site,status\nabc,"open'),/Unterminated/);
 assert.throws(()=>parseHrisCsv('externalId,name,department,site,status\nabc,Name,Dept'),/wrong number/);
});

test('HRIS preview validates canonical types, duplicate IDs, extra fields and does not mutate',()=>withStore(s=>{
 const original=s.hris.directory(u.specialist);
 const records=[{...baseRow,externalId:'emp-0001',name:'Changed'},{...baseRow,externalId:'EMP-0001'}, {...baseRow,externalId:'EMP-0002',status:'Unknown'}, {...baseRow,externalId:'EMP-0003',tenant:'south'}];
 const preview=s.hris.preview(u.specialist,records);
 assert.equal(preview.digest,null);assert.equal(preview.errors.length,3);
 assert.deepEqual(s.hris.directory(u.specialist),original);
 assert.throws(()=>s.hris.preview(u.employee,records),{status:403});
 assert.throws(()=>s.hris.preview(u.specialist,[]),{status:400});
}));

test('HRIS import creates tenant-local identity, idempotent replay, and stale/tampered preview rejection',()=>withStore(s=>{
 const records=[{...baseRow,externalId:'EMP-0007',name:'Robin Taylor'},baseRow];
 const preview=s.hris.preview(u.specialist,records);
 assert.deepEqual(preview.counts,{create:1,update:0,unchanged:1});
 assert.equal(s.hris.directory(u.specialist).rows.length,5);
 const input={records,revision:preview.revision,digest:preview.digest};
 assert.throws(()=>s.hris.apply(u.other,input),{status:409});
 assert.throws(()=>s.hris.apply(u.specialist,{...input,records:[{...records[0],name:'Tampered'},baseRow]}),{status:409});
 const r=s.hris.apply(u.specialist,input);assert.equal(r.revision,2);assert.equal(r.counts.create,1);assert.equal(r.replayed,false);
 const r2=s.hris.apply(u.specialist,input);assert.equal(r2.replayed,true);assert.equal(s.hris.directory(u.specialist).rows.length,6);
 const employee=s.people(u.specialist).find(e=>e.externalId==='EMP-0007');
 assert.ok(employee.id.startsWith('EMP-'));
 assert.throws(()=>s.create(u.other,{...caseData,employeeId:employee.id}),{status:404});
 assert.equal(s.create(u.specialist,{...caseData,employeeId:employee.id}).employeeName,'Robin Taylor');
 const old=s.hris.preview(u.specialist,[{...baseRow,site:'New site'}]);
 importRows(s,[{...baseRow,department:'Facilities'}]);
 assert.throws(()=>s.hris.apply(u.specialist,{records:[{...baseRow,site:'New site'}],revision:old.revision,digest:old.digest}),{status:409});
 assert.equal(s.hris.history(u.specialist).length,2);
}));

test('HRIS department change updates linked reference, removes old manager access and preserves evidence',()=>withStore(s=>{
 const before=s.detail(u.specialist,'DA-1024');
 const receipt=importRows(s,[{...baseRow,department:'Facilities',site:'North campus',status:'Inactive'}]);
 assert.equal(receipt.casesUpdated,1);
 const after=s.detail(u.specialist,'DA-1024');
 assert.equal(after.version,before.version+1);assert.equal(after.department,'Facilities');assert.equal(after.employeeStatus,'Inactive');
 assert.deepEqual(after.notes,before.notes);assert.deepEqual(after.history,before.history);
 assert.throws(()=>s.detail(u.manager,before.id),{status:404});
 assert.equal(s.detail(u.employee,before.id).department,'Facilities');
 assert.ok(!s.people(u.specialist).some(x=>x.id==='e1'));
 assert.throws(()=>s.create(u.specialist,{...caseData,employeeId:'e1'}),{status:409});
 assert.throws(()=>s.create(u.employee,caseData),{status:409});
 assert.throws(()=>s.update(u.specialist,before.id,{version:before.version,action:'note',data:{text:'Stale edit'}}),{status:409});
 assert.ok(s.audit(u.auditor).some(e=>e.event==='Employee reference synchronized'));
 assert.ok(!s.audit(u.auditor).some(e=>JSON.stringify(e).includes('Facilities')));
}));

test('HRIS persisted roster and import receipt survive restart',()=>{
 const dir=mkdtempSync(join(tmpdir(),'dam-hris-')),file=join(dir,'data.sqlite');let s=openStore(file);
 try{const receipt=importRows(s,[{...baseRow,name:'Synthetic revised name'}]);s.close();s=openStore(file);
 assert.equal(s.hris.directory(u.specialist).revision,receipt.revision);
 assert.equal(s.detail(u.specialist,'DA-1024').employeeName,'Synthetic revised name');
 assert.equal(s.hris.history(u.specialist)[0].digest,receipt.digest);}
 finally{s.close();rmSync(dir,{recursive:true,force:true})}
});

test('reminder policy rejects malformed, stale and unauthorized edits',()=>withStore(s=>{
 const before=s.reminders.rules(u.specialist);
 assert.throws(()=>s.reminders.setRules(u.specialist,{...before,escalationDays:0}),{status:400});
 assert.throws(()=>s.reminders.setRules(u.specialist,{...before,tasksEnabled:'yes'}),{status:400});
 assert.throws(()=>s.reminders.setRules(u.employee,before),{status:403});
 const next=s.reminders.setRules(u.specialist,{...before,reviewLeadDays:0});assert.equal(next.version,1);
 assert.throws(()=>s.reminders.setRules(u.specialist,before),{status:409});
 assert.equal(s.reminders.rules(u.other).version,0);
}));

test('outbox exact lead and threshold dates, deduplication and no sensitive text',()=>withStore(s=>{
 const policy=s.reminders.rules(u.specialist);
 s.reminders.setRules(u.specialist,{...policy,reviewLeadDays:4,tasksEnabled:false,escalationDays:2});
 const a=s.reminders.generate(u.specialist,{asOf:'2026-12-24'});assert.ok(a.added>0);
 let rows=s.reminders.list(u.specialist),rem=rows.find(x=>x.caseId==='DA-1024');
 assert.equal(rem.stage,'Reminder');assert.equal(rem.kind,'Case review');assert.equal(rem.due,'2026-12-28');
 assert.ok(!JSON.stringify(rows).includes('Alex Rivera'));assert.ok(!JSON.stringify(rows).includes('Restricted synthetic'));
 assert.equal(s.reminders.generate(u.specialist,{asOf:'2026-12-24'}).added,0);
 const esc=s.reminders.generate(u.specialist,{asOf:'2026-12-30'});
 assert.ok(esc.added>0);rows=s.reminders.list(u.specialist);
 assert.equal(rows.find(x=>x.id===rem.id).status,'Superseded');
 const newRem=rows.find(x=>x.caseId==='DA-1024'&&x.status==='Pending review');
 assert.equal(newRem.stage,'Escalation');
 assert.throws(()=>s.reminders.reviewed(u.other,newRem.id),{status:404});
 assert.throws(()=>s.reminders.reviewed(u.manager,newRem.id),{status:403});
 s.reminders.reviewed(u.specialist,newRem.id);
 assert.equal(s.reminders.generate(u.specialist,{asOf:'2026-12-30'}).added,0);
 assert.equal(s.reminders.list(u.specialist).find(x=>x.id===newRem.id).status,'Reviewed');
 assert.ok(!s.reminders.list(u.other).some(x=>x.caseId==='DA-1024'));
}));

test('outbox pending entries superseded as soon as review/task obligation changes',()=>withStore(s=>{
 let c=s.detail(u.specialist,'DA-1024');
 s.reminders.generate(u.specialist,{asOf:'2026-12-28'});
 let rows=s.reminders.list(u.specialist).filter(x=>x.caseId===c.id&&x.status==='Pending review');
 assert.ok(rows.some(x=>x.kind==='Case task'));assert.ok(rows.some(x=>x.kind==='Case review'));
 c=patch(s,c,'completeTask',{id:c.actions[0].id});
 assert.equal(s.reminders.list(u.specialist).find(x=>x.caseId===c.id&&x.kind==='Case task').status,'Superseded');
 c=patch(s,c,'review',{review:'2027-01-15',priority:c.priority,reason:'Synthetic new date'});
 assert.equal(s.reminders.list(u.specialist).find(x=>x.caseId===c.id&&x.kind==='Case review').status,'Superseded');
 s.reminders.generate(u.specialist,{asOf:'2027-01-15'});
 const pending=s.reminders.list(u.specialist).find(x=>x.caseId===c.id&&x.status==='Pending review');assert.equal(pending.due,'2027-01-15');
 c=patch(s,c,'assign',{ownerId:'s3',reason:'Synthetic reassignment'});
 assert.equal(s.reminders.list(u.specialist).find(x=>x.id===pending.id).status,'Superseded');
 s.reminders.generate(u.specialist,{asOf:'2027-01-15'});
 assert.ok(s.reminders.list(u.specialist).some(x=>x.caseId===c.id&&x.ownerId==='s3'&&x.status==='Pending review'));
}));

test('report metrics, date semantics, tenant scope and suppression',()=>withStore(s=>{
 const r=s.report(u.specialist,'2026-12-30');
 assert.equal(r.totals.cases,5);assert.equal(r.totals.open,5);assert.equal(r.totals.overdueReviews,2);
 assert.equal(r.totals.reviewDueWithin7Days,3);assert.equal(r.totals.openTasks,5);
 assert.equal(r.totals.unassigned,1);assert.equal(r.departmentBreakdown,null);
 assert.equal(s.report(u.other,'2026-12-30').totals.cases,1);
 assert.equal(s.report(u.auditor,'2026-12-30').totals.cases,5);
 assert.throws(()=>s.report(u.employee,'2026-12-30'),{status:403});
 assert.ok(!JSON.stringify(r).includes('Alex Rivera'));
 const c=s.detail(u.specialist,'DA-1024');
 const fake=[...Array(3)].map((_,i)=>({...c,id:'x'+i,department:'A'})).concat([...Array(3)].map((_,i)=>({...c,id:'y'+i,department:'B'})));
 assert.deepEqual(managementReport(fake,'2026-12-30').departmentBreakdown,[{label:'A',count:3},{label:'B',count:3}]);
 assert.equal(managementReport(fake.slice(0,5),'2026-12-30').departmentBreakdown,null);
}));

test('enterprise HTTP endpoints honor role gates and server-side discrepancies',async()=>{
 const srv=createServer({database:':memory:'});await new Promise(r=>srv.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+srv.address().port;
 async function login(persona){const r=await fetch(base+'/api/demo-login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({persona})});return r.headers.get('set-cookie').split(';')[0]}
 async function req(path,cookie,method='GET',body){return fetch(base+'/api/'+path,{method,headers:{cookie,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined})}
 try{
  const s=await login('specialist'),m=await login('manager'),a=await login('auditor');
  assert.equal((await req('hris/directory',m)).status,403);assert.equal((await req('hris/preview',a,'POST',{records:[baseRow]})).status,403);
  const records=[{...baseRow,site:'New site'}];
  const preview=await (await req('hris/preview',s,'POST',{records})).json();
  assert.equal((await req('hris/apply',s,'POST',{records,revision:preview.revision,digest:preview.digest})).status,200);
  assert.equal((await req('reminders/generate',a,'POST',{})).status,403);
  const gen=await (await req('reminders/generate',s,'POST',{asOf:'2026-12-28'})).json();assert.ok(gen.added>0);
  assert.equal((await req('reminders/outbox',m)).status,403);
  assert.equal((await req('reports/management',a)).status,200);
  assert.equal((await req('reports/management',m)).status,403);
  assert.equal((await fetch(base+'/hris-client.js')).status,200);
 }finally{await new Promise(r=>srv.close(r))}
});

test('reminder policy and outbox persist; disabling a rule supersedes pending obligations',()=>{
 const dir=mkdtempSync(join(tmpdir(),'dam-reminders-')),file=join(dir,'data.sqlite');let s=openStore(file);
 try {
  const rules=s.reminders.setRules(u.specialist,{...s.reminders.rules(u.specialist),reviewLeadDays:7,tasksEnabled:false});
  const result=s.reminders.generate(u.specialist,{asOf:'2026-12-28'});assert.ok(result.added>0);
  const entry=s.reminders.list(u.specialist).find(x=>x.caseId==='DA-1024');assert.ok(entry);
  s.close();s=openStore(file);
  assert.equal(s.reminders.rules(u.specialist).version,rules.version);
  assert.equal(s.reminders.list(u.specialist).find(x=>x.id===entry.id).status,'Pending review');
  s.reminders.setRules(u.specialist,{...rules,reviewsEnabled:false});
  assert.equal(s.reminders.list(u.specialist).find(x=>x.id===entry.id).status,'Superseded');
  assert.equal(s.reminders.generate(u.specialist,{asOf:'2026-12-28'}).eligible,0);
 }finally{s.close();rmSync(dir,{recursive:true,force:true})}
});
