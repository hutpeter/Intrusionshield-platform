import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../store.mjs';
import {createServer} from '../server.mjs';
import {demoUsers as u} from '../domain.mjs';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const withStore=fn=>{const s=openStore(':memory:');try{fn(s)}finally{s.close()}};
const patch=(s,c,action,data,actor=u.specialist)=>s.update(actor,c.id,{version:c.version,action,data});
const get=(s,id='DA-1024')=>s.detail(u.specialist,id);

test('case assignment is tenant-scoped, named and reasoned',()=>withStore(s=>{
 let c=get(s);
 assert.deepEqual(s.specialists(u.specialist).map(x=>x.id),['s1','s3']);
 assert.deepEqual(s.specialists(u.manager),[]);
 assert.throws(()=>patch(s,c,'assign',{ownerId:'s2',reason:'External specialist'}),{status:400});
 assert.throws(()=>patch(s,c,'assign',{ownerId:'s3',reason:' '}),{status:400});
 c=patch(s,c,'assign',{ownerId:'s3',reason:'Specialist reassignment'});
 assert.equal(c.owner,'Jamie Park');assert.equal(c.ownerId,'s3');
 assert.equal(c.history.at(-1).kind,'Case assignment');assert.equal(c.history.at(-1).actorId,'s1');
 assert.equal(c.history.at(-1).reason,'Specialist reassignment');
 assert.throws(()=>patch(s,c,'assign',{ownerId:'s3',reason:'same'}),{status:409});
 assert.equal(s.detail(u.employee,c.id).history,undefined);
}));

test('decision rationale required; records are immutable through case API and stripped from audit and manager',()=>withStore(s=>{
 let c=get(s),id=c.accommodations[0].id;
 assert.throws(()=>patch(s,c,'accommodationStatus',{id,status:'Approved'}),{status:400});
 assert.equal(get(s).version,c.version);
 c=patch(s,c,'accommodationStatus',{id,status:'Approved',reason:'SYNTHETIC PRIVATE rationale'});
 assert.equal(c.history.at(-1).recordId,id);assert.equal(c.history.at(-1).from,'Proposed');assert.equal(c.history.at(-1).to,'Approved');
 assert.match(c.history.at(-1).at,/T/);
 assert.equal(s.detail(u.manager,c.id).history,undefined);
 const events=s.audit(u.auditor);assert.equal(events.some(e=>JSON.stringify(e).includes('SYNTHETIC PRIVATE')),false);
 const decision=events.find(e=>e.event==='accommodationStatus');assert.equal(decision.details.to,'Approved');
 assert.equal(decision.details.recordId,id);
 assert.throws(()=>patch(s,c,'transition',{status:'Active'}),{status:400});
 c=patch(s,c,'transition',{status:'Active',reason:'Approved work arrangement'});
 assert.equal(c.status,'Active');
 assert.equal(c.history.length,2);
}));

test('hold prevents stage and approval decisions but leaves review and task queue visible',()=>withStore(s=>{
 let c=get(s);c=patch(s,c,'hold',{reason:'Awaiting synthetic information'});
 assert.ok(c.hold);assert.equal(c.status,'Planning');
 assert.throws(()=>patch(s,c,'accommodationStatus',{id:c.accommodations[0].id,status:'Approved',reason:'test'}),{status:409});
 assert.throws(()=>patch(s,c,'transition',{status:'Assessment',reason:'test'}),{status:409});
 const q=s.queue(u.specialist,'2026-12-30').rows.filter(x=>x.caseId===c.id);
 assert.ok(q.some(x=>x.kind==='On hold'));assert.ok(q.some(x=>x.kind==='Overdue review'));
 assert.ok(!q.some(x=>x.kind.endsWith('decision')));
 assert.equal(s.detail(u.employee,c.id).onHold,true);
 assert.equal(s.detail(u.employee,c.id).hold,undefined);
 c=patch(s,c,'resume',{reason:'Information received'});assert.equal(c.hold,null);
 assert.ok(s.queue(u.specialist,'2026-12-30').rows.some(x=>x.caseId===c.id&&x.kind==='Accommodation decision'));
}));

