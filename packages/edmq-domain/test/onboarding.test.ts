import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Edmq, seed, operator, reviewer } from '../src/edmq.ts';
import { parseCsv, type ValidationPolicy } from '../src/onboarding.ts';
const profileId='DEMO-CSV', pointId='OTT-MTR-001', other={...operator,tenantId:'another'};
const header='event_id,tag,timestamp,received_at,value,unit';
const row='backfill-a,OTT-MTR-001,2026-12-25T09:30:00.000Z,2026-12-25T09:31:00.000Z,45,kWh';
const csv=header+'\n'+row;
const wrap=(fn:(e:Edmq)=>void)=>{const e=new Edmq();try{seed(e);fn(e);}finally{e.close();}};
const commit=(e:Edmq,data=csv)=>{const p=e.previewImport(operator,profileId,data);return e.commitImport(operator,profileId,data,p.profileVersion,p.sha256,p.inserted,p.replayed,p.stateHash);};
test('CSV supports BOM, escaped quotes, commas and embedded newlines without changing field contents',()=>{
 assert.deepEqual(parseCsv('\uFEFFa,b\r\n"abc,def","quote ""x""\nline"\r\n'),[['a','b'],['abc,def','quote "x"\nline']]);
 assert.throws(()=>parseCsv('a,b\n"unclosed,b'),/Unclosed/);
 assert.throws(()=>parseCsv('a,b\n1,2,3'),/column count/);
 assert.throws(()=>parseCsv('a,b\n"x"z,2'),/closing quote/);
});
test('preview is no-write; commit retains exact source and raw evidence and replays idempotently',()=>wrap(e=>{
 const before=e.raw(operator).length,audit=e.auditTrail(operator).length,p=e.previewImport(operator,profileId,csv);
 assert.equal(p.rows,1);assert.equal(p.inserted,1);assert.equal(e.raw(operator).length,before);assert.equal(e.auditTrail(operator).length,audit);assert.equal(e.imports(operator).length,0);
 const r=e.commitImport(operator,profileId,csv,p.profileVersion,p.sha256,p.inserted,p.replayed,p.stateHash);
 assert.equal(r.inserted,1);assert.equal(e.raw(operator).length,before+1);assert.equal(e.summary(operator).missing,2);
 const raw=e.raw(operator,pointId).find(x=>x.sourceRef?.batchId===r.id)!;
 assert.equal(raw.sourceRef?.externalEventId,'backfill-a');assert.equal(raw.sourceRef?.profileVersion,1);
 assert.equal(raw.sourceRef?.row,2);assert.deepEqual(e.importEvidence(operator,r.id),{receipt:r,csv});
 assert.equal(commit(e).id,r.id);assert.equal(e.imports(operator).length,1);
 const second=commit(e,csv+'\n');assert.equal(second.inserted,0);assert.equal(second.replayed,1);assert.equal(e.raw(operator).length,before+1);
 assert.equal(e.imports(other).length,0);assert.throws(()=>e.importEvidence(other,r.id),/not found/);
}));
test('preview rejects unmapped tags, malformed timestamps, conflicting identifiers and all invalid rows atomically',()=>wrap(e=>{
 assert.throws(()=>e.previewImport(operator,profileId,csv+'\n'+row.replace('backfill-a','backfill-b').replace('OTT-MTR-001','unknown')),/CSV record 3.*Unmapped/);
 assert.throws(()=>e.previewImport(operator,profileId,csv.replace('45,kWh',' ,kWh')),/decimal/);
 assert.throws(()=>e.previewImport(operator,profileId,csv.replace('09:30:00.000Z','09:31:00.000Z')),/cadence/);
 assert.throws(()=>e.previewImport(operator,profileId,csv+'\n'+row.replace('45,kWh','46,kWh')),/reused/);
 assert.equal(e.raw(operator).length,70);assert.equal(e.imports(operator).length,0);
 const receipt=commit(e);
 assert.throws(()=>e.previewImport(operator,profileId,csv.replace('45,kWh','46,kWh')),/reused/);
 assert.equal(e.importEvidence(operator,receipt.id).csv,csv);
}));
test('commit checks mapping version, input hash, expected insert/replay state; source versions and role/tenant checks',()=>wrap(e=>{
 const p=e.previewImport(operator,profileId,csv);
 assert.throws(()=>e.commitImport(operator,profileId,csv+'\n',p.profileVersion,p.sha256,p.inserted,p.replayed,p.stateHash),/content changed/);
 assert.throws(()=>e.commitImport(operator,profileId,csv,p.profileVersion,p.sha256,0,1,p.stateHash),/state changed/);
 const s=e.sources(operator)[0];assert.equal(s.version,1);
 const next=e.saveSource(operator,{...s,name:'Updated mapping'},1);assert.equal(next.version,2);
 assert.throws(()=>e.commitImport(operator,profileId,csv,1,p.sha256,1,0,p.stateHash),/profile changed/);
 assert.throws(()=>e.saveSource(operator,s,1),/version conflict/);
 assert.throws(()=>e.saveSource(reviewer,s,2),/Role/);
 assert.throws(()=>e.saveSource(other,s,0),/Point not found/);
 assert.throws(()=>e.previewImport(other,profileId,csv),/not found/);
 assert.equal(e.sources(operator).length,2);
 assert.equal(e.raw(operator).length,70);
}));
test('import namespace does not conflate source profiles and direct ingestion cannot spoof import event IDs',()=>wrap(e=>{
 const receipt=commit(e),raw=e.raw(operator).find(x=>x.sourceRef?.batchId===receipt.id)!;
 assert.throws(()=>e.ingest(operator,[raw]),/Reserved/);
 const profile=e.sources(operator)[0];
 e.saveSource(operator,{...profile,id:'SECOND'},0);
 const p=e.previewImport(operator,'SECOND',csv);
 const r=e.commitImport(operator,'SECOND',csv,p.profileVersion,p.sha256,p.inserted,p.replayed,p.stateHash);
 assert.equal(r.inserted,1);assert.equal(e.slots(operator,pointId).find(x=>x.timestamp==='2026-12-25T09:30:00.000Z')?.status,'BLOCKED');
}));
test('policy precedence, optimistic versions, rule-version lineage and non-bypass of critical rules',()=>wrap(e=>{
 const policy:ValidationPolicy={scope:'tenant',target:'*',lateMinutes:60,spikeDelta:1,flatlineIntervals:null};
 const base=e.summary(operator),a=e.savePolicy(operator,policy,0);assert.equal(a.version,1);
 assert.equal(e.effectivePolicy(operator,pointId).lateMinutes,60);assert.ok(e.summary(operator).issues.some(i=>i.rule==='SPIKE'&&i.severity==='warning'));
 assert.equal(e.summary(operator).trusted,base.trusted);assert.equal(e.summary(operator).issues.filter(i=>i.rule==='LATE').length,0);
 const site=e.savePolicy(operator,{...policy,scope:'site',target:'Ottawa Campus',lateMinutes:20},0);
 const point=e.savePolicy(operator,{...policy,scope:'point',target:pointId,lateMinutes:2},0);
 assert.equal(e.effectivePolicy(operator,pointId).lateMinutes,2);assert.equal(e.effectivePolicy(operator,'TOR-MTR-014').lateMinutes,60);
 assert.equal(e.trusted(operator).find(x=>x.pointId===pointId)?.ruleVersion,e.effectivePolicy(operator,pointId).version);
 assert.throws(()=>e.savePolicy(operator,{...site},0),/version conflict/);
 assert.throws(()=>e.savePolicy(operator,{...point,scope:'point',target:'unknown'},0),/not found/);
 assert.throws(()=>e.savePolicy(operator,{...policy,flatlineIntervals:1},1),/Flatline/);
 assert.throws(()=>e.savePolicy(reviewer,policy,1),/Role/);
 assert.equal(e.policies(other).length,0);assert.equal(e.policies(operator).length,3);
 // An existing critical exception remains blocked even when advisories are relaxed.
 assert.equal(e.slots(operator,pointId).find(s=>s.timestamp==='2026-12-25T09:30:00.000Z')?.trustedValue,null);
}));
test('flatline advisory only counts contiguous valid source intervals; invalid/missing breaks a run',()=>wrap(e=>{
 const init=e.point(operator,pointId);e.register(operator,{...init,id:'FLAT',windowEnd:'2026-12-25T09:30:00.000Z'});
 for(let i=0;i<6;i++){if(i===3)continue;const timestamp=new Date(Date.parse(init.windowStart)+i*900000).toISOString();e.ingest(operator,[{pointId:'FLAT',eventId:'flat-'+i,timestamp,receivedAt:new Date(Date.parse(timestamp)+60000).toISOString(),value:10,unit:'kWh'}]);}
 e.savePolicy(operator,{scope:'point',target:'FLAT',lateMinutes:null,spikeDelta:2,flatlineIntervals:3},0);
 const slots=e.slots(operator,'FLAT');assert.equal(slots.filter(x=>x.issues.some(i=>i.rule==='FLATLINE')).length,1);assert.equal(slots[2].status,'VALID');assert.equal(slots[3].status,'MISSING');assert.equal(slots[5].issues.length,0);
}));
test('preview flags prospective critical quality failures without writing and commit retains them for VEE',()=>wrap(e=>{
 const bad=csv.replace('09:30:00.000Z','09:15:00.000Z').replace('45,kWh','900,Wh').replace('09:31:00.000Z','10:31:00.000Z');
 const p=e.previewImport(operator,profileId,bad);
 assert.deepEqual(p.qualityFindings,{DUPLICATE:1,UNIT:1,RANGE:1,LATE:1});
 assert.equal(e.raw(operator).length,70);commit(e,bad);
 assert.equal(e.slots(operator,pointId).find(s=>s.timestamp==='2026-12-25T09:15:00.000Z')?.status,'BLOCKED');
}));

