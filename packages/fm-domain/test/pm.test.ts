import test from 'node:test';
import assert from 'node:assert/strict';
import {Facilities,FMError,type Context} from '../src/fm.ts';
import {endOfLocalDay,matches,day} from '../src/calendar.ts';
import {csvExport} from '../src/csv.ts';
const at=()=>new Date('2026-12-26T15:00:00.000Z');
const c=(role:Context['role'],actorId=role.toLowerCase(),tenantId='a',sites:Context['sites']='*'):Context=>({role,actorId,tenantId,sites});
const admin=c('ADMIN'),sup=c('SUPERVISOR'),tech=c('TECHNICIAN','tech'),dispatch=c('DISPATCHER'),requester=c('REQUESTER');
const fails=(f:()=>any,code:string)=>assert.throws(f,e=>e instanceof FMError&&e.code===code);
function seed(){
 const db=new Facilities(':memory:',at,(tenant,site,actor)=>tenant==='a'&&actor==='tech');
 const site=db.addLocation(admin,{kind:'SITE',name:'Campus',code:'S',timezone:'America/Toronto'});
 const asset=db.addAsset(admin,{location:site.id,tag:'AHU',name:'Air handler',category:'HVAC'});
 const input={name:'Monthly filter',location:site.id,asset:asset.id,anchor:'2026-12-26',frequency:'MONTHLY' as const,interval:1,checklist:['Inspect filter','Record condition'],assignee:'tech',priority:'P3' as const};
 return {db,site,asset,input};
}
test('calendar month end, leap year, DST and canonical dates',()=>{
 assert(matches('2026-01-31','2026-02-28','MONTHLY',1));
 assert(matches('2024-02-29','2025-02-28','ANNUAL',1));
 assert(!matches('2026-01-31','2026-02-27','MONTHLY',1));
 assert.equal(endOfLocalDay('2026-03-08','America/Toronto'),'2026-03-09T03:59:59.999Z');
 fails(()=>day('2026-02-30'),'VALIDATION');
});
test('plan generation is idempotent, due is site local and scope enforced',()=>{
 const {db,input}=seed();const p=db.addPlan(sup,input);
 const a=db.generate(sup,p.id,'2026-12-26','2027-02-28');assert.equal(a.generated,3);
 const b=db.generate(sup,p.id,'2026-12-26','2027-02-28');assert.equal(b.replayed,3);assert.deepEqual(a.workIds,b.workIds);
 assert.equal(db.work(tech,a.workIds[0]).due,'2026-12-27T04:59:59.999Z');
 assert.equal(db.checklist(tech,a.workIds[0]).length,2);
 fails(()=>db.generate(c('SUPERVISOR','other','b'),p.id,'2026-12-26','2027-02-28'),'NOT_FOUND');
 fails(()=>db.generate(sup,p.id,'2026-12-26','2029-01-01'),'VALIDATION');db.close();
});
test('plan revisions pin historical checklist; cannot revise generated dates',()=>{
 const {db,input}=seed();const p=db.addPlan(sup,input),a=db.generate(sup,p.id,'2026-12-26','2026-12-26');
 fails(()=>db.revisePlan(sup,p.id,1,{...input,effective:'2026-12-26',reason:'same day'}),'VALIDATION');
 db.revisePlan(sup,p.id,1,{...input,effective:'2027-01-01',checklist:['New checklist'],reason:'Reviewed new procedure'});
 fails(()=>db.revisePlan(sup,p.id,1,{...input,effective:'2027-02-01'}),'CONFLICT');
 const b=db.generate(sup,p.id,'2027-01-01','2027-01-31');
 assert.equal(db.checklist(tech,a.workIds[0]).length,2);assert.equal(db.checklist(tech,b.workIds[0])[0].label,'New checklist');
 db.revisePlan(sup,p.id,2,{...input,effective:'2027-02-01',active:false,reason:'Paused'});
 assert.equal(db.generate(sup,p.id,'2027-02-01','2027-02-28').generated,0);db.close();
});
test('PM checklist gates completion, failure creates linked follow-up and reopen resets current evidence',()=>{
 const {db,input}=seed();const p=db.addPlan(sup,input),id=db.generate(sup,p.id,'2026-12-26','2026-12-26').workIds[0];
 let w=db.transition(tech,id,1,'START','Started');
 fails(()=>db.transition(tech,id,w.version,'COMPLETE','Incomplete'),'VALIDATION');
 let r=db.checkItem(tech,id,w.version,{item:0,result:'FAIL',note:'Damaged filter'});assert(r.followup);
 assert.equal(db.request(dispatch,r.followup!).status,'SUBMITTED');assert.equal(db.report(sup).failedOpen,1);w=r.work;
 r=db.checkItem(tech,id,w.version,{item:1,result:'PASS',note:'Housing OK'});w=r.work;
 w=db.transition(tech,id,w.version,'COMPLETE','Inspection done');w=db.transition(sup,id,w.version,'CLOSE','Review evidence');
 w=db.transition(sup,id,w.version,'REOPEN','Recheck');w=db.transition(tech,id,w.version,'START','Recheck started');
 assert(db.checklist(tech,id).every(i=>i.result===null));assert.equal(db.checklist(tech,id)[0].history.length,1);
 fails(()=>db.transition(tech,id,w.version,'COMPLETE','Incomplete'),'VALIDATION');db.close();
});
test('SLA policy snapshot, explicit override reason and costs',()=>{
 const {db,site}=seed();db.setSla(sup,{site:site.id,priority:'P2',responseMinutes:30,resolutionMinutes:120});
 const r=db.submit(requester,{location:site.id,description:'Leak'});
 fails(()=>db.assign(dispatch,r.id,1,{assignee:'tech',priority:'P2',due:'2026-12-27T15:00:00.000Z'}),'VALIDATION');
 let w=db.assign(dispatch,r.id,1,{assignee:'tech',priority:'P2'});assert.equal(w.due,'2026-12-26T17:00:00.000Z');
 db.setSla(sup,{site:site.id,priority:'P2',responseMinutes:60,resolutionMinutes:240});
 assert.equal(db.orders(sup)[0].sla.policy_version,1);
 w=db.transition(tech,w.id,1,'START','Start');
 w=db.addCost(tech,w.id,w.version,{kind:'LABOR',description:'Repair',minutes:45,amountMinor:7500,currency:'CAD'});
 assert.equal(db.report(sup).costs.CAD,7500);assert.equal(db.report(sup).laborMinutes,45);
 fails(()=>db.addCost(tech,w.id,w.version,{kind:'MATERIAL',description:'Negative',amountMinor:-1,currency:'CAD'}),'VALIDATION');db.close();
});
test('CSV preview commit idempotency, bad row atomicity scope and export formula neutralization',()=>{
 const {db}=seed(),header='LocationCode,Tag,Name,Category,Manufacturer,Model,Serial,Condition\r\n';
 const csv=header+'S,NEW,"Fan, 2",HVAC,,,,4\r\n';
 const p=db.previewImport(sup,csv);assert(p.valid);assert.equal(db.assets(sup).length,1);
 fails(()=>db.commitImport(sup,csv+'S,OTHER,Fan,HVAC,,,,2',p.digest),'CONFLICT');
 const r=db.commitImport(sup,csv,p.digest);assert.equal(r.created,1);assert(db.commitImport(sup,csv,p.digest).replayed);
 const bad=header+'S,N1,Fan,HVAC,,,,2\r\nMISSING,N2,Fan,HVAC,,,,2';const q=db.previewImport(sup,bad);assert(!q.valid);
 fails(()=>db.commitImport(sup,bad,q.digest),'VALIDATION');assert.equal(db.assets(sup).length,2);
 fails(()=>db.commitImport(c('SUPERVISOR','restricted','a',[]),csv,p.digest),'NOT_FOUND');
 assert(csvExport(['Name'],[['=HYPERLINK("bad")']]).includes("'=HYPERLINK"));db.close();
});
test('asset retirement blocked with active plan and versioned updates audited',()=>{
 const {db,input,asset}=seed();db.addPlan(sup,input);
 fails(()=>db.updateAsset(sup,asset.id,1,{name:'AHU',category:'HVAC',status:'RETIRED',reason:'Replace'}),'CONFLICT');
 const a=db.updateAsset(sup,asset.id,1,{name:'AHU',category:'HVAC',condition:2,status:'ACTIVE',reason:'Condition survey'});
 assert.equal(a.condition,2);assert.equal(a.version,2);fails(()=>db.updateAsset(sup,asset.id,1,{name:'AHU',category:'HVAC',status:'ACTIVE',reason:'Stale'}),'CONFLICT');db.close();
});
