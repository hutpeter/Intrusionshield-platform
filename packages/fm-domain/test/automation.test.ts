import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {Facilities,FMError,type Context} from '../src/fm.ts';
const c=(role:Context['role'],actorId=role.toLowerCase(),tenantId='a',sites:Context['sites']='*'):Context=>({role,actorId,tenantId,sites});
const admin=c('ADMIN'),sup=c('SUPERVISOR'),tech=c('TECHNICIAN','tech'),dispatcher=c('DISPATCHER'),requester=c('REQUESTER');
const fails=(f:()=>any,code:string)=>assert.throws(f,e=>e instanceof FMError&&e.code===code);
function fixture(path=':memory:'){
 let now=new Date('2026-12-26T15:00:00Z'),authorized=true;
 const clock=()=>now,auth=(tenant:string,_site:string,actor:string)=>authorized&&tenant==='a'&&actor==='tech';
 const db=new Facilities(path,clock,auth),site=db.addLocation(admin,{kind:'SITE',name:'Campus',code:'MAIN',timezone:'America/Toronto'});
 const input={name:'Daily check',location:site.id,anchor:'2026-12-26',frequency:'DAILY' as const,interval:1,checklist:['Observe condition'],assignee:'tech',priority:'P3' as const};
 return {db,site,input,clock,auth,setTime:(x:string)=>now=new Date(x),authorize:(x:boolean)=>authorized=x};
}
test('scheduler opt-in, manual overlap, pause, resume, persistent cursor and site isolation',()=>{
 const dir=mkdtempSync(join(tmpdir(),'ruby-fm-'));try{
 const path=join(dir,'demo.sqlite'),f=fixture(path);let db=f.db;
 const p=db.addPlan(sup,f.input);assert.deepEqual(db.runSchedules(sup),[]);
 db.generate(sup,p.id,'2026-12-26','2026-12-26');
 const config={start:'2026-12-26',horizon:2,enabled:true,reason:'Enable plan'};
 fails(()=>db.configureSchedule(tech,p.id,0,config),'DENIED');
 fails(()=>db.configureSchedule(c('SUPERVISOR','other','b'),p.id,0,config),'NOT_FOUND');
 db.configureSchedule(sup,p.id,0,config);
 const a=db.runSchedules(sup);assert.equal(a[0].generated,2);assert.equal(a[0].replayed,1);assert.equal(db.schedules(sup)[0].through_day,'2026-12-28');assert.deepEqual(db.runSchedules(sup),[]);
 assert.equal(db.schedules(c('SUPERVISOR','other','b')).length,0);assert.equal(db.schedules(c('SUPERVISOR','restricted','a',[])).length,0);
 fails(()=>db.configureSchedule(sup,p.id,0,config),'CONFLICT');
 db.configureSchedule(sup,p.id,1,{...config,enabled:false,reason:'Pause'});
 f.setTime('2027-01-03T15:00:00Z');assert.deepEqual(db.runSchedules(sup),[]);
 db.close();db=new Facilities(path,f.clock,f.auth);assert.equal(db.schedules(sup)[0].through_day,'2026-12-28');
 db.configureSchedule(sup,p.id,2,{...config,reason:'Resume'});
 const b=db.runSchedules(sup);assert.equal(b[0].from,'2026-12-29');assert.equal(b[0].to,'2027-01-05');assert.equal(b[0].generated,8);assert.equal(db.orders(sup).length,11);
 assert.equal(db.scheduleRuns(sup).length,2);db.close();
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test('failed scheduler window never advances, respects retry delay, recovers without duplicate work',()=>{
 const f=fixture(),{db}=f,p=db.addPlan(sup,f.input);
 db.configureSchedule(sup,p.id,0,{start:'2026-12-26',horizon:1,enabled:true,reason:'Enable'});
 f.authorize(false);let r=db.runSchedules(sup);assert.equal(r[0].status,'FAILED');assert.equal(db.schedules(sup)[0].through_day,null);assert.equal(db.orders(sup).length,0);
 f.authorize(true);assert.deepEqual(db.runSchedules(sup),[]);
 f.setTime('2026-12-26T15:06:00Z');r=db.runSchedules(sup);assert.equal(r[0].status,'SUCCESS');assert.equal(r[0].generated,2);assert.equal(db.orders(sup).length,2);
 assert.deepEqual(db.runSchedules(sup),[]);db.close();
});
test('future plan revision rewinds processed empty dates but preserves occurrence uniqueness',()=>{
 const f=fixture(),{db}=f,p=db.addPlan(sup,{...f.input,frequency:'MONTHLY'});
 db.configureSchedule(sup,p.id,0,{start:'2026-12-26',horizon:12,enabled:true,reason:'Enable'});
 assert.equal(db.runSchedules(sup)[0].generated,1);
 db.revisePlan(sup,p.id,1,{...f.input,anchor:'2027-01-01',effective:'2027-01-01',reason:'Daily from January'});
 assert.equal(db.schedules(sup)[0].through_day,'2026-12-31');
 const r=db.runSchedules(sup);assert.equal(r[0].generated,7);assert.equal(db.orders(sup).length,8);assert.deepEqual(db.runSchedules(sup),[]);db.close();
});
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1kAAAAASUVORK5CYII=','base64');
test('evidence scope, type and size checks, optimistic concurrency, integrity, retention through close',()=>{
 const {db,site}=fixture(),r=db.submit(requester,{location:site.id,description:'Inspect pump'});let w=db.assign(dispatcher,r.id,r.version,{assignee:'tech',priority:'P2'});
 const input={filename:'inspection.png',mime:'image/png',description:'Synthetic inspection photo',base64:png.toString('base64')};
 fails(()=>db.addEvidence(tech,w.id,w.version,input),'TRANSITION');
 w=db.transition(tech,w.id,w.version,'START','Inspect');
 fails(()=>db.addEvidence(sup,w.id,w.version,input),'DENIED');
 fails(()=>db.addEvidence(c('TECHNICIAN','other'),w.id,w.version,input),'NOT_FOUND');
 fails(()=>db.addEvidence(c('TECHNICIAN','tech','b'),w.id,w.version,input),'NOT_FOUND');
 fails(()=>db.addEvidence(tech,w.id,w.version,{...input,filename:'../photo.png'}),'VALIDATION');
 fails(()=>db.addEvidence(tech,w.id,w.version,{...input,mime:'application/pdf',filename:'photo.pdf'}),'VALIDATION');
 fails(()=>db.addEvidence(tech,w.id,w.version,{...input,base64:Buffer.alloc(1048577).toString('base64')}),'VALIDATION');
 fails(()=>db.addEvidence(tech,w.id,1,input),'CONFLICT');
 const a=db.addEvidence(tech,w.id,w.version,input);w=a.work;
 assert.equal(a.sha256,createHash('sha256').update(png).digest('hex'));assert.equal(db.evidence(sup,w.id).length,1);
 assert.ok(!('content' in db.evidence(sup,w.id)[0]));assert.deepEqual(db.evidenceFile(sup,w.id,a.id).content,png);
 fails(()=>db.addEvidence(tech,w.id,w.version,input),'CONFLICT');
 fails(()=>db.evidenceFile(c('TECHNICIAN','other'),w.id,a.id),'NOT_FOUND');
 fails(()=>db.evidenceFile(c('SUPERVISOR','other','b'),w.id,a.id),'NOT_FOUND');
 fails(()=>db.evidenceFile(c('SUPERVISOR','other','a',[]),w.id,a.id),'NOT_FOUND');
 w=db.transition(tech,w.id,w.version,'COMPLETE','Done');w=db.transition(sup,w.id,w.version,'CLOSE','Reviewed');
 assert.equal(db.evidence(sup,w.id).length,1);assert.ok(db.audit(sup,w.id).some(x=>x.action==='WORK_EVIDENCE_ATTACHED'));db.close();
});
