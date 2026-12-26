import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Edmq,operator,reviewer,seed } from '../src/edmq.ts';
import { type Ref,type VirtualDraft,type BillRequest,type EnergyKind } from '../src/calculations.ts';
const start='2026-12-25T08:00:00.000Z',end='2026-12-25T09:00:00.000Z',step=900000;
const point=(id:string,version=1):Ref=>({kind:'point',id,version}),virt=(id:string,version=1):Ref=>({kind:'virtual',id,version});
const request=(target:Ref,bucket:'period'|'hour'|'day'|'month'|'year'='period')=>({target,start,end,bucket});
function register(e:Edmq,id:string,values:(number|null)[],options:{site?:string;unit?:string;kind?:EnergyKind;interval?:number;start?:string;unclassified?:boolean}={}){
 const beginning=options.start||start,interval=options.interval||15,t=Date.parse(beginning),unit=options.unit||'kWh';
 e.register(operator,{id,site:options.site||'Site A',asset:'Plant',name:id,source:'synthetic',unit,intervalMinutes:interval,min:-100000,max:100000,multiplier:1,windowStart:beginning,windowEnd:new Date(t+values.length*interval*60000).toISOString()});
 const readings=values.flatMap((value,i)=>value===null?[]:[{eventId:id+i,pointId:id,timestamp:new Date(t+i*interval*60000).toISOString(),receivedAt:new Date(t+i*interval*60000+1000).toISOString(),value,unit}]);
 if(readings.length)e.ingest(operator,readings);
 if(!options.unclassified)e.calculations.classify(operator,{pointId:id,kind:options.kind||'interval-energy',reason:'Synthetic known measurement semantics'},0);
}
function meter(id:string,terms:VirtualDraft['terms'],purpose:VirtualDraft['purpose']='TOTAL',unit='kWh'):VirtualDraft{return {id,name:id,purpose,unit,terms,reason:'Synthetic formula'};}
function wrap(fn:(e:Edmq)=>void){const e=new Edmq();try{fn(e);}finally{e.close();}}
const bill=(target:Ref,amount=44):BillRequest=>({target,start,end,invoiceId:'INV-001',accountId:'TEST-ACC',site:'Site A',scopeConfirmed:true,scopeNote:'Synthetic scope: same site, account and measurement period.',billedEnergy:amount,unit:'kWh',tolerancePct:2});
test('only explicitly classified interval energy is eligible; power and cumulative values are not summed',()=>wrap(e=>{
 register(e,'unknown',[10,10,10,10],{unclassified:true});
 assert.throws(()=>e.calculations.evaluate(operator,request(point('unknown'))),/classification absent/);
 register(e,'counter',[10,20,30,40],{kind:'cumulative-energy'});
 assert.throws(()=>e.calculations.evaluate(operator,request(point('counter'))),/interval-energy/);
 register(e,'power',[10,10,10,10],{unit:'kW',kind:'instantaneous'});
 assert.throws(()=>e.calculations.evaluate(operator,request(point('power'))),/interval-energy/);
 assert.throws(()=>e.calculations.classify(operator,{pointId:'power',kind:'interval-energy',reason:'bad'},1),/Unsupported energy unit/);
 assert.throws(()=>e.calculations.classify(reviewer,{pointId:'unknown',kind:'interval-energy',reason:'x'},0),/Role not authorized/);
}));
test('same-dimensional mixed units convert correctly and nested formula pins exact versions',()=>wrap(e=>{
 register(e,'main',[10,10,10,10]);register(e,'solar',[2000,2000,2000,2000],{unit:'Wh'});register(e,'export',[1,1,1,1]);
 const v=e.calculations.saveVirtual(operator,meter('net',[{ref:point('main'),coefficient:1},{ref:point('solar'),coefficient:1},{ref:point('export'),coefficient:-1}],'BALANCE','MWh'),0);
 const a=e.calculations.evaluate(operator,request(virt('net')));assert.equal(v.version,1);assert.ok(Math.abs(a.totals.total!-0.044)<1e-12);assert.equal(a.intervals[0].evidence.length,3);assert.equal(a.totals.coverage,100);
 // A different unit on a wrapper does not change underlying physical energy.
 assert.throws(()=>e.calculations.saveVirtual(operator,meter('bad-wrapper',[{ref:virt('net'),coefficient:1},{ref:point('export'),coefficient:-1}],'NET'),0),/Repeated physical input/);
 register(e,'loss',[1,1,1,1]);e.calculations.saveVirtual(operator,meter('wrapper',[{ref:virt('net'),coefficient:1},{ref:point('loss'),coefficient:-1}],'NET'),0);
 const nested=e.calculations.evaluate(operator,request(virt('wrapper')));assert.equal(nested.totals.total,40);assert.ok(nested.formulaVersions.some(r=>r.id==='net'&&r.version===1));
 const revised=e.calculations.saveVirtual(operator,meter('net',[{ref:point('main'),coefficient:1},{ref:point('solar'),coefficient:2},{ref:point('export'),coefficient:-1}],'BALANCE'),1);assert.equal(revised.version,2);
 assert.equal(e.calculations.evaluate(operator,request(virt('net',2))).totals.total,52);
 assert.equal(e.calculations.evaluate(operator,request(virt('wrapper'))).totals.total,40);
}));
test('blocked coverage propagates through formulas; approved interpolation exposes estimate lineage',()=>wrap(e=>{
 register(e,'A',[10,null,10,10]);register(e,'B',[2,2,2,2]);
 e.calculations.saveVirtual(operator,meter('V',[{ref:point('A'),coefficient:1},{ref:point('B'),coefficient:1}]),0);
 let a=e.calculations.evaluate(operator,request(virt('V')));
 assert.equal(a.totals.coverage,75);assert.equal(a.totals.total,null);assert.equal(a.totals.partialTotal,36);assert.equal(a.intervals[1].status,'BLOCKED');
 const timestamp=new Date(Date.parse(start)+step).toISOString();const r=e.propose(operator,'A',timestamp,'Synthetic gap');
 assert.equal(e.calculations.evaluate(operator,request(virt('V'))).totals.total,null);
 e.decide(reviewer,r.id,true,'Verified original neighbor evidence');
 a=e.calculations.evaluate(operator,request(virt('V')));assert.equal(a.totals.total,48);assert.equal(a.totals.estimated,1);assert.equal(a.intervals[1].evidence[0].revisionId,r.id);assert.equal(a.intervals[1].evidence[0].interpolationInputs.length,2);
}));
test('reject duplicate leaves, logical self reference, unaligned cadence, out-of-window and multi-site balances',()=>wrap(e=>{
 register(e,'A',[10,10,10,10]);register(e,'B',[2,2,2,2],{site:'Site B'});register(e,'C',[1,1],{interval:30});
 register(e,'D',[1,1,1,1],{start:'2026-12-25T08:05:00.000Z'});
 const a={ref:point('A'),coefficient:1};
 assert.throws(()=>e.calculations.saveVirtual(operator,meter('dup',[a,a]),0),/Repeated physical input/);
 assert.throws(()=>e.calculations.saveVirtual(operator,meter('mixed',[a,{ref:point('C'),coefficient:1}]),0),/identical interval cadence/);
 assert.throws(()=>e.calculations.saveVirtual(operator,meter('offset',[a,{ref:point('D'),coefficient:1}]),0),/aligned historical window/);
 assert.throws(()=>e.calculations.saveVirtual(operator,meter('balance',[a,{ref:point('B'),coefficient:-1}],'BALANCE'),0),/single measurement site/);
 const v=e.calculations.saveVirtual(operator,meter('V',[a]),0);assert.equal(v.version,1);
 assert.throws(()=>e.calculations.saveVirtual(operator,meter('V',[{ref:virt('V'),coefficient:1}]),1),/Circular/);
 assert.throws(()=>e.calculations.saveVirtual(operator,meter('V',[a]),0),/version conflict/);
 assert.throws(()=>e.calculations.evaluate(operator,{...request(point('A')),start:'2026-12-25T07:45:00.000Z'}),/inside the common window/);
 assert.throws(()=>e.calculations.evaluate(operator,{...request(point('A')),end:'2026-12-25T08:01:00.000Z'}),/aligned/);
 assert.throws(()=>e.register(operator,{...e.point(operator,'A'),id:'V'}),/conflicts with virtual meter/);
}));
test('UTC bucketing respects boundaries and never allocates part of a measurement interval',()=>wrap(e=>{
 register(e,'A',Array(12).fill(10));
 const a=e.calculations.evaluate(operator,{target:point('A'),start,end:'2026-12-25T11:00:00.000Z',bucket:'hour'});
 assert.equal(a.buckets.length,3);assert.deepEqual(a.buckets.map(b=>b.total),[40,40,40]);assert.equal(a.totals.total,120);
 const daily=e.calculations.evaluate(operator,{target:point('A'),start,end:'2026-12-25T11:00:00.000Z',bucket:'day'});assert.equal(daily.buckets.length,1);assert.equal(daily.buckets[0].total,120);
 register(e,'B',[10,10,10,10],{interval:45});assert.throws(()=>e.calculations.evaluate(operator,{target:point('B'),start,end:'2026-12-25T11:00:00.000Z',bucket:'hour'}),/bucket boundary cuts/);
}));
test('reclassification and cross-tenant reference checks prevent stale or unauthorized calculation',()=>wrap(e=>{
 register(e,'A',[1,1,1,1]);e.calculations.saveVirtual(operator,meter('V',[{ref:point('A'),coefficient:1}]),0);
 e.calculations.classify(operator,{pointId:'A',kind:'cumulative-energy',reason:'Meter metadata corrected'},1);
 assert.throws(()=>e.calculations.evaluate(operator,request(virt('V'))),/superseded/);
 assert.throws(()=>e.calculations.evaluate(operator,request(point('A',2))),/interval-energy/);
 const other={...operator,tenantId:'other'};
 assert.equal(e.calculations.classifications(other).length,0);assert.equal(e.calculations.virtuals(other).length,0);
 assert.throws(()=>e.calculations.evaluate(other,request(virt('V'))),/not found/);
 assert.throws(()=>e.calculations.saveVirtual(reviewer,meter('Bad',[{ref:point('A'),coefficient:1}]),0),/Role not authorized/);
}));
test('reconciliation aligns units, site and period and records immutable comparison and snapshot',()=>wrap(e=>{
 register(e,'A',[10,10,10,10]);const q={...bill(point('A')),billedEnergy:44000,unit:'Wh',tolerancePct:12};
 const p=e.calculations.previewBill(operator,q);assert.equal(p.comparison.metered,40);assert.equal(p.comparison.billed,44);assert.equal(p.comparison.variance,4);assert.equal(p.comparison.variancePct,10);assert.equal(p.comparison.status,'WITHIN_TOLERANCE');assert.equal(e.calculations.bills(operator).length,0);
 assert.throws(()=>e.calculations.previewBill(operator,{...q,scopeConfirmed:false}),/Explicit/);
 assert.throws(()=>e.calculations.previewBill(operator,{...q,site:'Wrong site'}),/single site/);
 const r=e.calculations.recordBill(operator,q,p.previewSha256),snap=e.calculations.billEvidence(operator,r.id);
 assert.equal(snap.comparison.evidenceSha256,p.evaluation.evidenceSha256);assert.deepEqual(snap.evaluation,p.evaluation);assert.equal(e.calculations.recordBill(operator,q,p.previewSha256).id,r.id);assert.equal(e.calculations.bills(operator).length,1);
 const before=e.raw(operator,'A')[0];e.ingest(operator,[{...before,eventId:'duplicate-later'}]);
 assert.equal(e.calculations.previewBill(operator,q).comparison.status,'INCOMPLETE');
 assert.deepEqual(e.calculations.billEvidence(operator,r.id),snap);assert.throws(()=>e.calculations.recordBill(operator,q,p.previewSha256),/evidence changed/);
 const other={...operator,tenantId:'other'};assert.equal(e.calculations.bills(other).length,0);assert.throws(()=>e.calculations.billEvidence(other,r.id),/not found/);
 assert.throws(()=>e.calculations.recordBill(reviewer,q,p.previewSha256),/Role not authorized/);
}));
test('incomplete, zero and negative baselines never yield misleading variance percentages',()=>wrap(e=>{
 register(e,'missing',[10,null,10,10]);let p=e.calculations.previewBill(operator,bill(point('missing'))).comparison;assert.equal(p.status,'INCOMPLETE');assert.equal(p.metered,null);assert.equal(p.variance,null);assert.equal(p.variancePct,null);assert.equal(p.partialTotal,30);
 register(e,'zero',[0,0,0,0]);p=e.calculations.previewBill(operator,bill(point('zero'),1)).comparison;assert.equal(p.status,'ZERO_BASELINE');assert.equal(p.variancePct,null);assert.equal(e.calculations.previewBill(operator,bill(point('zero'),0)).comparison.status,'MATCH');
 register(e,'minus',[-1,-1,-1,-1]);p=e.calculations.previewBill(operator,bill(point('minus'),1)).comparison;assert.equal(p.status,'NEGATIVE_BASELINE');assert.equal(p.variancePct,null);
 register(e,'over',[10,10,10,10]);assert.equal(e.calculations.previewBill(operator,bill(point('over'),44)).comparison.status,'OUTSIDE_TOLERANCE');
}));
test('calculation and reconciliation records survive database reopening',()=>{
 const dir=mkdtempSync(join(tmpdir(),'edmq-calc-')),path=join(dir,'db.sqlite');let e=new Edmq(path);
 try{register(e,'A',[10,10,10,10]);e.calculations.saveVirtual(operator,meter('V',[{ref:point('A'),coefficient:1}]),0);const q=bill(virt('V'),40),p=e.calculations.previewBill(operator,q),r=e.calculations.recordBill(operator,q,p.previewSha256);e.close();e=new Edmq(path);assert.equal(e.calculations.virtuals(operator).length,1);assert.equal(e.calculations.evaluate(operator,request(virt('V'))).totals.total,40);assert.equal(e.calculations.billEvidence(operator,r.id).comparison.status,'MATCH');}
 finally{e.close();rmSync(dir,{recursive:true,force:true});}
});
test('seeded portfolio exposes partial coverage without falsely reporting a complete total',()=>wrap(e=>{
 seed(e);const x=e.calculations.evaluate(operator,{target:virt('DEMO-PORTFOLIO'),start,end:'2026-12-25T14:00:00.000Z',bucket:'hour'});assert.equal(x.totals.expected,24);assert.ok(x.totals.blocked>0);assert.equal(x.totals.total,null);assert.ok(x.totals.partialTotal!>0);assert.equal(x.sites.length,3);assert.equal(x.intervals.length,24);
 assert.throws(()=>e.calculations.previewBill(operator,{...bill(virt('DEMO-PORTFOLIO')),site:'Ottawa Campus'}),/single site/);
}));