test('preview becomes stale when another reading arrives at an affected point or advisory policy changes',()=>wrap(e=>{
 const p=e.previewImport(operator,profileId,csv);
 e.savePolicy(operator,{scope:'tenant',target:'*',lateMinutes:60,spikeDelta:null,flatlineIntervals:null},0);
 assert.throws(()=>e.commitImport(operator,profileId,csv,p.profileVersion,p.sha256,p.inserted,p.replayed,p.stateHash),/state changed/);
 const next=e.previewImport(operator,profileId,csv),raw=e.raw(operator,pointId)[0];
 e.ingest(operator,[{...raw,eventId:'concurrent-reading'}]);
 assert.throws(()=>e.commitImport(operator,profileId,csv,next.profileVersion,next.sha256,next.inserted,next.replayed,next.stateHash),/state changed/);
 assert.equal(e.imports(operator).length,0);
}));
test('bounded 5,000-reading import completes with all rows and exact replays',()=>wrap(e=>{
 const start='2026-01-01T00:00:00.000Z',end=new Date(Date.parse(start)+5000*60000).toISOString();
 e.register(operator,{...e.point(operator,pointId),id:'BULK',intervalMinutes:1,windowStart:start,windowEnd:end});
 const source=e.sources(operator)[0];e.saveSource(operator,{...source,id:'BULK-CSV',mappings:[{tag:'BULK',pointId:'BULK'}]},0);
 const csv=header+'\n'+Array.from({length:5000},(_,i)=>{const t=Date.parse(start)+i*60000;return ['bulk-'+i,'BULK',new Date(t).toISOString(),new Date(t+1000).toISOString(),'12.5','kWh'].join(',');}).join('\n');
 const p=e.previewImport(operator,'BULK-CSV',csv);assert.equal(p.inserted,5000);
 const receipt=e.commitImport(operator,'BULK-CSV',csv,p.profileVersion,p.sha256,p.inserted,p.replayed,p.stateHash);assert.equal(receipt.inserted,5000);assert.equal(e.raw(operator,'BULK').length,5000);
 assert.equal(e.previewImport(operator,'BULK-CSV',csv).replayed,5000);
 assert.throws(()=>parseCsv(csv+'\n'+row),/5,000/);
}));
