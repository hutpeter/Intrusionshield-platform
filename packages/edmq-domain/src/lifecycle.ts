import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { DomainError, type Context, type Edmq } from './edmq.ts';
import { type Ref } from './calculations.ts';
type CounterDraft={pointId:string;classificationVersion:number;modulus:number|null;maxDelta:number;reason:string};
type CounterProfile=CounterDraft & {version:number;createdBy:string;createdAt:string};
type CounterRequest={pointId:string;version:number;start:string;end:string};
type Endpoint={timestamp:string;value:number|null;status:string;rawIds:string[];revisionId:string|null;selectedRawId:string|null;estimateWitness:unknown;interpolationInputs:string[];policyVersion:string;revisionPolicyVersion:string|null;issues:string[]};
type TransitionMethod='ROLLOVER'|'MANUAL_DELTA'|'CONFIRM_DELTA';
type CounterProposal={id:string;pointId:string;version:number;start:string;end:string;method:TransitionMethod;value:number;evidenceHash:string;reason:string;supersedes?:string;actorId:string;createdAt:string};
type Decision={id:string;approve:boolean;reason:string;actorId:string;decidedAt:string};
type CounterRow={start:string;end:string;value:number|null;candidate:number|null;status:'VALID'|'ESTIMATED'|'CORRECTED'|'BLOCKED';finding:string;condition:string;endpoints:Endpoint[];evidenceHash:string;approvedId:string|null;pendingId:string|null;resolution:string|null;reviewEvidence:unknown};
type Target=Ref|{kind:'counter';id:string;version:number};
export type PublicationRequest={datasetId:string;name:string;target:Target;start:string;end:string;allowEstimates:boolean;reason:string};
type Publication={id:string;datasetId:string;version:number;request:PublicationRequest;evidenceSha256:string;coverage:number;intervals:number;estimated:number;corrected:number;supersedes:number|null;createdAt:string;actorId:string};
const check:(condition:unknown,message:string)=>asserts condition=(condition,message)=>{if(!condition)throw new DomainError(message);};
const text=(s:unknown,label:string,max=120)=>{check(typeof s==='string'&&s.trim().length>0&&s.length<=max,label+' required (max '+max+' characters)');return s.trim();};
const number=(n:unknown,label:string)=>{check(typeof n==='number'&&Number.isFinite(n),label+' must be finite');return n;};
const stamp=(s:unknown)=>{check(typeof s==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s),'Canonical UTC timestamp required');const n=Date.parse(s);check(Number.isFinite(n)&&new Date(n).toISOString()===s,'Invalid UTC timestamp');return n;};
const iso=(t:number)=>new Date(t).toISOString(),now=()=>new Date().toISOString(),sha=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export class LifecycleEngine{
 private db:DatabaseSync;private domain:Edmq;private audit:(c:Context,a:string,t:string,d:unknown)=>void;
 constructor(db:DatabaseSync,domain:Edmq,audit:(c:Context,a:string,t:string,d:unknown)=>void){
  this.db=db;this.domain=domain;this.audit=audit;
  db.exec(`CREATE TABLE IF NOT EXISTS counter_profiles(tenant TEXT NOT NULL,point_id TEXT NOT NULL,version INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(tenant,point_id,version),FOREIGN KEY(tenant,point_id) REFERENCES points(tenant,id));
    CREATE TABLE IF NOT EXISTS counter_proposals(tenant TEXT NOT NULL,id TEXT NOT NULL,point_id TEXT NOT NULL,version INTEGER NOT NULL,start TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(tenant,id));
    CREATE INDEX IF NOT EXISTS counter_by_interval ON counter_proposals(tenant,point_id,version,start);
    CREATE TABLE IF NOT EXISTS counter_decisions(tenant TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(tenant,id),FOREIGN KEY(tenant,id) REFERENCES counter_proposals(tenant,id));
    CREATE TABLE IF NOT EXISTS publications(tenant TEXT NOT NULL,id TEXT NOT NULL,dataset_id TEXT NOT NULL,version INTEGER NOT NULL,data TEXT NOT NULL,snapshot TEXT NOT NULL,PRIMARY KEY(tenant,id),UNIQUE(tenant,dataset_id,version));
    CREATE TABLE IF NOT EXISTS publication_decisions(tenant TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(tenant,id),FOREIGN KEY(tenant,id) REFERENCES publications(tenant,id));`);
  for(const name of ['counter_profiles','counter_proposals','counter_decisions','publications','publication_decisions'])db.exec(`CREATE TRIGGER IF NOT EXISTS ${name}_no_update BEFORE UPDATE ON ${name} BEGIN SELECT RAISE(ABORT,'immutable lifecycle history'); END; CREATE TRIGGER IF NOT EXISTS ${name}_no_delete BEFORE DELETE ON ${name} BEGIN SELECT RAISE(ABORT,'immutable lifecycle history'); END;`);
 }
 private scope(c:Context,role?:Context['role']){text(c.tenantId,'Tenant');text(c.actorId,'Actor');check(c.role==='operator'||c.role==='reviewer','Invalid role');if(role&&c.role!==role)throw new DomainError('Role not authorized',403);}
 private txn<T>(write:boolean,fn:()=>T):T{this.db.exec(write?'BEGIN IMMEDIATE':'BEGIN');try{const r=fn();this.db.exec('COMMIT');return r;}catch(e){this.db.exec('ROLLBACK');throw e;}}
 private records<T>(sql:string,...args:(string|number)[]):T[]{return this.db.prepare(sql).all(...args).map(x=>JSON.parse(String(x.data)) as T);}
 private record<T>(sql:string,...args:(string|number)[]):T|undefined{return this.records<T>(sql,...args)[0];}
 counterProfiles(c:Context):CounterProfile[]{this.scope(c);return this.records('SELECT data FROM counter_profiles WHERE tenant=? ORDER BY point_id,version DESC',c.tenantId);}
 private classification(c:Context,pointId:string,version:number){const point=this.domain.point(c,pointId),latest=this.domain.calculations.classifications(c).find(x=>x.pointId===pointId);check(latest?.version===version&&latest.kind==='cumulative-energy','Active cumulative-energy classification required');return point;}
 saveCounter(c:Context,draft:CounterDraft,expectedVersion:number){
  this.scope(c,'operator');check(draft&&typeof draft==='object','Counter profile required');const pointId=text(draft.pointId,'Point ID'),classificationVersion=draft.classificationVersion,maxDelta=number(draft.maxDelta,'Maximum interval delta'),modulus=draft.modulus===null?null:number(draft.modulus,'Counter modulus'),reason=text(draft.reason,'Counter semantics evidence',500);
  check(Number.isInteger(expectedVersion)&&expectedVersion>=0,'Expected version required');check(maxDelta>0&&(modulus===null||modulus>maxDelta),'Maximum delta must be positive and below rollover modulus');
  return this.txn(true,()=>{this.classification(c,pointId,classificationVersion);const current=this.counterProfiles(c).find(x=>x.pointId===pointId);check((current?.version||0)===expectedVersion,'Counter profile version conflict');const p:CounterProfile={pointId,classificationVersion,modulus,maxDelta,reason,version:expectedVersion+1,createdAt:now(),createdBy:c.actorId};this.db.prepare('INSERT INTO counter_profiles VALUES (?,?,?,?)').run(c.tenantId,pointId,p.version,JSON.stringify(p));this.audit(c,'COUNTER_PROFILE_SAVED',pointId,p);return p;});
 }
 private counterProfile(c:Context,pointId:string,version:number){check(Number.isInteger(version)&&version>0,'Explicit counter profile version required');const p=this.counterProfiles(c).find(x=>x.pointId===pointId);check(p?.version===version,'Counter profile absent or superseded');return p;}
 private transitionHistory(c:Context,pointId?:string,version?:number){
  const all=pointId?this.records<CounterProposal>('SELECT data FROM counter_proposals WHERE tenant=? AND point_id=? AND version=? ORDER BY rowid',c.tenantId,pointId,version!):this.records<CounterProposal>('SELECT data FROM counter_proposals WHERE tenant=? ORDER BY rowid',c.tenantId);
  const decisions=new Map(this.records<Decision>('SELECT data FROM counter_decisions WHERE tenant=?',c.tenantId).map(x=>[x.id,x]));
  return all.map(p=>({...p,decision:decisions.get(p.id),status:decisions.has(p.id)?decisions.get(p.id)!.approve?'APPROVED':'REJECTED':'PENDING'}));
 }
 counterHistory(c:Context){this.scope(c);return this.transitionHistory(c);}
 private computeCounter(c:Context,q:CounterRequest){
  check(q&&typeof q==='object','Counter evaluation required');const p=this.counterProfile(c,text(q.pointId,'Point ID'),q.version),point=this.classification(c,p.pointId,p.classificationVersion),start=stamp(q.start),end=stamp(q.end),step=point.intervalMinutes*60000,windowStart=stamp(point.windowStart),windowEnd=stamp(point.windowEnd);
  check(start>=windowStart&&end>start&&end<windowEnd&&(start-windowStart)%step===0&&(end-start)%step===0,'Counter period needs both exact boundary registers within its aligned historical window');
  const slots=new Map(this.domain.slots(c,p.pointId).map(s=>[s.timestamp,s])),history=this.transitionHistory(c,p.pointId,p.version),byStart=new Map<string,typeof history>();
  for(const h of history){const a=byStart.get(h.start)||[];a.push(h);byStart.set(h.start,a);}
  const endpoint=(t:number):Endpoint=>{const s=slots.get(iso(t));check(s,'Missing expected register slot');const r=s.revision?.status==='APPROVED'?s.revision:undefined;return {timestamp:s.timestamp,value:s.trustedValue,status:s.status,rawIds:s.raw.map(x=>x.rawId).sort(),revisionId:r?.id||null,selectedRawId:r?.selectedRawId||null,estimateWitness:r?.estimateWitness||null,interpolationInputs:r?.interpolationInputs||[],policyVersion:s.policyVersion,revisionPolicyVersion:r?.policyVersion||null,issues:s.issues.map(i=>i.rule+':'+i.status).sort()};};
  const intervals:CounterRow[]=[];
  for(let t=start;t<end;t+=step){
   const a=endpoint(t),b=endpoint(t+step),endpoints=[a,b],key=iso(t),evidenceHash=sha([p,endpoints]),hs=byStart.get(key)||[],approved=hs.findLast(x=>x.status==='APPROVED'),pending=hs.findLast(x=>x.status==='PENDING');
   let candidate:number|null=null,condition='UNTRUSTED_BOUNDARY';
   if(a.value!==null&&b.value!==null){
     if(a.value<0||b.value<0||(p.modulus!==null&&(a.value>=p.modulus||b.value>=p.modulus)))condition='REGISTER_OUTSIDE_COUNTER_DOMAIN';
     else if(b.value>=a.value){const delta=b.value-a.value; if(Number.isFinite(delta)&&delta<=p.maxDelta){condition='NORMAL';candidate=delta;}else condition='EXCESSIVE_JUMP';}
     else if(p.modulus!==null&&a.value>=p.modulus*0.9&&b.value<=p.modulus*0.1){const delta=p.modulus-a.value+b.value;if(Number.isFinite(delta)&&delta<=p.maxDelta){condition='ROLLOVER_CANDIDATE';candidate=delta;}else condition='RESET_OR_UNKNOWN';}
     else condition='RESET_OR_UNKNOWN';
   }
   let finding=condition,value:number|null=null,status:CounterRow['status']='BLOCKED',resolution:string|null=null;
   const usable=condition!=='UNTRUSTED_BOUNDARY'&&condition!=='REGISTER_OUTSIDE_COUNTER_DOMAIN';
   if(approved&&approved.evidenceHash===evidenceHash&&usable){value=approved.value;resolution=approved.method;finding='APPROVED_'+approved.method;status=approved.method==='MANUAL_DELTA'||endpoints.some(x=>x.status==='ESTIMATED')?'ESTIMATED':'CORRECTED';}
   else if(approved)finding='STALE_REVIEW';
   else if(condition==='NORMAL'){value=candidate;status=endpoints.some(x=>x.status==='ESTIMATED')?'ESTIMATED':endpoints.some(x=>x.status==='CORRECTED')?'CORRECTED':'VALID';}
   // Pending decisions never release a blocked transition, even if source evidence changes.
   if(pending){value=null;status='BLOCKED';finding='PENDING_REVIEW';}
   intervals.push({start:key,end:iso(t+step),value,candidate,status,finding,condition,endpoints,evidenceHash,approvedId:approved?.id||null,pendingId:pending?.id||null,resolution,reviewEvidence:approved||null});
  }
  const trusted=intervals.filter(x=>x.value!==null),partialTotal=trusted.length?trusted.reduce((sum,x)=>number(sum+x.value!,'Counter subtotal'),0):null;
  const totals={expected:intervals.length,trusted:trusted.length,blocked:intervals.length-trusted.length,estimated:intervals.filter(x=>x.status==='ESTIMATED').length,corrected:intervals.filter(x=>x.status==='CORRECTED').length,coverage:100*trusted.length/intervals.length,total:trusted.length===intervals.length?partialTotal:null,partialTotal};
  const result={target:{kind:'counter',id:p.pointId,version:p.version},unit:point.unit,site:point.site,start:iso(start),end:iso(end),intervalMinutes:point.intervalMinutes,profile:p,totals,intervals};
  return {...result,evidenceSha256:sha(result)};
 }
 evaluateCounter(c:Context,q:CounterRequest){this.scope(c);return this.txn(false,()=>this.computeCounter(c,q));}
 private permitted(row:CounterRow,method:TransitionMethod,manualValue:number|undefined,max:number){
  check(row.condition!=='UNTRUSTED_BOUNDARY'&&row.condition!=='REGISTER_OUTSIDE_COUNTER_DOMAIN','Resolve invalid register boundary readings before deriving a delta');
  if(method==='ROLLOVER'){check(row.condition==='ROLLOVER_CANDIDATE'&&row.candidate!==null,'Rollover requires an eligible bounded rollover candidate');return row.candidate;}
  if(method==='CONFIRM_DELTA'){check(row.finding==='STALE_REVIEW'&&row.condition==='NORMAL'&&row.candidate!==null,'Confirmation requires stale review and a normal current delta');return row.candidate;}
  check(method==='MANUAL_DELTA'&&['RESET_OR_UNKNOWN','EXCESSIVE_JUMP','ROLLOVER_CANDIDATE'].includes(row.condition),'Manual delta only for reset, excessive jump or ambiguous rollover');
  const value=number(manualValue,'Documented manual delta');check(value>=0&&value<=max,'Manual delta outside configured nonnegative bound');return value;
 }
 proposeCounter(c:Context,q:CounterRequest,method:TransitionMethod,reason:string,manualValue?:number){
  this.scope(c,'operator');reason=text(reason,'Transition evidence and reason',500);
  return this.txn(true,()=>{const result=this.computeCounter(c,q);check(result.intervals.length===1,'Review exactly one counter transition');const row=result.intervals[0];check(row.value===null&&!row.pendingId,'Transition is trusted or already pending');const value=this.permitted(row,method,manualValue,result.profile.maxDelta);const p:CounterProposal={id:randomUUID(),pointId:result.profile.pointId,version:result.profile.version,start:row.start,end:row.end,method,value,evidenceHash:row.evidenceHash,reason,supersedes:row.approvedId||undefined,actorId:c.actorId,createdAt:now()};this.db.prepare('INSERT INTO counter_proposals VALUES (?,?,?,?,?,?)').run(c.tenantId,p.id,p.pointId,p.version,p.start,JSON.stringify(p));this.audit(c,'COUNTER_TRANSITION_PROPOSED',p.id,p);return p;});
 }
 decideCounter(c:Context,id:string,approve:boolean,reason:string){
  this.scope(c,'reviewer');reason=text(reason,'Decision reason',500);check(typeof approve==='boolean','Explicit decision required');
  return this.txn(true,()=>{const p=this.record<CounterProposal>('SELECT data FROM counter_proposals WHERE tenant=? AND id=?',c.tenantId,id);if(!p)throw new DomainError('Counter proposal not found',404);check(p.actorId!==c.actorId,'Proposer cannot review own transition');check(!this.record('SELECT data FROM counter_decisions WHERE tenant=? AND id=?',c.tenantId,id),'Transition already decided');
   if(approve){const result=this.computeCounter(c,{pointId:p.pointId,version:p.version,start:p.start,end:p.end}),row=result.intervals[0];check(row.pendingId===id&&row.evidenceHash===p.evidenceHash&&(row.approvedId||undefined)===p.supersedes,'Counter evidence changed; reject and re-investigate');
    // Re-evaluate the underlying candidate; the pending overlay intentionally withholds it.
    const finding=row.approvedId?'STALE_REVIEW':row.condition;
    check(this.permitted({...row,finding},p.method,p.value,result.profile.maxDelta)===p.value,'Counter candidate changed');
   }
   const d={id,approve,reason,actorId:c.actorId,decidedAt:now()};this.db.prepare('INSERT INTO counter_decisions VALUES (?,?,?)').run(c.tenantId,id,JSON.stringify(d));this.audit(c,approve?'COUNTER_TRANSITION_APPROVED':'COUNTER_TRANSITION_REJECTED',id,d);return d;
  });
 }
 private normalizePublication(q:PublicationRequest):PublicationRequest {
  check(q&&typeof q==='object','Publication request required');const datasetId=text(q.datasetId,'Dataset ID'),name=text(q.name,'Dataset name'),reason=text(q.reason,'Publication purpose',500);
  check(q.target&&['point','virtual','counter'].includes(q.target.kind)&&Number.isInteger(q.target.version)&&q.target.version>0,'Explicit target type and version required');check(typeof q.allowEstimates==='boolean','Explicit estimated-data policy required');stamp(q.start);stamp(q.end);
  return {datasetId,name,target:{kind:q.target.kind,id:text(q.target.id,'Target ID'),version:q.target.version},start:q.start,end:q.end,allowEstimates:q.allowEstimates,reason};
 }
 private computePublication(c:Context,input:PublicationRequest){
  const request=this.normalizePublication(input),target=request.target;
  const snapshot=target.kind==='counter'?this.computeCounter(c,{pointId:target.id,version:target.version,start:request.start,end:request.end}):this.domain.calculations.evaluateSnapshot(c,{target,start:request.start,end:request.end,bucket:'period'});
  const {totals}=snapshot,eligible=totals.expected>0&&totals.expected===totals.trusted&&(request.allowEstimates||totals.estimated===0);
  return {request,snapshot,eligible,reason:totals.expected!==totals.trusted?'Incomplete trusted coverage':!request.allowEstimates&&totals.estimated>0?'Estimated intervals not permitted':'Complete eligible dataset',previewSha256:sha([request,snapshot.evidenceSha256])};
 }
 previewPublication(c:Context,q:PublicationRequest){this.scope(c);return this.txn(false,()=>this.computePublication(c,q));}
 private publicationHistory(c:Context){
  const records=this.records<Publication>('SELECT data FROM publications WHERE tenant=? ORDER BY dataset_id,version DESC',c.tenantId),decisions=new Map(this.records<Decision>('SELECT data FROM publication_decisions WHERE tenant=?',c.tenantId).map(d=>[d.id,d]));
  return records.map(p=>({...p,decision:decisions.get(p.id),status:decisions.has(p.id)?decisions.get(p.id)!.approve?'PUBLISHED':'REJECTED':'PENDING'}));
 }
 publications(c:Context){this.scope(c);return this.publicationHistory(c);}
 submitPublication(c:Context,q:PublicationRequest,expectedVersion:number,previewSha256:string){
  this.scope(c,'operator');check(Number.isInteger(expectedVersion)&&expectedVersion>=0,'Expected publication version required');
  return this.txn(true,()=>{const p=this.computePublication(c,q);check(p.eligible,p.reason);check(p.previewSha256===previewSha256,'Publication request or evidence changed; preview again');
   const history=this.publicationHistory(c).filter(x=>x.datasetId===p.request.datasetId),latest=history[0];check((latest?.version||0)===expectedVersion,'Publication version conflict');check(!history.some(x=>x.status==='PENDING'),'Decide the pending dataset before creating another version');const id=randomUUID(),t=p.snapshot.totals;
   const record:Publication={id,datasetId:p.request.datasetId,version:expectedVersion+1,request:p.request,evidenceSha256:p.snapshot.evidenceSha256,coverage:t.coverage!,intervals:t.expected,estimated:t.estimated,corrected:t.corrected,supersedes:history.find(x=>x.status==='PUBLISHED')?.version||null,createdAt:now(),actorId:c.actorId};
   this.db.prepare('INSERT INTO publications VALUES (?,?,?,?,?,?)').run(c.tenantId,id,record.datasetId,record.version,JSON.stringify(record),JSON.stringify(p.snapshot));this.audit(c,'PUBLICATION_SUBMITTED',id,record);return record;});
 }
 decidePublication(c:Context,id:string,approve:boolean,reason:string){
  this.scope(c,'reviewer');reason=text(reason,'Decision reason',500);check(typeof approve==='boolean','Explicit decision required');
  return this.txn(true,()=>{const p=this.record<Publication>('SELECT data FROM publications WHERE tenant=? AND id=?',c.tenantId,id);if(!p)throw new DomainError('Publication not found',404);check(p.actorId!==c.actorId,'Submitter cannot review own publication');check(!this.record('SELECT data FROM publication_decisions WHERE tenant=? AND id=?',c.tenantId,id),'Publication already decided');
   if(approve){const current=this.computePublication(c,p.request);check(current.eligible&&current.snapshot.evidenceSha256===p.evidenceSha256,'Publication evidence changed or no longer eligible; reject and resubmit');}
   const d={id,approve,reason,actorId:c.actorId,decidedAt:now()};this.db.prepare('INSERT INTO publication_decisions VALUES (?,?,?)').run(c.tenantId,id,JSON.stringify(d));this.audit(c,approve?'DATASET_PUBLISHED':'PUBLICATION_REJECTED',id,d);return d;
  });
 }
 reviewPublicationEvidence(c:Context,id:string){
  this.scope(c,'reviewer');const row=this.db.prepare('SELECT data,snapshot FROM publications WHERE tenant=? AND id=?').get(c.tenantId,id);if(!row)throw new DomainError('Publication not found',404);return {publication:JSON.parse(String(row.data)),decision:this.record<Decision>('SELECT data FROM publication_decisions WHERE tenant=? AND id=?',c.tenantId,id)||null,snapshot:JSON.parse(String(row.snapshot)),reviewOnly:true};
 }
 publicationEvidence(c:Context,id:string){
  this.scope(c);const row=this.db.prepare('SELECT data,snapshot FROM publications WHERE tenant=? AND id=?').get(c.tenantId,id);if(!row)throw new DomainError('Publication not found',404);
  const d=this.record<Decision>('SELECT data FROM publication_decisions WHERE tenant=? AND id=?',c.tenantId,id);if(!d?.approve)throw new DomainError('Dataset is not published',409);return {publication:JSON.parse(String(row.data)),decision:d,snapshot:JSON.parse(String(row.snapshot))};
 }
}