test('queue reports dated work, correct assignee, overdue days and isolation',()=>withStore(s=>{
 let c=get(s);
 c=patch(s,c,'task',{title:'Synthetic internal examination',due:'2026-12-20',visibility:'Internal',assigneeId:'s3'});
 const t=c.actions.at(-1);const q=s.queue(u.specialist,'2026-12-24');
 assert.equal(q.horizon,'2026-12-31');
 const row=q.rows.find(r=>r.itemId===t.id);
 assert.equal(row.kind,'Overdue task');assert.equal(row.daysOverdue,4);assert.equal(row.responsibleId,'s3');
 assert.equal(row.title,'Internal task');assert.ok(q.rows.some(r=>r.kind==='Unassigned intake'));
 assert.ok(!s.queue(u.other,'2026-12-24').rows.some(r=>r.caseId==='DA-1024'));
 assert.throws(()=>s.queue(u.manager,'2026-12-24'),{status:403});
 assert.throws(()=>s.queue(u.specialist,'invalid'),{status:400});
 c=patch(s,c,'taskAssign',{id:t.id,assigneeId:'',reason:'Return to queue'});
 assert.equal(c.actions.at(-1).assigneeId,null);assert.equal(get(s).actions.at(-1).assigneeId,null);
 c=patch(s,c,'completeTask',{id:t.id});assert.ok(c.actions.at(-1).completedAt);
 assert.ok(!s.queue(u.specialist,'2026-12-24').rows.some(r=>r.itemId===t.id));
}));

test('employee acknowledgements and shared correspondence are own-case only',()=>withStore(s=>{
 let c=get(s),id=c.accommodations[0].id;
 assert.throws(()=>patch(s,c,'acknowledge',{kind:'accommodation',id},u.employee),{status:409});
 c=patch(s,c,'accommodationStatus',{id,status:'Approved',reason:'Synthetic approval'});
 assert.throws(()=>patch(s,c,'acknowledge',{kind:'accommodation',id}),{status:403});
 let e=patch(s,c,'acknowledge',{kind:'accommodation',id},u.employee);
 assert.ok(e.accommodations[0].acknowledgedAt);assert.ok(!Object.hasOwn(e.accommodations[0],'acknowledgement'));
 c=get(s);assert.equal(c.accommodations[0].acknowledgement.actorId,'e1');
 assert.throws(()=>patch(s,c,'acknowledge',{kind:'accommodation',id},u.employee),{status:409});
 c=patch(s,c,'message',{text:'SYNTHETIC INTERNAL',visibility:'Internal'});
 c=patch(s,c,'message',{text:'SYNTHETIC SHARED',visibility:'Employee'});
 e=patch(s,c,'message',{text:'Employee reply',visibility:'Internal'},u.employee);
 assert.deepEqual(e.messages.map(m=>m.text),['SYNTHETIC SHARED','Employee reply']);
 assert.equal(s.detail(u.manager,c.id).messages,undefined);
 assert.equal(get(s).messages.at(-1).visibility,'Employee');
 assert.throws(()=>patch(s,get(s,'DA-1025'),'message',{text:'Other case'},u.employee),{status:404});
 assert.ok(!s.audit(u.auditor).some(e=>JSON.stringify(e).includes('SYNTHETIC INTERNAL')));
}));

test('successful detail reads logged and denied cross-tenant reads not exposed',()=>withStore(s=>{
 const id='DA-1024';s.detail(u.employee,id);
 const log=s.audit(u.auditor).find(x=>x.case_id===id&&x.actor==='e1'&&x.kind==='Read');
 assert.equal(log.event,'Case viewed');assert.throws(()=>s.detail(u.other,id),{status:404});
 assert.ok(!s.audit(u.other).some(x=>x.case_id===id));s.list(u.specialist);
 assert.ok(s.audit(u.auditor).some(x=>x.event==='Case register viewed'&&x.details.count===5));
}));

