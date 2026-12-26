import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { DomainError, type Context, type Point, type Edmq } from './edmq.ts';

export type EnergyKind='interval-energy'|'cumulative-energy'|'instantaneous'|'unknown';
export type Classification={pointId:string;kind:EnergyKind;reason:string;version:number;createdAt:string;createdBy:string};
export type Ref={kind:'point'|'virtual';id:string;version:number};
export type Term={ref:Ref;coefficient:number};
export type VirtualDraft={id:string;name:string;purpose:'TOTAL'|'NET'|'BALANCE';unit:string;terms:Term[];reason:string};
export type VirtualMeter=VirtualDraft & {version:number;createdBy:string;createdAt:string;sites:string[];intervalMinutes:number;windowStart:string;windowEnd:string};
type Leaf={point:Point;classificationVersion:number;coefficient:number};
type Plan={unit:string;sites:string[];intervalMinutes:number;windowStart:string;windowEnd:string;leaves:Leaf[];definitions:Ref[]};
type Bucket='period'|'hour'|'day'|'month'|'year';
export type EvaluationRequest={target:Ref;start:string;end:string;bucket:Bucket};
export type BillRequest={invoiceId:string;accountId:string;site:string;scopeConfirmed:boolean;scopeNote:string;billedEnergy:number;unit:string;tolerancePct:number;target:Ref;start:string;end:string};
const factors=new Map([['Wh',0.001],['kWh',1],['MWh',1000],['GWh',1000000],['kJ',1/3600],['MJ',1/3.6],['GJ',1000/3.6]]);
export const energyUnits=[...factors.keys()];
const check:(condition:unknown,message:string)=>asserts condition=(condition,message)=>{if(!condition)throw new DomainError(message);};
const text=(s:unknown,label:string,max=120)=>{check(typeof s==='string'&&s.trim().length>0&&s.length<=max,label+' is required (max '+max+' characters)');return s.trim();};
const finite=(n:unknown,label:string)=>{check(typeof n==='number'&&Number.isFinite(n),label+' must be a finite number');return n;};
const stamp=(s:unknown)=>{check(typeof s==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s),'Canonical UTC timestamp required');const n=Date.parse(s);check(Number.isFinite(n)&&new Date(n).toISOString()===s,'Invalid UTC timestamp');return n;};
const iso=(t:number)=>new Date(t).toISOString();
const now=()=>new Date().toISOString();
const unit=(u:unknown)=>{check(typeof u==='string'&&factors.has(u),'Unsupported energy unit; use '+energyUnits.join(', '));return u;};
function ref(x:Ref):Ref{check(x&&typeof x==='object'&&(x.kind==='point'||x.kind==='virtual'),'Point or virtual reference required');check(Number.isInteger(x.version)&&x.version>0,'Explicit positive reference version required');return {kind:x.kind,id:text(x.id,'Reference ID'),version:x.version};}
function convert(value:number,from:string,to:string){return finite(value*factors.get(unit(from))!/factors.get(unit(to))!,'Converted energy');}
function sha(value:unknown){return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function safeSum(values:number[]){let sum=0,correction=0;for(const x of values){const y=x-correction,t=sum+y;correction=(t-sum)-y;sum=t;}return finite(sum,'Calculated energy');}
function nextBoundary(t:number,b:Bucket){
 const d=new Date(t);if(b==='hour'){d.setUTCMinutes(0,0,0);d.setUTCHours(d.getUTCHours()+1);}
 else if(b==='day'){d.setUTCHours(0,0,0,0);d.setUTCDate(d.getUTCDate()+1);}
 else if(b==='month'){d.setUTCHours(0,0,0,0);d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+1);}
 else if(b==='year'){d.setUTCHours(0,0,0,0);d.setUTCMonth(0,1);d.setUTCFullYear(d.getUTCFullYear()+1);}
 return d.getTime();
}
type Evidence={pointId:string;classificationVersion:number;coefficient:number;unit:string;value:number|null;status:string;rawIds:string[];revisionId:string|null;selectedRawId:string|null;estimateWitness:unknown;interpolationInputs:string[];policyVersion:string;revisionPolicyVersion:string|null;issues:string[]};
type Interval={timestamp:string;value:number|null;status:'VALID'|'ESTIMATED'|'CORRECTED'|'BLOCKED';evidence:Evidence[]};
function summarize(rows:Interval[]){
 const trusted=rows.filter(r=>r.value!==null),count=rows.length,partialTotal=trusted.length?safeSum(trusted.map(r=>r.value!)):null;
 return {expected:count,trusted:trusted.length,blocked:count-trusted.length,valid:rows.filter(r=>r.status==='VALID').length,estimated:rows.filter(r=>r.status==='ESTIMATED').length,corrected:rows.filter(r=>r.status==='CORRECTED').length,coverage:count?100*trusted.length/count:null,partialTotal,total:trusted.length===count&&count>0?partialTotal:null};
}
export class CalculationEngine{
 constructor(privateDb:DatabaseSync,privateDomain:Edmq,privateAudit:(c:Context,action:string,target:string,detail:unknown)=>void){
  this.db=privateDb;this.domain=privateDomain;this.audit=privateAudit;
  this.db.exec(`CREATE TABLE IF NOT EXISTS energy_classifications(tenant TEXT NOT NULL,point_id TEXT NOT NULL,version INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(tenant,point_id,version),FOREIGN KEY(tenant,point_id) REFERENCES points(tenant,id));
    CREATE TABLE IF NOT EXISTS virtual_meters(tenant TEXT NOT NULL,id TEXT NOT NULL,version INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(tenant,id,version));
    CREATE TABLE IF NOT EXISTS reconciliation_runs(tenant TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,snapshot TEXT NOT NULL,PRIMARY KEY(tenant,id));`);
  for(const name of ['energy_classifications','virtual_meters','reconciliation_runs'])this.db.exec(`CREATE TRIGGER IF NOT EXISTS ${name}_no_update BEFORE UPDATE ON ${name} BEGIN SELECT RAISE(ABORT,'immutable calculation history'); END; CREATE TRIGGER IF NOT EXISTS ${name}_no_delete BEFORE DELETE ON ${name} BEGIN SELECT RAISE(ABORT,'immutable calculation history'); END;`);
 }
 private db:DatabaseSync;
 private domain:Edmq;
 private audit:(c:Context,action:string,target:string,detail:unknown)=>void;
 private scope(c:Context,write=false){text(c.tenantId,'Tenant');text(c.actorId,'Actor');check(c.role==='operator'||c.role==='reviewer','Invalid role');if(write&&c.role!=='operator')throw new DomainError('Role not authorized',403);}
 private txn<T>(write:boolean,fn:()=>T):T{this.db.exec(write?'BEGIN IMMEDIATE':'BEGIN');try{const result=fn();this.db.exec('COMMIT');return result;}catch(e){this.db.exec('ROLLBACK');throw e;}}
 private records<T>(sql:string,...args:(string|number)[]):T[]{return this.db.prepare(sql).all(...args).map(row=>JSON.parse(String(row.data)) as T);}
 classifications(c:Context):Classification[]{this.scope(c);return this.records('SELECT data FROM energy_classifications WHERE tenant=? ORDER BY point_id,version DESC',c.tenantId);}
 virtuals(c:Context):VirtualMeter[]{this.scope(c);return this.records('SELECT data FROM virtual_meters WHERE tenant=? ORDER BY id,version DESC',c.tenantId);}
 classify(c:Context,input:{pointId:string;kind:EnergyKind;reason:string},expectedVersion:number):Classification{
  this.scope(c,true);check(input&&typeof input==='object','Classification required');const pointId=text(input.pointId,'Point ID'),kind=input.kind,reason=text(input.reason,'Classification evidence/reason',500);
  check(['interval-energy','cumulative-energy','instantaneous','unknown'].includes(kind),'Invalid measurement kind');check(Number.isInteger(expectedVersion)&&expectedVersion>=0,'Expected version required');
  return this.txn(true,()=>{const p=this.domain.point(c,pointId);if(kind==='interval-energy'||kind==='cumulative-energy')unit(p.unit);
   const latest=this.classifications(c).find(r=>r.pointId===pointId);check((latest?.version||0)===expectedVersion,'Classification version conflict');
   const record:Classification={pointId,kind,reason,version:expectedVersion+1,createdAt:now(),createdBy:c.actorId};
   this.db.prepare('INSERT INTO energy_classifications VALUES (?,?,?,?)').run(c.tenantId,pointId,record.version,JSON.stringify(record));this.audit(c,'ENERGY_CLASSIFIED',pointId,record);return record;
  });
 }
 private plan(c:Context,target:Ref,ancestors:string[]=[],depth=0):Plan{
  check(depth<=8,'Calculation nesting exceeds 8 levels');
  const reference=ref(target);
  if(reference.kind==='point'){
   const point=this.domain.point(c,reference.id),latest=this.classifications(c).find(r=>r.pointId===point.id);
   check(latest&&latest.version===reference.version,'Point classification absent or superseded; classify and revise the formula');
   check(latest.kind==='interval-energy','Only explicitly classified interval-energy points can be summed');
   return {unit:unit(point.unit),sites:[point.site],intervalMinutes:point.intervalMinutes,windowStart:point.windowStart,windowEnd:point.windowEnd,leaves:[{point,classificationVersion:latest.version,coefficient:1}],definitions:[reference]};
  }
  check(!ancestors.includes(reference.id),'Circular virtual-meter dependency');
  const meter=this.records<VirtualMeter>('SELECT data FROM virtual_meters WHERE tenant=? AND id=? AND version=?',c.tenantId,reference.id,reference.version)[0];if(!meter)throw new DomainError('Virtual meter version not found',404);
  const sub=this.combine(c,meter.terms,[...ancestors,meter.id],depth+1);
  return {...sub,unit:meter.unit,definitions:[reference,...sub.definitions]};
 }
 private combine(c:Context,terms:Term[],ancestors:string[],depth:number):Plan{
  check(terms.length>0&&terms.length<=20,'Formula requires 1–20 terms');
  const subs=terms.map(t=>({term:t,plan:this.plan(c,t.ref,ancestors,depth)})),cadence=subs[0].plan.intervalMinutes,step=cadence*60000;
  check(subs.every(x=>x.plan.intervalMinutes===cadence),'All formula inputs must use identical interval cadence');
  const start=Math.max(...subs.map(x=>stamp(x.plan.windowStart))),end=Math.min(...subs.map(x=>stamp(x.plan.windowEnd)));
  check(end>start&&subs.every(x=>(start-stamp(x.plan.windowStart))%step===0&&(end-stamp(x.plan.windowStart))%step===0),'Inputs must share a nonempty aligned historical window');
  const leaves=subs.flatMap(({term,plan})=>plan.leaves.map(l=>({...l,coefficient:finite(l.coefficient*term.coefficient,'Combined coefficient')})));
  check(leaves.length<=30,'Formula exceeds 30 physical inputs');check(new Set(leaves.map(l=>l.point.id)).size===leaves.length,'Repeated physical input would double count energy');
  return {unit:'kWh',sites:[...new Set(leaves.map(l=>l.point.site))].sort(),intervalMinutes:cadence,windowStart:iso(start),windowEnd:iso(end),leaves,definitions:subs.flatMap(x=>x.plan.definitions)};
 }
 saveVirtual(c:Context,input:VirtualDraft,expectedVersion:number):VirtualMeter{
  this.scope(c,true);check(input&&typeof input==='object','Virtual-meter draft required');check(Number.isInteger(expectedVersion)&&expectedVersion>=0,'Expected version required');
  const id=text(input.id,'Virtual ID'),name=text(input.name,'Name'),reason=text(input.reason,'Formula reason',500),purpose=input.purpose,outUnit=unit(input.unit);
  check(['TOTAL','NET','BALANCE'].includes(purpose),'Invalid calculation purpose');check(Array.isArray(input.terms)&&input.terms.length>0&&input.terms.length<=20,'Formula requires 1–20 terms');
  const terms:Term[]=input.terms.map(t=>{check(t&&typeof t==='object','Formula term required');const coefficient=finite(t.coefficient,'Coefficient');check(Math.abs(coefficient)>=0.000001&&Math.abs(coefficient)<=1000,'Coefficient magnitude must be 0.000001–1000');return {ref:ref(t.ref),coefficient};});
  check(purpose==='TOTAL'?terms.every(t=>t.coefficient>0):terms.some(t=>t.coefficient>0)&&terms.some(t=>t.coefficient<0),'Total requires positive terms; net/balance requires both positive and negative terms');
  return this.txn(true,()=>{const current=this.virtuals(c).find(m=>m.id===id);check((current?.version||0)===expectedVersion,'Virtual meter version conflict');
   check(!this.domain.points(c).some(p=>p.id===id),'Virtual ID conflicts with physical point');
   const plan=this.combine(c,terms,[id],1);
   check(purpose!=='BALANCE'||plan.sites.length===1,'Energy balance requires a single measurement site');
   // Nested expressions cannot disguise negative terms in a TOTAL.
   check(purpose!=='TOTAL'||plan.leaves.every(l=>l.coefficient>0),'Total cannot contain a negative nested component');
   const meter:VirtualMeter={id,name,purpose,unit:outUnit,terms,reason,version:expectedVersion+1,createdBy:c.actorId,createdAt:now(),sites:plan.sites,intervalMinutes:plan.intervalMinutes,windowStart:plan.windowStart,windowEnd:plan.windowEnd};
   this.db.prepare('INSERT INTO virtual_meters VALUES (?,?,?,?)').run(c.tenantId,id,meter.version,JSON.stringify(meter));this.audit(c,'VIRTUAL_METER_SAVED',id,meter);return meter;
  });
 }
 private compute(c:Context,request:EvaluationRequest){
  check(request&&typeof request==='object','Evaluation request required');const target=ref(request.target),plan=this.plan(c,target),start=stamp(request.start),end=stamp(request.end),step=plan.intervalMinutes*60000,bucket=request.bucket;
  check(['period','hour','day','month','year'].includes(bucket),'Invalid UTC aggregation bucket');
  check(start>=stamp(plan.windowStart)&&end<=stamp(plan.windowEnd)&&end>start&&(start-stamp(plan.windowStart))%step===0&&(end-start)%step===0,'Requested period must be inside the common window and aligned to the interval cadence');
  const count=(end-start)/step;check(count<=10000&&count*plan.leaves.length<=50000,'Calculation exceeds 10,000 intervals or 50,000 physical interval inputs');
  const sources=plan.leaves.map(leaf=>({leaf,slots:new Map(this.domain.slots(c,leaf.point.id).map(s=>[s.timestamp,s]))}));
  const intervals:Interval[]=[];
  for(let t=start;t<end;t+=step){
   const timestamp=iso(t);
   const evidence:Evidence[]=sources.map(({leaf,slots})=>{const s=slots.get(timestamp);check(s,'Missing expected source slot');const revision=s.revision?.status==='APPROVED'?s.revision:undefined;
    return {pointId:leaf.point.id,classificationVersion:leaf.classificationVersion,coefficient:leaf.coefficient,unit:leaf.point.unit,value:s.trustedValue,status:s.status,rawIds:s.raw.map(r=>r.rawId).sort(),revisionId:revision?.id||null,selectedRawId:revision?.selectedRawId||null,estimateWitness:revision?.estimateWitness||null,interpolationInputs:revision?.interpolationInputs||[],policyVersion:s.policyVersion,revisionPolicyVersion:revision?.policyVersion||null,issues:s.issues.map(i=>i.rule+':'+i.status).sort()};});
   const blocked=evidence.some(e=>e.value===null);
   const value=blocked?null:convert(safeSum(evidence.map(e=>finite(convert(e.value!,e.unit,'kWh')*e.coefficient,'Weighted energy'))),'kWh',plan.unit);
   const status=blocked?'BLOCKED':evidence.some(e=>e.status==='ESTIMATED')?'ESTIMATED':evidence.some(e=>e.status==='CORRECTED')?'CORRECTED':'VALID';
   intervals.push({timestamp,value,status,evidence});
  }
  const buckets=[];
  let cursor=start;
  while(cursor<end){const stop=bucket==='period'?end:Math.min(end,nextBoundary(cursor,bucket));check((stop-cursor)%step===0,'UTC bucket boundary cuts through a measurement interval');const subset=intervals.slice((cursor-start)/step,(stop-start)/step);buckets.push({start:iso(cursor),end:iso(stop),...summarize(subset)});cursor=stop;}
  const result={target,unit:plan.unit,sites:plan.sites,intervalMinutes:plan.intervalMinutes,start:iso(start),end:iso(end),bucket,formulaVersions:plan.definitions,totals:summarize(intervals),buckets,intervals};
  return {...result,evidenceSha256:sha(result)};
 }
 evaluate(c:Context,request:EvaluationRequest){this.scope(c);return this.txn(false,()=>this.compute(c,request));}
 /** Internal snapshot operation; caller must already hold the transaction. */
 evaluateSnapshot(c:Context,request:EvaluationRequest){this.scope(c);return this.compute(c,request);}
 previewBill(c:Context,input:BillRequest){this.scope(c);return this.txn(false,()=>this.compare(c,input));}
 private compare(c:Context,input:BillRequest){
  check(input&&typeof input==='object','Reconciliation request required');const invoiceId=text(input.invoiceId,'Invoice ID'),accountId=text(input.accountId,'Utility account'),site=text(input.site,'Site'),scopeNote=text(input.scopeNote,'Scope confirmation evidence',500);
  check(input.scopeConfirmed===true,'Explicit account, boundary and period confirmation is required');
  const billedEnergy=finite(input.billedEnergy,'Billed energy'),billedUnit=unit(input.unit),tolerancePct=finite(input.tolerancePct,'Tolerance percentage');
  check(billedEnergy>=0&&tolerancePct>=0&&tolerancePct<=100,'Billed energy must be nonnegative and tolerance 0–100%');
  const evaluation=this.compute(c,{target:input.target,start:input.start,end:input.end,bucket:'period'});check(evaluation.sites.length===1&&evaluation.sites[0]===site,'Reconciliation requires a target at the confirmed single site');
  const billed=convert(billedEnergy,billedUnit,evaluation.unit),metered=evaluation.totals.total;
  const variance=metered===null?null:finite(billed-metered,'Energy variance');
  const variancePct=metered!==null&&metered>0?finite(100*variance!/metered,'Variance percentage'):null;
  const status=metered===null?'INCOMPLETE':metered<0?'NEGATIVE_BASELINE':metered===0?(billed===0?'MATCH':'ZERO_BASELINE'):variance===0?'MATCH':Math.abs(variancePct!)<=tolerancePct?'WITHIN_TOLERANCE':'OUTSIDE_TOLERANCE';
  const comparison={invoiceId,accountId,site,scopeNote,scopeConfirmed:true,billedEnergy,billedUnit,billed,metered,unit:evaluation.unit,variance,variancePct,tolerancePct,status,target:evaluation.target,start:evaluation.start,end:evaluation.end,coverage:evaluation.totals.coverage,expected:evaluation.totals.expected,trusted:evaluation.totals.trusted,estimated:evaluation.totals.estimated,corrected:evaluation.totals.corrected,partialTotal:evaluation.totals.partialTotal,evidenceSha256:evaluation.evidenceSha256};
  return {comparison,evaluation,previewSha256:sha(comparison)};
 }
 recordBill(c:Context,input:BillRequest,previewSha256:string){
  this.scope(c,true);return this.txn(true,()=>{const result=this.compare(c,input);check(result.previewSha256===previewSha256,'Comparison or evidence changed; preview again');
   const record={...result.comparison,id:result.previewSha256,createdAt:now(),createdBy:c.actorId,previewSha256:result.previewSha256};
   const existing=this.records<typeof record>('SELECT data FROM reconciliation_runs WHERE tenant=? AND id=?',c.tenantId,result.previewSha256)[0];if(existing)return existing;
   this.db.prepare('INSERT INTO reconciliation_runs VALUES (?,?,?,?)').run(c.tenantId,record.id,JSON.stringify(record),JSON.stringify(result.evaluation));this.audit(c,'RECONCILIATION_RECORDED',record.id,record);return record;
  });
 }
 bills(c:Context){this.scope(c);return this.records('SELECT data FROM reconciliation_runs WHERE tenant=? ORDER BY rowid DESC',c.tenantId);}
 billEvidence(c:Context,id:string){this.scope(c);const row=this.db.prepare('SELECT data,snapshot FROM reconciliation_runs WHERE tenant=? AND id=?').get(c.tenantId,id);if(!row)throw new DomainError('Reconciliation not found',404);return {comparison:JSON.parse(String(row.data)),evaluation:JSON.parse(String(row.snapshot))};}
}
