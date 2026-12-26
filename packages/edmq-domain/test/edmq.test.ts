import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Edmq, seed, operator, reviewer, type RawInput } from '../src/edmq.ts';
const point='OTT-MTR-001',missing='2026-12-25T09:30:00.000Z';
function withDemo(fn:(e:Edmq)=>void){const e=new Edmq();try{seed(e);fn(e);}finally{e.close();}}
const lateRow:RawInput={pointId:point,eventId:'late-arrival',timestamp:missing,receivedAt:'2026-12-25T10:00:00.000Z',unit:'kWh',value:45};
test('seed detects missing, duplicate, range, wrong unit and late reading; score is computed from evidence',()=>withDemo(e=>{
  const s=e.summary(operator);assert.equal(s.expected,72);assert.equal(s.missing,3);assert.equal(s.trusted,66);
  assert.deepEqual(new Set(s.issues.map(i=>i.rule)),new Set(['MISSING','DUPLICATE','RANGE','UNIT','LATE']));
  assert.equal(s.metrics.completeness,95.83);assert.equal(s.metrics.trustedCoverage,91.67);assert.equal(e.trusted(operator).length,66);
}));
test('an identical event replay does not add storage; conflicting replay is atomic',()=>withDemo(e=>{
  const {rawId,...r}=e.raw(operator)[0];const before=e.raw(operator).length;
  assert.deepEqual(e.ingest(operator,[r]),{inserted:0,replayed:1});
  assert.throws(()=>e.ingest(operator,[lateRow,{...r,value:r.value+1}]),/reused/);
  assert.equal(e.raw(operator).length,before);assert.equal(e.summary(operator).missing,3);
}));
test('interpolation requires human review, preserves raw and source score, releases an estimated interval',()=>withDemo(e=>{
  const before=e.raw(operator),score=e.summary(operator).score;
  const r=e.propose(operator,point,missing,'Communications outage; bounded gap');
  assert.equal(r.method,'LINEAR_INTERPOLATION');assert.equal(e.trusted(operator).length,66);
  assert.throws(()=>e.decide(operator,r.id,true,'no'),/Role not authorized/);
  assert.throws(()=>e.decide({...reviewer,actorId:operator.actorId},r.id,true,'no'),/own revision/);
  const a=e.decide(reviewer,r.id,true,'Neighbor readings reviewed');assert.equal(a.status,'APPROVED');
  assert.equal(e.trusted(operator).length,67);assert.equal(e.summary(operator).score,score);assert.deepEqual(e.raw(operator),before);
  assert.equal(e.trusted(operator).find(x=>x.timestamp===missing&&x.pointId===point)?.status,'ESTIMATED');
  assert.throws(()=>e.decide(reviewer,r.id,true,'again'),/already decided/);
  assert.ok(e.auditTrail(operator).some((x:any)=>x.action==='REVISION_APPROVED'));
}));
test('correction is range checked and rejected revisions can be re-proposed',()=>withDemo(e=>{
  const ts='2026-12-25T10:00:00.000Z',p='SOL-INV-023';
  assert.throws(()=>e.propose(operator,p,ts,'bad',999),/outside/);
  const r=e.propose(operator,p,ts,'Instrument spike',55);
  e.decide(reviewer,r.id,false,'Need evidence');const r2=e.propose(operator,p,ts,'Operator checked source',56);
  assert.equal(e.decide(reviewer,r2.id,true,'Verified').status,'APPROVED');
  assert.equal(e.slots(operator,p).find(s=>s.timestamp===ts)?.status,'CORRECTED');
  assert.equal(e.raw(operator,p).find(s=>s.timestamp===ts)?.value,900);
}));
test('late new reading prevents approval of stale proposal and invalidates approved missing estimate',()=>withDemo(e=>{
  let r=e.propose(operator,point,missing,'Gap');e.ingest(operator,[lateRow]);assert.throws(()=>e.decide(reviewer,r.id,true,'outdated'),/evidence changed/);
  e.decide(reviewer,r.id,false,'Original arrived');assert.equal(e.slots(operator,point).find(s=>s.timestamp===missing)?.status,'VALID');
  r=e.propose(operator,'TOR-MTR-014','2026-12-25T10:30:00.000Z','Gap');e.decide(reviewer,r.id,true,'Reviewed');
  e.ingest(operator,[{...lateRow,pointId:'TOR-MTR-014',timestamp:'2026-12-25T10:30:00.000Z',receivedAt:'2026-12-25T11:00:00.000Z'}].map(x=>({...x,eventId:'different'})));
  const s=e.slots(operator,'TOR-MTR-014').find(x=>x.timestamp==='2026-12-25T10:30:00.000Z')!;
  assert.equal(s.trustedValue,null);assert.ok(s.issues.some(i=>i.rule==='EVIDENCE_CHANGED'));
}));
test('tenant scope is enforced for registry, readings, decisions, audit and publication',()=>withDemo(e=>{
  const other={...operator,tenantId:'other'},otherReview={...reviewer,tenantId:'other'};
  assert.equal(e.points(other).length,0);assert.equal(e.raw(other).length,0);assert.equal(e.trusted(other).length,0);assert.equal(e.auditTrail(other).length,0);
  assert.throws(()=>e.point(other,point),/not found/);assert.throws(()=>e.ingest(other,[lateRow]),/not found/);
  const r=e.propose(operator,point,missing,'Gap');assert.throws(()=>e.decide(otherReview,r.id,true,'x'),/not found/);
  assert.equal(e.revisions(other).length,0);e.register(other,e.point(operator,point));assert.equal(e.points(other).length,1);
  e.ingest(other,[lateRow]);assert.equal(e.raw(other).length,1);assert.equal(e.summary(operator).missing,3);
}));
test('invalid calendar, off-grid timestamps, wrong role and oversized metadata are rejected',()=>withDemo(e=>{
  assert.throws(()=>e.register(operator,{...e.point(operator,point),id:'new',windowStart:'2026-02-30T00:00:00.000Z'}),/Invalid UTC/);
  assert.throws(()=>e.ingest(operator,[{...lateRow,timestamp:'2026-12-25T09:31:00.000Z'}]),/cadence/);
  assert.throws(()=>e.ingest(reviewer,[lateRow]),/Role/);
  assert.throws(()=>e.ingest(operator,[{...lateRow,eventId:'a'.repeat(121)}]),/Event ID/);
}));
test('persistent local store reopens without reseeding or losing audit and raw records',()=>{
 const dir=mkdtempSync(join(tmpdir(),'edmq-test-')),path=join(dir,'db.sqlite');let e=new Edmq(path);try{seed(e);const r=e.propose(operator,point,missing,'Gap');e.decide(reviewer,r.id,true,'OK');e.close();e=new Edmq(path);seed(e);assert.equal(e.raw(operator).length,70);assert.equal(e.trusted(operator).length,67);assert.equal(e.revisions(operator).length,1);}finally{e.close();rmSync(dir,{recursive:true,force:true});}
});
test('interpolation preserves exact neighboring raw IDs and blocks if those inputs change',()=>withDemo(e=>{
  const r=e.propose(operator,point,missing,'Gap');assert.equal(r.interpolationInputs.length,2);
  const prev=e.raw(operator,point).find(x=>x.timestamp==='2026-12-25T09:15:00.000Z')!;
  const {rawId,...reading}=prev;e.ingest(operator,[{...reading,eventId:'neighbor-conflict'}]);
  assert.throws(()=>e.decide(reviewer,r.id,true,'Evidence changed'),/Interpolation input evidence changed/);
}));
