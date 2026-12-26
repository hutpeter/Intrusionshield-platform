import { DatabaseSync } from 'node:sqlite';
import { CalculationEngine } from './calculations.ts';
import { LifecycleEngine } from './lifecycle.ts';
import { estimate, originalValue, methods, estimators, type EstimateMethod, type ResolutionRequest, type Witness } from './vee.ts';
import { createHash, randomUUID } from 'node:crypto';
import { normalizeSource, normalizePolicy, mapCsv, defaultPolicy, digest, type SourceDraft, type SourceProfile, type ImportReference, type ImportReceipt, type ValidationPolicy, type PolicyVersion, type MappedRow } from './onboarding.ts';

export type Context = { tenantId: string; actorId: string; role: 'operator' | 'reviewer' };
export type Point = { id: string; site: string; asset: string; name: string; source: string; unit: string; intervalMinutes: number; min: number; max: number; multiplier: number; windowStart: string; windowEnd: string };
export type RawInput = { eventId: string; pointId: string; timestamp: string; receivedAt: string; value: number; unit: string };
type Raw = RawInput & { rawId: string; sourceRef?: ImportReference };
type Revision = { id: string; pointId: string; timestamp: string; value: number; method: string; reason: string; evidence: string[]; interpolationInputs: string[]; estimateWitness?: Witness[]; selectedRawId?: string; supersedes?: string; createdBy: string; createdAt: string; policyVersion?: string; status: 'PENDING'|'APPROVED'|'REJECTED'; decidedBy?: string; decidedAt?: string; decisionReason?: string };
type Issue = { id: string; pointId: string; timestamp: string; rule: string; severity: 'critical'|'warning'; detail: string; status: 'OPEN'|'PENDING'|'RESOLVED' };
type Slot = { policyVersion: string; pointId: string; timestamp: string; raw: Raw[]; observedValue: number|null; trustedValue: number|null; status: 'VALID'|'BLOCKED'|'MISSING'|'ESTIMATED'|'CORRECTED'; issues: Issue[]; revision?: Revision };
export class DomainError extends Error { status: number; constructor(message: string, status = 400) { super(message); this.status=status; } }
const require: (ok: unknown, message: string) => asserts ok = (ok, message) => { if (!ok) throw new DomainError(message); };
const time = (s: string) => { require(typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s), 'Use canonical UTC timestamp (YYYY-MM-DDTHH:mm:ss.sssZ).'); const t=Date.parse(s); require(Number.isFinite(t) && new Date(t).toISOString()===s, 'Invalid UTC timestamp'); return t; };
const str = (s: unknown, label: string, max=120) => { require(typeof s==='string' && s.trim().length>0 && s.length<=max, label+' is required and must be at most '+max+' characters'); return s.trim(); };
const finite = (n: unknown) => { require(typeof n==='number' && Number.isFinite(n), 'Finite numeric value required'); return n; };
const hash = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,24);
const iso = (n: number) => new Date(n).toISOString();
const now = () => new Date().toISOString();
const ratio = (a:number,b:number) => b ? Number((100*a/b).toFixed(2)) : null;

