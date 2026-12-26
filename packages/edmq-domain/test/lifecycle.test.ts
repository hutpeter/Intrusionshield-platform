import { test } from 'node:test';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { Edmq,operator,reviewer,seed } from '../src/edmq.ts';
import { type PublicationRequest } from '../src/lifecycle.ts';
import { type ResolutionRequest } from '../src/vee.ts';
const start='2026-12-25T08:00:00.000Z',step=900000;
const ts=(i:number)=>new Date(Date.parse(start)+i*step).toISOString();
const other={...operator,tenantId:'other'};
function wrap(fn:(e:Edmq)=>void){const e=new Edmq();try{fn(e);}finally{e.close();}}
function register(e:Edmq,id:string,values:(number|null)[],kind:'interval-energy'|'cumulative-energy'='interval-energy'){
 e.register(operator,{id,site:'Site A',asset:'Meter',name:id,source:'synthetic',unit:'kWh',intervalMinutes:15,min:0,max:10000,multiplier:1,windowStart:start,windowEnd:ts(values.length)});
 e.calculations.classify(operator,{pointId:id,kind,reason:'Known synthetic measurement semantics'},0);
 const rows=values.flatMap((v,i)=>v===null?[]:[{pointId:id,eventId:id+'-'+i,timestamp:ts(i),receivedAt:new Date(Date.parse(ts(i))+1000).toISOString(),value:v,unit:'kWh'}]);if(rows.length)e.ingest(operator,rows);
}
function ingest(e:Edmq,id:string,i:number,value:number,eventId:string,unit='kWh'){e.ingest(operator,[{pointId:id,eventId,timestamp:ts(i),receivedAt:new Date(Date.parse(ts(i))+1000).toISOString(),value,unit}]);}
function resolve(e:Edmq,id:string,i:number,request:ResolutionRequest){const p=e.proposeResolution(operator,id,ts(i),request);return e.decide(reviewer,p.id,true,'Verified synthetic evidence');}
const profile=(e:Edmq,id:string,modulus:number|null=1000)=>e.lifecycle.saveCounter(operator,{pointId:id,classificationVersion:1,modulus,maxDelta:100,reason:'Synthetic normalized counter specification'},0);
const counter=(id:string,a:number,b:number)=>({pointId:id,version:1,start:ts(a),end:ts(b)});
const pub=(id:string,a:number,b:number,allowEstimates=false):PublicationRequest=>({datasetId:'DATASET',name:'Trusted energy',target:{kind:'point',id,version:1},start:ts(a),end:ts(b),allowEstimates,reason:'Synthetic downstream reporting'});
test('duplicate resolution selects exact valid evidence and keeps the raw quality score independent',()=>wrap(e=>{
 register(e,'P',[10,11,12]);ingest(e,'P',0,13,'dup');ingest(e,'P',0,500,'bad-unit','Wh');
 const before=e.raw(operator),score=e.summary(operator).score,slot=e.slots(operator,'P')[0];
 assert.equal(slot.trustedValue,null);assert.throws(()=>e.proposeResolution(operator,'P',ts(0),{method:'MANUAL',manualValue:10,reason:'Cannot bypass duplicate'}),/explicit selection/);
 assert.throws(()=>e.proposeResolution(operator,'P',ts(0),{method:'SELECT_RAW',selectedRawId:slot.raw.find(r=>r.unit==='Wh')!.rawId,reason:'Bad units'}),/fails unit/);
 const correct=slot.raw.find(r=>r.value===10)!;const r=e.proposeResolution(operator,'P',ts(0),{method:'SELECT_RAW',selectedRawId:correct.rawId,reason:'Verified source sequence'});
 assert.equal(e.slots(operator,'P')[0].trustedValue,null);assert.throws(()=>e.decide({...reviewer,actorId:operator.actorId},r.id,true,'self'),/own revision/);
 e.decide(reviewer,r.id,true,'Confirmed');assert.equal(e.slots(operator,'P')[0].trustedValue,10);assert.equal(e.slots(operator,'P')[0].issues.find(x=>x.rule==='DUPLICATE')?.status,'RESOLVED');assert.equal(e.summary(operator).score,score);assert.deepEqual(e.raw(operator),before);
 ingest(e,'P',0,14,'new-arrival');assert.equal(e.slots(operator,'P')[0].trustedValue,null);
 const next=resolve(e,'P',0,{method:'SELECT_RAW',selectedRawId:correct.rawId,reason:'Reviewed all original events'});assert.equal(next.supersedes,r.id);assert.equal(e.slots(operator,'P')[0].trustedValue,10);assert.equal(e.revisions(operator).filter(x=>x.status==='APPROVED').length,2);
}));
test('stale missing estimate can be superseded by verified late original; approval conflicts fail closed',()=>wrap(e=>{
 register(e,'P',[10,null,30]);const r=resolve(e,'P',1,{method:'LINEAR_INTERPOLATION',reason:'Gap'});assert.equal(r.value,20);
 ingest(e,'P',1,22,'late');const slot=e.slots(operator,'P')[1];assert.equal(slot.trustedValue,null);assert.ok(slot.issues.some(x=>x.rule==='EVIDENCE_CHANGED'));
 const fresh=resolve(e,'P',1,{method:'SELECT_RAW',selectedRawId:slot.raw[0].rawId,reason:'Reviewed arrived record'});assert.equal(fresh.supersedes,r.id);assert.equal(e.slots(operator,'P')[1].trustedValue,22);
}));
test('bounded interpolation uses original endpoints and binds searched empty intervals',()=>wrap(e=>{
 register(e,'P',[10,null,null,40,50]);const a=resolve(e,'P',1,{method:'BOUNDED_LINEAR',reason:'Two interval gap'});assert.equal(a.value,20);
 const b=resolve(e,'P',2,{method:'BOUNDED_LINEAR',reason:'Two interval gap'});assert.equal(b.value,30);
 assert.equal(e.slots(operator,'P')[1].trustedValue,20);
 ingest(e,'P',2,33,'new-middle');
 assert.equal(e.slots(operator,'P')[1].trustedValue,null);assert.equal(e.slots(operator,'P')[2].trustedValue,null);
 assert.ok(e.slots(operator,'P')[1].issues.some(x=>x.rule==='EVIDENCE_CHANGED'));
}));
test('last valid, trailing mean, prior day and prior week estimates are bounded original-only calculations',()=>wrap(e=>{
 register(e,'P',[5,10,15,null,null,40]);assert.equal(resolve(e,'P',3,{method:'TRAILING_MEAN',reason:'Historical trailing mean'}).value,10);assert.equal(resolve(e,'P',4,{method:'LAST_VALID',reason:'Hold prior observation'}).value,15);
 const data=Array<number|null>(674).fill(7);data[96]=null;data[672]=null;data[0]=23;register(e,'H',data);
 assert.equal(resolve(e,'H',96,{method:'PRIOR_DAY',reason:'Same time yesterday UTC'}).value,23);
 assert.equal(resolve(e,'H',672,{method:'PRIOR_WEEK',reason:'Same time previous week UTC'}).value,23);
 assert.throws(()=>e.proposeResolution(operator,'P',1 as any,{method:'PRIOR_DAY',reason:'Bad timestamp'}),/eligible/);
}));
test('counter normal deltas, rollover and reset are distinct and require review',()=>wrap(e=>{
 register(e,'C',[950,980,10,40,3,20],'cumulative-energy');profile(e,'C');
 let r=e.lifecycle.evaluateCounter(operator,counter('C',0,5));assert.deepEqual(r.intervals.map(x=>x.finding),['NORMAL','ROLLOVER_CANDIDATE','NORMAL','RESET_OR_UNKNOWN','NORMAL']);assert.equal(r.totals.total,null);assert.equal(r.intervals[1].candidate,30);
 const p=e.lifecycle.proposeCounter(operator,counter('C',1,2),'ROLLOVER','Confirmed register modulus and rollover evidence');
 assert.equal(e.lifecycle.evaluateCounter(operator,counter('C',1,2)).intervals[0].value,null);
 assert.throws(()=>e.lifecycle.decideCounter({...reviewer,actorId:operator.actorId},p.id,true,'Self review'),/own transition/);
 e.lifecycle.decideCounter(reviewer,p.id,true,'Validated rollover');assert.equal(e.lifecycle.evaluateCounter(operator,counter('C',1,2)).intervals[0].value,30);
 assert.throws(()=>e.lifecycle.proposeCounter(operator,counter('C',3,4),'ROLLOVER','A reset is not a rollover'),/eligible/);
 const reset=e.lifecycle.proposeCounter(operator,counter('C',3,4),'MANUAL_DELTA','Independent synthetic observation of 20 units',20);e.lifecycle.decideCounter(reviewer,reset.id,true,'Verified independent estimate');
 r=e.lifecycle.evaluateCounter(operator,counter('C',0,5));assert.equal(r.totals.coverage,100);assert.equal(r.totals.total,127);assert.equal(r.totals.estimated,1);assert.equal(r.totals.corrected,1);
}));
test('counter missing boundaries, excessive jumps and non-cumulative classification are guarded',()=>wrap(e=>{
 register(e,'P',[1,2,3]);assert.throws(()=>profile(e,'P'),/cumulative-energy/);
 register(e,'C',[1,null,900,2,999],'cumulative-energy');profile(e,'C');
 const r=e.lifecycle.evaluateCounter(operator,counter('C',0,4));
 assert.equal(r.intervals[0].finding,'UNTRUSTED_BOUNDARY');assert.equal(r.intervals[3].finding,'EXCESSIVE_JUMP');
 assert.throws(()=>e.lifecycle.proposeCounter(operator,counter('C',0,1),'MANUAL_DELTA','No baseline',5),/boundary/);
 assert.throws(()=>e.lifecycle.proposeCounter(operator,counter('C',3,4),'MANUAL_DELTA','Out of bound',101),/bound/);
 assert.throws(()=>e.lifecycle.evaluateCounter(operator,counter('C',0,5)),/boundary registers/);
}));
test('counter review becomes stale on changed raw evidence and cannot bypass VEE',()=>wrap(e=>{
 register(e,'C',[980,10,25],'cumulative-energy');profile(e,'C');
 const p=e.lifecycle.proposeCounter(operator,counter('C',0,1),'ROLLOVER','Synthetic rollout');
 ingest(e,'C',1,12,'additional');assert.throws(()=>e.lifecycle.decideCounter(reviewer,p.id,true,'Stale'),/evidence changed/);e.lifecycle.decideCounter(reviewer,p.id,false,'Conflicting original');
 const source=e.slots(operator,'C')[1].raw.find(x=>x.value===12)!;resolve(e,'C',1,{method:'SELECT_RAW',selectedRawId:source.rawId,reason:'Confirmed one source'});
 const next=e.lifecycle.proposeCounter(operator,counter('C',0,1),'ROLLOVER','Review normalized register');e.lifecycle.decideCounter(reviewer,next.id,true,'Approved');assert.equal(e.lifecycle.evaluateCounter(operator,counter('C',0,1)).totals.total,32);
 ingest(e,'C',1,13,'third');assert.equal(e.lifecycle.evaluateCounter(operator,counter('C',0,1)).intervals[0].finding,'STALE_REVIEW');assert.equal(e.lifecycle.evaluateCounter(operator,counter('C',0,1)).totals.total,null);
}));
test('publication blocks incomplete and disallowed estimates, separates submitter/reviewer and preserves immutable versions',()=>wrap(e=>{
 register(e,'P',[10,null,30,40]);let q=pub('P',0,4),p=e.lifecycle.previewPublication(operator,q);assert.equal(p.eligible,false);assert.throws(()=>e.lifecycle.submitPublication(operator,q,0,p.previewSha256),/Incomplete/);
 resolve(e,'P',1,{method:'LINEAR_INTERPOLATION',reason:'Synthetic gap'});p=e.lifecycle.previewPublication(operator,q);assert.equal(p.eligible,false);assert.match(p.reason,/Estimated/);
 q={...q,allowEstimates:true};p=e.lifecycle.previewPublication(operator,q);assert.equal(p.eligible,true);
 const draft=e.lifecycle.submitPublication(operator,q,0,p.previewSha256);assert.throws(()=>e.lifecycle.publicationEvidence(operator,draft.id),/not published/);
 assert.throws(()=>e.lifecycle.reviewPublicationEvidence(operator,draft.id),/Role/);
 assert.equal(e.lifecycle.reviewPublicationEvidence(reviewer,draft.id).reviewOnly,true);
 assert.throws(()=>e.lifecycle.decidePublication({...reviewer,actorId:operator.actorId},draft.id,true,'Self'),/own publication/);
 e.lifecycle.decidePublication(reviewer,draft.id,true,'Approved reporting version');const saved=e.lifecycle.publicationEvidence(operator,draft.id);assert.equal(saved.snapshot.totals.total,100);assert.equal(saved.snapshot.evidenceSha256,p.snapshot.evidenceSha256);
 ingest(e,'P',1,21,'backfill');assert.equal(e.lifecycle.previewPublication(operator,q).eligible,false);assert.deepEqual(e.lifecycle.publicationEvidence(operator,draft.id),saved);
 resolve(e,'P',1,{method:'SELECT_RAW',selectedRawId:e.slots(operator,'P')[1].raw[0].rawId,reason:'Reviewed late reading'});const p2=e.lifecycle.previewPublication(operator,{...q,allowEstimates:false}),v2=e.lifecycle.submitPublication(operator,{...q,allowEstimates:false},1,p2.previewSha256);assert.equal(v2.supersedes,1);e.lifecycle.decidePublication(reviewer,v2.id,true,'Corrected version');assert.equal(e.lifecycle.publicationEvidence(operator,v2.id).snapshot.totals.total,101);assert.deepEqual(e.lifecycle.publicationEvidence(operator,draft.id),saved);
 assert.equal(e.lifecycle.publications(other).length,0);assert.throws(()=>e.lifecycle.publicationEvidence(other,draft.id),/not found/);
}));
test('pending publication changes fail closed, rejected versions are retained and counter snapshots can be released',()=>wrap(e=>{
 register(e,'P',[10,20,30]);const q=pub('P',0,3),p=e.lifecycle.previewPublication(operator,q);const d=e.lifecycle.submitPublication(operator,q,0,p.previewSha256);
 ingest(e,'P',1,99,'concurrent');assert.throws(()=>e.lifecycle.decidePublication(reviewer,d.id,true,'Stale'),/evidence changed/);e.lifecycle.decidePublication(reviewer,d.id,false,'Stale evidence');assert.equal(e.lifecycle.publications(operator)[0].status,'REJECTED');
 register(e,'C',[100,130,150],'cumulative-energy');profile(e,'C');const b:PublicationRequest={...q,datasetId:'COUNTER',target:{kind:'counter',id:'C',version:1},end:ts(2)};
 const cp=e.lifecycle.previewPublication(operator,b);assert.equal(cp.eligible,true);assert.equal(cp.snapshot.totals.total,50);
 const submitted=e.lifecycle.submitPublication(operator,b,0,cp.previewSha256);e.lifecycle.decidePublication(reviewer,submitted.id,true,'Verified normal deltas');assert.equal(e.lifecycle.publicationEvidence(operator,submitted.id).snapshot.totals.total,50);
}));
test('lifecycle snapshots reopen intact and persisted decided revisions/publication/counter records cannot be edited',()=>{
 const dir=mkdtempSync(join(tmpdir(),'edmq-lifecycle-')),path=join(dir,'db.sqlite');let e=new Edmq(path);
 try{
  register(e,'C',[980,10,20],'cumulative-energy');profile(e,'C');
  const c=e.lifecycle.proposeCounter(operator,counter('C',0,1),'ROLLOVER','Verified');e.lifecycle.decideCounter(reviewer,c.id,true,'Approved');
  const q:PublicationRequest={...pub('C',0,2),target:{kind:'counter',id:'C',version:1}},preview=e.lifecycle.previewPublication(operator,q),p=e.lifecycle.submitPublication(operator,q,0,preview.previewSha256);e.lifecycle.decidePublication(reviewer,p.id,true,'Approved');
  register(e,'P',[10,null,30]);const revision=resolve(e,'P',1,{method:'LINEAR_INTERPOLATION',reason:'Verified'});
  e.close();const db=new DatabaseSync(path);
  try{assert.throws(()=>db.prepare('UPDATE publications SET snapshot=? WHERE id=?').run('{}',p.id),/immutable/);assert.throws(()=>db.prepare('DELETE FROM counter_decisions WHERE id=?').run(c.id),/immutable/);assert.throws(()=>db.prepare('UPDATE revisions SET data=? WHERE id=?').run('{}',revision.id),/immutable/);}finally{db.close();}
  e=new Edmq(path);assert.equal(e.lifecycle.evaluateCounter(operator,counter('C',0,2)).totals.total,40);assert.equal(e.lifecycle.publicationEvidence(operator,p.id).snapshot.totals.total,40);assert.equal(e.slots(operator,'P')[1].trustedValue,20);
 }finally{try{e.close();}catch{}rmSync(dir,{recursive:true,force:true});}
});