test('additive legacy database migration preserves case, role and historical audit',()=>{
 const dir=mkdtempSync(join(tmpdir(),'ruby-da-migrate-')),dbfile=join(dir,'legacy.sqlite');
 try {
  const old=new DatabaseSync(dbfile);
  old.exec('CREATE TABLE cases(tenant TEXT NOT NULL,id TEXT NOT NULL,version INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(tenant,id)); CREATE TABLE audit(tenant TEXT NOT NULL,seq INTEGER PRIMARY KEY AUTOINCREMENT,case_id TEXT NOT NULL,actor TEXT NOT NULL,event TEXT NOT NULL,at TEXT NOT NULL);');
  const legacy={id:'DA-OLD',tenant:'north',employeeId:'e1',employeeName:'Alex Rivera',department:'Operations',site:'Central campus',type:'Workplace accommodation',status:'Intake',priority:'Normal',opened:'2026-12-23',review:'2026-12-27',owner:'Morgan Ellis',summary:'Synthetic legacy',claimRef:'',absence:[],restrictions:[],actions:[{id:'task1',title:'Legacy task',due:'2026-12-27',done:false,visibility:'Employee'}],accommodations:[],plan:[],notes:[],documents:[],version:3};
  old.prepare('INSERT INTO cases VALUES(?,?,?,?)').run('north',legacy.id,3,JSON.stringify(legacy));
  old.prepare('INSERT INTO audit(tenant,case_id,actor,event,at) VALUES(?,?,?,?,?)').run('north',legacy.id,'s1','Case created','2026-12-23T00:00:00Z');
  old.close();
  let s=openStore(dbfile);
  const c=s.detail(u.specialist,legacy.id);assert.equal(c.ownerId,'s1');assert.equal(c.actions[0].assigneeId,'s1');assert.equal(c.version,3);assert.deepEqual(c.history,[]);
  let entry=s.audit(u.auditor).find(x=>x.event==='Case created');assert.equal(entry.kind,'Write');assert.deepEqual(entry.details,{});
  patch(s,c,'assign',{ownerId:'s3',reason:'New owner'});s.close();
  s=openStore(dbfile);assert.equal(s.detail(u.specialist,legacy.id).ownerId,'s3');s.close();
 }finally{rmSync(dir,{recursive:true,force:true})}
});

test('HTTP queue, assignment, rationale and employee routes enforce session role',async()=>{
 const srv=createServer({database:':memory:'});await new Promise(r=>srv.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+srv.address().port;
 async function login(persona){const res=await fetch(base+'/api/demo-login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({persona})});return res.headers.get('set-cookie').split(';')[0]}
 async function request(path,cookie,method='GET',data){return fetch(base+'/api/'+path,{method,headers:{cookie,...(data?{'Content-Type':'application/json'}:{})},body:data?JSON.stringify(data):undefined})}
 try {
  const s=await login('specialist'),e=await login('employee'),o=await login('other');
  const staff=await (await request('specialists',s)).json();assert.equal(staff.length,2);
  assert.equal((await request('work-queue?asOf=2026-12-24',e)).status,403);
  const q=await (await request('work-queue?asOf=2026-12-24',s)).json();assert.ok(q.rows.length);
  const c=await (await request('cases/DA-1024',s)).json();
  assert.equal((await request('cases/DA-1024',s,'PATCH',{version:c.version,action:'assign',data:{ownerId:'s3'}})).status,400);
  const assigned=await (await request('cases/DA-1024',s,'PATCH',{version:c.version,action:'assign',data:{ownerId:'s3',reason:'Synthetic'}})).json();assert.equal(assigned.ownerId,'s3');
  assert.equal((await request('cases/DA-1024',o,'PATCH',{version:assigned.version,action:'hold',data:{reason:'Synthetic'}})).status,404);
  const reply=await request('cases/DA-1024',e,'PATCH',{version:assigned.version,action:'message',data:{text:'Synthetic employee reply'}});
  assert.equal(reply.status,200);assert.equal((await reply.json()).messages.length,1);
 } finally {await new Promise(r=>srv.close(r))}
});