export class Edmq {
  private db: DatabaseSync;
  readonly calculations: CalculationEngine;
  readonly lifecycle: LifecycleEngine;
  constructor(path=':memory:') {
    this.db=new DatabaseSync(path);
    this.db.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS points(tenant TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(tenant,id));
      CREATE TABLE IF NOT EXISTS raw_readings(tenant TEXT NOT NULL,id TEXT NOT NULL,event_id TEXT NOT NULL,point_id TEXT NOT NULL,ts TEXT NOT NULL,data TEXT NOT NULL,
        PRIMARY KEY(tenant,id),UNIQUE(tenant,event_id),FOREIGN KEY(tenant,point_id) REFERENCES points(tenant,id));
      CREATE INDEX IF NOT EXISTS raw_by_point_time ON raw_readings(tenant,point_id,ts);
      CREATE TRIGGER IF NOT EXISTS raw_no_update BEFORE UPDATE ON raw_readings BEGIN SELECT RAISE(ABORT,'raw immutable'); END;
      CREATE TRIGGER IF NOT EXISTS raw_no_delete BEFORE DELETE ON raw_readings BEGIN SELECT RAISE(ABORT,'raw immutable'); END;
      CREATE TABLE IF NOT EXISTS revisions(tenant TEXT NOT NULL,id TEXT NOT NULL,point_id TEXT NOT NULL,ts TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(tenant,id),FOREIGN KEY(tenant,point_id) REFERENCES points(tenant,id));
      CREATE INDEX IF NOT EXISTS revision_by_point_time ON revisions(tenant,point_id,ts);
      CREATE TRIGGER IF NOT EXISTS revision_no_delete BEFORE DELETE ON revisions BEGIN SELECT RAISE(ABORT,'revision history immutable'); END;
      CREATE TRIGGER IF NOT EXISTS revision_decided_no_update BEFORE UPDATE ON revisions WHEN json_extract(OLD.data,'$.status')<>'PENDING' BEGIN SELECT RAISE(ABORT,'decided revision immutable'); END;
      CREATE TABLE IF NOT EXISTS source_profiles(tenant TEXT NOT NULL,id TEXT NOT NULL,version INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(tenant,id,version));
      CREATE TABLE IF NOT EXISTS policy_versions(tenant TEXT NOT NULL,scope TEXT NOT NULL,target TEXT NOT NULL,version INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(tenant,scope,target,version));
      CREATE TABLE IF NOT EXISTS imports(tenant TEXT NOT NULL,id TEXT NOT NULL,profile_id TEXT NOT NULL,profile_version INTEGER NOT NULL,sha256 TEXT NOT NULL,data TEXT NOT NULL,original_csv TEXT NOT NULL,PRIMARY KEY(tenant,id),UNIQUE(tenant,profile_id,profile_version,sha256));
      CREATE TRIGGER IF NOT EXISTS source_no_update BEFORE UPDATE ON source_profiles BEGIN SELECT RAISE(ABORT,'source version immutable'); END;
      CREATE TRIGGER IF NOT EXISTS source_no_delete BEFORE DELETE ON source_profiles BEGIN SELECT RAISE(ABORT,'source version immutable'); END;
      CREATE TRIGGER IF NOT EXISTS policy_no_update BEFORE UPDATE ON policy_versions BEGIN SELECT RAISE(ABORT,'policy version immutable'); END;
      CREATE TRIGGER IF NOT EXISTS policy_no_delete BEFORE DELETE ON policy_versions BEGIN SELECT RAISE(ABORT,'policy version immutable'); END;
      CREATE TRIGGER IF NOT EXISTS import_no_update BEFORE UPDATE ON imports BEGIN SELECT RAISE(ABORT,'import immutable'); END;
      CREATE TRIGGER IF NOT EXISTS import_no_delete BEFORE DELETE ON imports BEGIN SELECT RAISE(ABORT,'import immutable'); END;
      CREATE TABLE IF NOT EXISTS audit(tenant TEXT NOT NULL,id TEXT NOT NULL,ts TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(tenant,id));
      CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT,'audit immutable'); END;
      CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT,'audit immutable'); END;`);
    this.calculations=new CalculationEngine(this.db,this,(c,a,t,d)=>this.audit(c,a,t,d));
    this.lifecycle=new LifecycleEngine(this.db,this,(c,a,t,d)=>this.audit(c,a,t,d));
  }
  close(){this.db.close();}
  private scope(c:Context) { str(c.tenantId,'Tenant'); str(c.actorId,'Actor'); require(c.role==='operator'||c.role==='reviewer','Invalid role'); }
  private write(c:Context,role:Context['role']) {this.scope(c); if(c.role!==role) throw new DomainError('Role not authorized',403);}
  private txn<T>(action:()=>T):T { this.db.exec('BEGIN IMMEDIATE'); try { const v=action(); this.db.exec('COMMIT');return v; } catch(e){this.db.exec('ROLLBACK');throw e;} }
  private audit(c:Context, action:string, target:string, detail:unknown){const id=randomUUID(),timestamp=now();this.db.prepare('INSERT INTO audit VALUES (?,?,?,?)').run(c.tenantId,id,timestamp,JSON.stringify({id,timestamp,actorId:c.actorId,action,target,detail}));}
  private records<T>(sql:string,...args:string[]):T[]{return this.db.prepare(sql).all(...args).map(r=>JSON.parse(String(r.data)) as T);}
  points(c:Context):Point[]{this.scope(c);return this.records('SELECT data FROM points WHERE tenant=? ORDER BY id',c.tenantId);}
  point(c:Context,id:string):Point{this.scope(c);const p=this.records<Point>('SELECT data FROM points WHERE tenant=? AND id=?',c.tenantId,id)[0];if(!p)throw new DomainError('Point not found',404);return p;}
  register(c:Context,p:Point):Point {
    this.write(c,'operator');require(p && typeof p==='object' && !Array.isArray(p),'Point object required');
    const n:Point={id:str(p.id,'Point ID'),site:str(p.site,'Site'),asset:str(p.asset,'Asset'),name:str(p.name,'Point name'),source:str(p.source,'Source'),unit:str(p.unit,'Unit'),intervalMinutes:finite(p.intervalMinutes),min:finite(p.min),max:finite(p.max),multiplier:finite(p.multiplier),windowStart:p.windowStart,windowEnd:p.windowEnd};
    const start=time(n.windowStart),end=time(n.windowEnd),step=n.intervalMinutes*60000;
    require(Number.isInteger(n.intervalMinutes)&&n.intervalMinutes>=1&&n.intervalMinutes<=1440,'Interval must be an integer 1–1440 minutes');
    require(end>start&&(end-start)%step===0&&(end-start)/step<=10000,'Window must contain 1–10,000 aligned intervals');
    require(n.min<n.max&&n.multiplier>0,'Invalid range or multiplier');
    return this.txn(()=>{require(!this.records('SELECT data FROM points WHERE tenant=? AND id=?',c.tenantId,n.id).length,'Point already exists');require(!this.calculations.virtuals(c).some(v=>v.id===n.id),'Point ID conflicts with virtual meter');this.db.prepare('INSERT INTO points VALUES (?,?,?)').run(c.tenantId,n.id,JSON.stringify(n));this.audit(c,'POINT_REGISTERED',n.id,n);return n;});
  }
  private normalizeReading(c:Context,input:RawInput,fromProfile=false):RawInput {
    require(input && typeof input==='object' && !Array.isArray(input),'Reading object required');
    const v:RawInput={eventId:str(input.eventId,'Event ID'),pointId:str(input.pointId,'Point ID'),timestamp:input.timestamp,receivedAt:input.receivedAt,value:finite(input.value),unit:str(input.unit,'Unit')};
    require(fromProfile||!v.eventId.startsWith('src:'),'Reserved source event namespace');
    const p=this.point(c,v.pointId),ts=time(v.timestamp),received=time(v.receivedAt);
    require(received>=ts,'Receipt time cannot precede measurement');
    require(ts>=time(p.windowStart)&&ts<time(p.windowEnd)&&(ts-time(p.windowStart))%(p.intervalMinutes*60000)===0,'Reading is outside the registered window or cadence');
    return v;
  }
  private existingEvent(c:Context,id:string):Raw|undefined{return this.records<Raw>('SELECT data FROM raw_readings WHERE tenant=? AND event_id=?',c.tenantId,id)[0];}
  private payload(r:Raw|RawInput):RawInput{const {eventId,pointId,timestamp,receivedAt,value,unit}=r;return {eventId,pointId,timestamp,receivedAt,value,unit};}
  private stage(c:Context,inputs:RawInput[],fromProfile=false){
    require(Array.isArray(inputs)&&inputs.length>0&&inputs.length<=5000,'Batch must contain 1–5,000 readings');
    const seen=new Map<string,RawInput>(),newRows:{input:RawInput;index:number}[]=[];let replayed=0;
    for(let i=0;i<inputs.length;i++){
      try{
        const v=this.normalizeReading(c,inputs[i],fromProfile),old=seen.get(v.eventId)||this.existingEvent(c,v.eventId);
        if(old){require(JSON.stringify(this.payload(old))===JSON.stringify(v),'Event ID reused with different payload');replayed++;continue;}
        seen.set(v.eventId,v);newRows.push({input:v,index:i});
      }catch(e){if(fromProfile&&e instanceof DomainError)throw new DomainError('CSV record '+(i+2)+': '+e.message,e.status);throw e;}
    }
    return {newRows,replayed};
  }
  private insertStaged(c:Context,stage:ReturnType<Edmq['stage']>,ref?:(i:number)=>ImportReference){
    for(const {input:v,index} of stage.newRows){const r:Raw={...v,rawId:randomUUID(),...(ref?{sourceRef:ref(index)}:{})};this.db.prepare('INSERT INTO raw_readings VALUES (?,?,?,?,?,?)').run(c.tenantId,r.rawId,r.eventId,r.pointId,r.timestamp,JSON.stringify(r));}
    return {inserted:stage.newRows.length,replayed:stage.replayed};
  }
  ingest(c:Context,inputs:RawInput[]):{inserted:number;replayed:number}{
    this.write(c,'operator');
    return this.txn(()=>{const result=this.insertStaged(c,this.stage(c,inputs));if(result.inserted)this.audit(c,'INGEST_BATCH','readings',result);return result;});
  }
  sources(c:Context):SourceProfile[]{this.scope(c);return this.records('SELECT data FROM source_profiles WHERE tenant=? ORDER BY id,version DESC',c.tenantId);}
  private source(c:Context,id:string):SourceProfile{const p=this.sources(c).find(x=>x.id===id);if(!p)throw new DomainError('Source profile not found',404);return p;}
  saveSource(c:Context,draft:SourceDraft,expectedVersion:number):SourceProfile{
    this.write(c,'operator');require(Number.isInteger(expectedVersion)&&expectedVersion>=0,'Expected version required (0 for new)');
    const normalized=normalizeSource(draft,id=>{this.point(c,id);});
    return this.txn(()=>{const latest=this.sources(c).find(x=>x.id===normalized.id);require((latest?.version||0)===expectedVersion,'Source profile version conflict');const p:SourceProfile={...normalized,version:expectedVersion+1,createdAt:now(),createdBy:c.actorId};
      this.db.prepare('INSERT INTO source_profiles VALUES (?,?,?,?)').run(c.tenantId,p.id,p.version,JSON.stringify(p));this.audit(c,'SOURCE_PROFILE_SAVED',p.id,p);return p;});
  }
  previewImport(c:Context,profileId:string,csv:string){
    this.write(c,'operator');const p=this.source(c,profileId),rows=mapCsv(p,csv),stage=this.stage(c,rows.map(r=>r.input),true),sha256=digest(csv);
    const existing=this.records<ImportReceipt>('SELECT data FROM imports WHERE tenant=? AND profile_id=? AND profile_version=? AND sha256=?',c.tenantId,p.id,String(p.version),sha256)[0];
    // Structural errors reject the batch; quality findings preserve evidence for VEE.
    const newIndices=new Set(stage.newRows.map(r=>r.index)),flags=new Map<number,string[]>(),counts:Record<string,number>={DUPLICATE:0,UNIT:0,RANGE:0,LATE:0};
    const slotCounts=new Map<string,number>(),key=(r:RawInput)=>JSON.stringify([r.pointId,r.timestamp]),pointCache=new Map<string,{point:Point;lateMinutes:number}>(),stateParts:{pointId:string;policyVersion:string;rawIds:string[]}[]=[];
    for(const {input:r} of stage.newRows)if(!pointCache.has(r.pointId)){const policy=this.effectivePolicy(c,r.pointId),existingRaw=this.raw(c,r.pointId);pointCache.set(r.pointId,{point:this.point(c,r.pointId),lateMinutes:policy.lateMinutes});stateParts.push({pointId:r.pointId,policyVersion:policy.version,rawIds:existingRaw.map(x=>x.rawId).sort()});for(const old of existingRaw)slotCounts.set(key(old),(slotCounts.get(key(old))||0)+1);}
    for(const {input:r} of stage.newRows)slotCounts.set(key(r),(slotCounts.get(key(r))||0)+1);
    for(const {input:r,index} of stage.newRows){const findings:string[]=[],config=pointCache.get(r.pointId)!,v=r.value*config.point.multiplier;
      if((slotCounts.get(key(r))||0)>1)findings.push('DUPLICATE');
      if(r.unit!==config.point.unit)findings.push('UNIT');
      if(!Number.isFinite(v)||v<config.point.min||v>config.point.max)findings.push('RANGE');
      if(time(r.receivedAt)-time(r.timestamp)>config.lateMinutes*60000)findings.push('LATE');
      findings.forEach(f=>counts[f]++);flags.set(index,findings);
    }
    const stateHash=digest(JSON.stringify([c.tenantId,p.id,p.version,sha256,stage.newRows.map(x=>x.index),stateParts]));
    return {profileId:p.id,profileVersion:p.version,sha256,stateHash,rows:rows.length,inserted:stage.newRows.length,replayed:stage.replayed,existingReceipt:existing?.id||null,qualityFindings:counts,sample:rows.slice(0,10).map((r,i)=>({record:r.row,tag:r.tag,...r.input,qualityFlags:newIndices.has(i)?flags.get(i):['REPLAY']}))};
  }
  commitImport(c:Context,profileId:string,csv:string,expectedVersion:number,expectedHash:string,expectedInserted:number,expectedReplayed:number,expectedStateHash:string):ImportReceipt {
    this.write(c,'operator');
    return this.txn(()=>{const p=this.source(c,profileId);require(p.version===expectedVersion,'Source profile changed; preview again');
      const rows=mapCsv(p,csv),sha256=digest(csv);require(sha256===expectedHash,'CSV content changed; preview again');
      const existing=this.records<ImportReceipt>('SELECT data FROM imports WHERE tenant=? AND profile_id=? AND profile_version=? AND sha256=?',c.tenantId,p.id,String(p.version),sha256)[0];if(existing)return existing;
      const preview=this.previewImport(c,profileId,csv);require(preview.inserted===expectedInserted&&preview.replayed===expectedReplayed&&preview.stateHash===expectedStateHash,'Import state changed; preview again');const staged=this.stage(c,rows.map(r=>r.input),true);
      const id=randomUUID(),result=this.insertStaged(c,staged,i=>({profileId:p.id,profileVersion:p.version,externalEventId:rows[i].externalEventId,tag:rows[i].tag,batchId:id,row:rows[i].row}));
      const receipt:ImportReceipt={id,profileId:p.id,profileVersion:p.version,sha256,rows:rows.length,...result,createdAt:now(),createdBy:c.actorId};
      this.db.prepare('INSERT INTO imports VALUES (?,?,?,?,?,?,?)').run(c.tenantId,id,p.id,p.version,sha256,JSON.stringify(receipt),csv);this.audit(c,'CSV_IMPORT_COMMITTED',id,receipt);return receipt;});
  }
  imports(c:Context):ImportReceipt[]{this.scope(c);return this.records('SELECT data FROM imports WHERE tenant=? ORDER BY rowid DESC',c.tenantId);}
  importEvidence(c:Context,id:string){this.scope(c);const row=this.db.prepare('SELECT data,original_csv FROM imports WHERE tenant=? AND id=?').get(c.tenantId,id);if(!row)throw new DomainError('Import not found',404);return {receipt:JSON.parse(String(row.data)),csv:String(row.original_csv)};}
  policies(c:Context):PolicyVersion[]{this.scope(c);return this.records('SELECT data FROM policy_versions WHERE tenant=? ORDER BY scope,target,version DESC',c.tenantId);}
  savePolicy(c:Context,draft:ValidationPolicy,expectedVersion:number):PolicyVersion{
    this.write(c,'operator');require(Number.isInteger(expectedVersion)&&expectedVersion>=0,'Expected version required (0 for new)');
    const normalized=normalizePolicy(draft,(scope,target)=>{if(scope==='point')this.point(c,target);if(scope==='site')require(this.points(c).some(p=>p.site===target),'Unknown site');});
    return this.txn(()=>{const latest=this.policies(c).find(p=>p.scope===normalized.scope&&p.target===normalized.target);require((latest?.version||0)===expectedVersion,'Policy version conflict');const p:PolicyVersion={...normalized,version:expectedVersion+1,createdAt:now(),createdBy:c.actorId};
      this.db.prepare('INSERT INTO policy_versions VALUES (?,?,?,?,?)').run(c.tenantId,p.scope,p.target,p.version,JSON.stringify(p));this.audit(c,'VALIDATION_POLICY_SAVED',p.scope+':'+p.target,p);return p;});
  }
  effectivePolicy(c:Context,pointId:string){
    const point=this.point(c,pointId),all=this.policies(c),selected=all.find(p=>p.scope==='point'&&p.target===pointId)||all.find(p=>p.scope==='site'&&p.target===point.site)||all.find(p=>p.scope==='tenant'&&p.target==='*');
    return {settings:selected||defaultPolicy,version:selected?'EDMQ-MVP-2:'+hash(selected.scope,selected.target,String(selected.version)):'EDMQ-MVP-1',lateMinutes:selected?.lateMinutes??point.intervalMinutes};
  }
  raw(c:Context,pointId?:string):Raw[]{this.scope(c);if(pointId){this.point(c,pointId);return this.records('SELECT data FROM raw_readings WHERE tenant=? AND point_id=? ORDER BY ts,id',c.tenantId,pointId);}return this.records('SELECT data FROM raw_readings WHERE tenant=? ORDER BY ts,id',c.tenantId);}
  revisions(c:Context):Revision[]{this.scope(c);return this.records('SELECT data FROM revisions WHERE tenant=? ORDER BY ts,id',c.tenantId);}
  auditTrail(c:Context){this.scope(c);return this.records('SELECT data FROM audit WHERE tenant=? ORDER BY ts DESC,rowid DESC',c.tenantId);}
  slots(c:Context,pointId:string):Slot[]{
    const p=this.point(c,pointId),raw=this.raw(c,p.id),revs=this.records<Revision>('SELECT data FROM revisions WHERE tenant=? AND point_id=? ORDER BY rowid',c.tenantId,p.id);
    const groups=new Map<string,Raw[]>(),bySlot=new Map<string,Revision[]>();
    for(const r of raw){const g=groups.get(r.timestamp)||[];g.push(r);groups.set(r.timestamp,g);}
    for(const r of revs){const g=bySlot.get(r.timestamp)||[];g.push(r);bySlot.set(r.timestamp,g);}
    const out:Slot[]=[];const step=p.intervalMinutes*60000,policy=this.effectivePolicy(c,pointId);
    const cleanValue=(rows:Raw[])=>{if(rows.length!==1||rows[0].unit!==p.unit)return null;const v=rows[0].value*p.multiplier;return Number.isFinite(v)&&v>=p.min&&v<=p.max?v:null;};
    let previous:number|null=null,flatCount=0;
    for(let t=time(p.windowStart);t<time(p.windowEnd);t+=step){
      const timestamp=iso(t),rows=groups.get(timestamp)||[],rs=bySlot.get(timestamp)||[];
      const approved=rs.findLast(r=>r.status==='APPROVED'),pending=rs.findLast(r=>r.status==='PENDING');
      const issues:Issue[]=[];
      const issue=(rule:string,severity:Issue['severity'],detail:string,correctable=false)=>issues.push({id:hash(p.id,timestamp,rule),pointId:p.id,timestamp,rule,severity,detail,status:correctable&&approved?'RESOLVED':correctable&&pending?'PENDING':'OPEN'});
      let observedValue:number|null=null;
      if(!rows.length)issue('MISSING','critical','Expected interval has no source reading',true);
      if(rows.length>1)issue('DUPLICATE','critical',rows.length+' distinct source events share the interval',true);
      if(rows.length===1){const r=rows[0];observedValue=r.value*p.multiplier;if(r.unit!==p.unit)issue('UNIT','critical','Expected '+p.unit+'; received '+r.unit,true);if(!Number.isFinite(observedValue)||observedValue<p.min||observedValue>p.max)issue('RANGE','critical','Normalized value outside '+p.min+'–'+p.max+' '+p.unit,true);}
      if(rows.some(r=>time(r.receivedAt)-t>policy.lateMinutes*60000))issue('LATE','warning','Received after '+policy.lateMinutes+' minutes');
      const clean=cleanValue(rows),{spikeDelta,flatlineIntervals}=policy.settings;
      if(clean!==null&&previous!==null&&spikeDelta!==null&&Math.abs(clean-previous)>spikeDelta)issue('SPIKE','warning','Absolute change exceeds '+spikeDelta+' '+p.unit);
      flatCount=clean===null?0:clean===previous?flatCount+1:1;
      if(flatlineIntervals!==null&&flatCount>=flatlineIntervals)issue('FLATLINE','warning','Unchanged for '+flatCount+' consecutive valid original intervals');
      previous=clean;
      // A revision is applicable only to the exact immutable raw evidence set reviewed.
      const evidence=rows.map(r=>r.rawId).sort();
      const neighborEvidence=[...(groups.get(iso(t-step))||[]),...(groups.get(iso(t+step))||[])].map(r=>r.rawId).sort();
      let currentApproval:Revision|undefined;
      if(approved&&JSON.stringify(approved.evidence)===JSON.stringify(evidence)){
        let matches=true;
        if(approved.estimateWitness){try{const calc=estimate(p,timestamp,approved.method as EstimateMethod,groups,bySlot);matches=JSON.stringify(calc.witness)===JSON.stringify(approved.estimateWitness)&&calc.value===approved.value;}catch{matches=false;}}
        else if(approved.method==='LINEAR_INTERPOLATION')matches=JSON.stringify(approved.interpolationInputs)===JSON.stringify(neighborEvidence);
        if(approved.method==='SELECT_RAW'){const chosen=rows.find(r=>r.rawId===approved.selectedRawId);matches=!!chosen&&originalValue(p,[chosen])===approved.value;}
        if(rows.length>1&&approved.method!=='SELECT_RAW')matches=false;
        if(matches)currentApproval=approved;
      }
      if(approved&&!currentApproval){for(const i of issues)if(i.status==='RESOLVED')i.status=pending?'PENDING':'OPEN';issue('EVIDENCE_CHANGED','critical','Raw or estimate evidence changed after approval; re-review required');if(pending)issues[issues.length-1].status='PENDING';}
      const blockers=issues.some(i=>i.severity==='critical'&&i.status!=='RESOLVED');
      const trustedValue=blockers?null:currentApproval?currentApproval.value:observedValue;
      const status:Slot['status']=trustedValue===null?(rows.length?'BLOCKED':'MISSING'):currentApproval?(rows.length?'CORRECTED':'ESTIMATED'):'VALID';
      out.push({policyVersion:policy.version,pointId:p.id,timestamp,raw:rows,observedValue,trustedValue,status,issues,revision:currentApproval||pending});
    }
    return out;
  }
  propose(c:Context,pointId:string,timestamp:string,reason:string,manualValue?:number):Revision{
    return this.proposeResolution(c,pointId,timestamp,{method:manualValue===undefined?'LINEAR_INTERPOLATION':'MANUAL',reason,manualValue});
  }
  private evidenceGroups(c:Context,pointId:string){
    const raw=this.raw(c,pointId),rs=this.records<Revision>('SELECT data FROM revisions WHERE tenant=? AND point_id=? ORDER BY rowid',c.tenantId,pointId);
    const groups=new Map<string,Raw[]>(),reviews=new Map<string,Revision[]>();
    for(const r of raw){const rows=groups.get(r.timestamp)||[];rows.push(r);groups.set(r.timestamp,rows);}
    for(const r of rs){const rows=reviews.get(r.timestamp)||[];rows.push(r);reviews.set(r.timestamp,rows);}
    return {groups,reviews};
  }
  proposeResolution(c:Context,pointId:string,timestamp:string,request:ResolutionRequest):Revision{
    this.write(c,'operator');require(request&&typeof request==='object','Resolution request required');const reason=str(request.reason,'Reason',500),method=request.method;require(methods.includes(method),'Unsupported resolution method');
    return this.txn(()=>{
      const p=this.point(c,pointId),slots=this.slots(c,pointId),slot=slots.find(s=>s.timestamp===timestamp);
      require(slot&&slot.issues.some(i=>i.severity==='critical'&&i.status==='OPEN'),'No eligible open exception');
      const {groups,reviews}=this.evidenceGroups(c,pointId),history=reviews.get(timestamp)||[],previous=history.findLast(r=>r.status==='APPROVED');
      require(!history.some(r=>r.status==='PENDING'),'Reject or decide the existing pending revision before proposing another');
      require(!slot.revision,'A current approved revision already exists');
      let value:number,interpolationInputs:string[]=[],estimateWitness:Witness[]|undefined,selectedRawId:string|undefined;
      if(method==='SELECT_RAW'){
        selectedRawId=str(request.selectedRawId,'Selected original reading ID');const chosen=slot.raw.find(r=>r.rawId===selectedRawId);
        require(chosen,'Selected original reading is not part of this interval');
        const normalized=originalValue(p,[chosen]);require(normalized!==null,'Selected original reading fails unit or range validation');value=normalized;
      }else if(method==='MANUAL'){
        require(slot.raw.length<=1,'Duplicate readings require explicit selection of a valid original');value=finite(request.manualValue);
      }else{
        require(estimators.includes(method),'Unsupported estimation method');require(slot.raw.length===0,'Estimation only for missing intervals; select a valid original or enter a correction');
        const computed=estimate(p,timestamp,method as EstimateMethod,groups,reviews);value=computed.value;interpolationInputs=computed.inputIds;estimateWitness=computed.witness;
      }
      require(Number.isFinite(value)&&value>=p.min&&value<=p.max,'Proposed normalized value outside configured range');
      const r:Revision={id:randomUUID(),pointId,timestamp,value,method,reason,evidence:slot.raw.map(r=>r.rawId).sort(),interpolationInputs,estimateWitness,selectedRawId,supersedes:previous?.id,createdBy:c.actorId,createdAt:now(),policyVersion:slot.policyVersion,status:'PENDING'};
      this.db.prepare('INSERT INTO revisions VALUES (?,?,?,?,?)').run(c.tenantId,r.id,r.pointId,r.timestamp,JSON.stringify(r));this.audit(c,'REVISION_PROPOSED',r.id,r);return r;
    });
  }
  decide(c:Context,id:string,approve:boolean,reason:string):Revision{
    this.write(c,'reviewer');reason=str(reason,'Decision reason',500);require(typeof approve==='boolean','Explicit approval decision required');
    return this.txn(()=>{const r=this.records<Revision>('SELECT data FROM revisions WHERE tenant=? AND id=?',c.tenantId,id)[0];if(!r)throw new DomainError('Revision not found',404);
      require(r.status==='PENDING','Revision already decided');require(r.createdBy!==c.actorId,'Proposer cannot review own revision');
      const p=this.point(c,r.pointId),slots=this.slots(c,r.pointId),index=slots.findIndex(s=>s.timestamp===r.timestamp),slot=slots[index];
      if(approve){
        require(JSON.stringify(r.evidence)===JSON.stringify(slot.raw.map(x=>x.rawId).sort()),'Raw evidence changed; reject and re-investigate');
        const {groups,reviews}=this.evidenceGroups(c,r.pointId),previous=(reviews.get(r.timestamp)||[]).findLast(x=>x.status==='APPROVED');
        require(previous?.id===r.supersedes,'Prior approval changed; reject and re-investigate');
        if(r.method==='SELECT_RAW'){const chosen=slot.raw.find(x=>x.rawId===r.selectedRawId);require(chosen&&originalValue(p,[chosen])===r.value,'Selected original reading no longer valid');}
        else {require(slot.raw.length<=1,'Duplicate readings require explicit selection');
          if(r.estimateWitness){let computed;try{computed=estimate(p,r.timestamp,r.method as EstimateMethod,groups,reviews);}catch{throw new DomainError('Interpolation input evidence changed or no longer eligible; reject and re-investigate');}
            require(JSON.stringify(computed.witness)===JSON.stringify(r.estimateWitness)&&computed.value===r.value,'Interpolation input evidence changed; reject and re-investigate');}
          else if(r.method==='LINEAR_INTERPOLATION'){const prev=slots[index-1],next=slots[index+1];require(prev?.status==='VALID'&&next?.status==='VALID'&&JSON.stringify(r.interpolationInputs)===JSON.stringify([...prev.raw,...next.raw].map(x=>x.rawId).sort()),'Interpolation input evidence changed; reject and re-investigate');}
          else require(r.method==='MANUAL','Unsupported legacy revision method');
        }
        require(Number.isFinite(r.value)&&r.value>=p.min&&r.value<=p.max,'Proposed normalized value outside configured range');
      }
      const updated:Revision={...r,status:approve?'APPROVED':'REJECTED',decidedBy:c.actorId,decidedAt:now(),decisionReason:reason};this.db.prepare('UPDATE revisions SET data=? WHERE tenant=? AND id=?').run(JSON.stringify(updated),c.tenantId,id);this.audit(c,approve?'REVISION_APPROVED':'REVISION_REJECTED',id,updated);return updated;});
  }
  summary(c:Context){
    const points=this.points(c),slots=points.flatMap(p=>this.slots(c,p.id)),issues=slots.flatMap(s=>s.issues);
    const count=slots.length,observed=slots.filter(s=>s.raw.length>0).length,unique=slots.filter(s=>s.raw.length===1).length,valid=slots.filter(s=>originalValue(points.find(p=>p.id===s.pointId)!,s.raw)!==null).length,onTime=slots.filter(s=>s.raw.length>0&&!s.issues.some(i=>i.rule==='LATE')).length,trusted=slots.filter(s=>s.trustedValue!==null).length;
    // Observed data quality never improves just because an estimate was approved.
    const metrics={completeness:ratio(observed,count),validity:ratio(valid,observed),uniqueness:ratio(unique,observed),timeliness:ratio(onTime,observed),trustedCoverage:ratio(trusted,count)};
    const score=count&&observed?Number(((metrics.completeness!*0.35)+(metrics.validity!*0.35)+(metrics.timeliness!*0.15)+(metrics.uniqueness!*0.15)).toFixed(1)):null;
    return {pointCount:points.length,expected:count,observed,trusted,missing:count-observed,open:issues.filter(i=>i.status==='OPEN').length,pending:issues.filter(i=>i.status==='PENDING').length,score,metrics,sites:[...new Set(points.map(p=>p.site))].map(site=>{const ids=points.filter(p=>p.site===site).map(p=>p.id),ss=slots.filter(s=>ids.includes(s.pointId));return {site,points:ids.length,coverage:ratio(ss.filter(s=>s.trustedValue!==null).length,ss.length),exceptions:ss.flatMap(s=>s.issues).filter(i=>i.status==='OPEN').length};}),issues,slots};
  }
  trusted(c:Context){return this.points(c).flatMap(p=>this.slots(c,p.id).filter(s=>s.trustedValue!==null).map(s=>({pointId:p.id,timestamp:s.timestamp,value:s.trustedValue,unit:p.unit,status:s.status,rawIds:s.raw.map(r=>r.rawId).sort(),selectedRawId:s.revision?.status==='APPROVED'?s.revision.selectedRawId||null:null,estimateWitness:s.revision?.status==='APPROVED'?s.revision.estimateWitness||null:null,revisionId:s.revision?.status==='APPROVED'?s.revision.id:null,ruleVersion:s.policyVersion})));}
}

export const operator:Context={tenantId:'demo-maverick',actorId:'demo-operator',role:'operator'};
export const reviewer:Context={tenantId:'demo-maverick',actorId:'demo-reviewer',role:'reviewer'};
export function seed(edmq:Edmq,c=operator){
  if(edmq.points(c).length)return;
  const start='2026-12-25T08:00:00.000Z',end='2026-12-25T14:00:00.000Z';
  const configs=[['OTT-MTR-001','Ottawa Campus','Building A','Main grid meter','Modbus TCP'],['TOR-MTR-014','Toronto Office','Building B','Main grid meter','CSV import'],['SOL-INV-023','Solar Farm A','Inverter 23','Solar generation','MQTT profile']];
  for(const [id,site,asset,name,source] of configs)edmq.register(c,{id,site,asset,name,source,unit:'kWh',intervalMinutes:15,min:0,max:250,multiplier:1,windowStart:start,windowEnd:end});
  const readings:RawInput[]=[];
  for(let p=0;p<configs.length;p++)for(let i=0;i<24;i++){
    if((p===0&&i===6)||(p===1&&i===10)||(p===2&&i===18))continue;
    const timestamp=iso(Date.parse(start)+i*900000);const eventId=configs[p][0]+'-'+i;
    const v=Number((38+p*15+12*Math.sin(i/4)+i/3).toFixed(2));
    readings.push({eventId,pointId:configs[p][0],timestamp,receivedAt:iso(Date.parse(timestamp)+(p===1&&i===4?1800000:60000)),value:p===2&&i===8?900:v,unit:p===1&&i===15?'Wh':'kWh'});
    if(p===0&&i===13)readings.push({...readings.at(-1)!,eventId:eventId+'-duplicate'});
  }
  edmq.ingest(c,readings);
  for(const [id] of configs)edmq.calculations.classify(c,{pointId:id,kind:'interval-energy',reason:'Synthetic fixture: normalized energy consumed or generated during each 15-minute interval, not a cumulative register.'},0);
  edmq.calculations.saveVirtual(c,{id:'DEMO-PORTFOLIO',name:'Synthetic portfolio energy total',purpose:'TOTAL',unit:'kWh',reason:'Demonstrate arithmetic sum across synthetic sites only; not an energy balance or utility billing scope.',terms:configs.map(([id])=>({ref:{kind:'point',id,version:1},coefficient:1}))},0);
  edmq.saveSource(c,{id:'DEMO-CSV',name:'Demo historical meter export',protocol:'CSV',columns:{eventId:'event_id',tag:'tag',timestamp:'timestamp',receivedAt:'received_at',value:'value',unit:'unit'},mappings:configs.map(x=>({tag:x[0],pointId:x[0]}))},0);
}
