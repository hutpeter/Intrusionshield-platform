import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';

export type Context = { tenantId: string; actorId: string; role: 'operator' | 'reviewer' };
export type Point = { id: string; site: string; asset: string; name: string; source: string; unit: string; intervalMinutes: number; min: number; max: number; multiplier: number; windowStart: string; windowEnd: string };
export type RawInput = { eventId: string; pointId: string; timestamp: string; receivedAt: string; value: number; unit: string };
type Raw = RawInput & { rawId: string };
type Revision = { id: string; pointId: string; timestamp: string; value: number; method: string; reason: string; evidence: string[]; interpolationInputs: string[]; createdBy: string; createdAt: string; status: 'PENDING'|'APPROVED'|'REJECTED'; decidedBy?: string; decidedAt?: string; decisionReason?: string };
type Issue = { id: string; pointId: string; timestamp: string; rule: string; severity: 'critical'|'warning'; detail: string; status: 'OPEN'|'PENDING'|'RESOLVED' };
type Slot = { pointId: string; timestamp: string; raw: Raw[]; observedValue: number|null; trustedValue: number|null; status: 'VALID'|'BLOCKED'|'MISSING'|'ESTIMATED'|'CORRECTED'; issues: Issue[]; revision?: Revision };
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
      CREATE TABLE IF NOT EXISTS audit(tenant TEXT NOT NULL,id TEXT NOT NULL,ts TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(tenant,id));
      CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT,'audit immutable'); END;
      CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT,'audit immutable'); END;`);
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
    return this.txn(()=>{require(!this.records('SELECT data FROM points WHERE tenant=? AND id=?',c.tenantId,n.id).length,'Point already exists');this.db.prepare('INSERT INTO points VALUES (?,?,?)').run(c.tenantId,n.id,JSON.stringify(n));this.audit(c,'POINT_REGISTERED',n.id,n);return n;});
  }
  ingest(c:Context,inputs:RawInput[]):{inserted:number;replayed:number}{
    this.write(c,'operator');require(Array.isArray(inputs)&&inputs.length>0&&inputs.length<=5000,'Batch must contain 1–5,000 readings');
    return this.txn(()=>{let inserted=0,replayed=0;
      for(const input of inputs){
        require(input && typeof input==='object' && !Array.isArray(input),'Reading object required');
        const v:RawInput={eventId:str(input.eventId,'Event ID'),pointId:str(input.pointId,'Point ID'),timestamp:input.timestamp,receivedAt:input.receivedAt,value:finite(input.value),unit:str(input.unit,'Unit')};
        const p=this.point(c,v.pointId),ts=time(v.timestamp),received=time(v.receivedAt);
        require(received>=ts,'Receipt time cannot precede measurement');
        require(ts>=time(p.windowStart)&&ts<time(p.windowEnd)&&(ts-time(p.windowStart))%(p.intervalMinutes*60000)===0,'Reading is outside the registered window or cadence');
        const existing=this.records<Raw>('SELECT data FROM raw_readings WHERE tenant=? AND event_id=?',c.tenantId,v.eventId)[0];
        if(existing){const {rawId,...old}=existing;require(JSON.stringify(old)===JSON.stringify(v),'Event ID reused with different payload');replayed++;continue;}
        const r:Raw={...v,rawId:randomUUID()};this.db.prepare('INSERT INTO raw_readings VALUES (?,?,?,?,?,?)').run(c.tenantId,r.rawId,r.eventId,r.pointId,r.timestamp,JSON.stringify(r));inserted++;
      }
      if(inserted)this.audit(c,'INGEST_BATCH','readings',{inserted,replayed});return {inserted,replayed};
    });
  }
  raw(c:Context,pointId?:string):Raw[]{this.scope(c);if(pointId){this.point(c,pointId);return this.records('SELECT data FROM raw_readings WHERE tenant=? AND point_id=? ORDER BY ts,id',c.tenantId,pointId);}return this.records('SELECT data FROM raw_readings WHERE tenant=? ORDER BY ts,id',c.tenantId);}
  revisions(c:Context):Revision[]{this.scope(c);return this.records('SELECT data FROM revisions WHERE tenant=? ORDER BY ts,id',c.tenantId);}
  auditTrail(c:Context){this.scope(c);return this.records('SELECT data FROM audit WHERE tenant=? ORDER BY ts DESC,rowid DESC',c.tenantId);}
  slots(c:Context,pointId:string):Slot[]{
    const p=this.point(c,pointId),raw=this.raw(c,p.id),revs=this.records<Revision>('SELECT data FROM revisions WHERE tenant=? AND point_id=? ORDER BY rowid',c.tenantId,p.id);
    const groups=new Map<string,Raw[]>(),bySlot=new Map<string,Revision[]>();
    for(const r of raw){const g=groups.get(r.timestamp)||[];g.push(r);groups.set(r.timestamp,g);}
    for(const r of revs){const g=bySlot.get(r.timestamp)||[];g.push(r);bySlot.set(r.timestamp,g);}
    const out:Slot[]=[];const step=p.intervalMinutes*60000;
    for(let t=time(p.windowStart);t<time(p.windowEnd);t+=step){
      const timestamp=iso(t),rows=groups.get(timestamp)||[],rs=bySlot.get(timestamp)||[];
      const approved=rs.find(r=>r.status==='APPROVED'),pending=rs.find(r=>r.status==='PENDING');
      const issues:Issue[]=[];
      const issue=(rule:string,severity:Issue['severity'],detail:string,correctable=false)=>issues.push({id:hash(p.id,timestamp,rule),pointId:p.id,timestamp,rule,severity,detail,status:correctable&&approved?'RESOLVED':correctable&&pending?'PENDING':'OPEN'});
      let observedValue:number|null=null;
      if(!rows.length)issue('MISSING','critical','Expected interval has no source reading',true);
      if(rows.length>1)issue('DUPLICATE','critical',rows.length+' distinct source events share the interval');
      if(rows.length===1){const r=rows[0];observedValue=r.value*p.multiplier;if(r.unit!==p.unit)issue('UNIT','critical','Expected '+p.unit+'; received '+r.unit,true);if(!Number.isFinite(observedValue)||observedValue<p.min||observedValue>p.max)issue('RANGE','critical','Normalized value outside '+p.min+'–'+p.max+' '+p.unit,true);}
      if(rows.some(r=>time(r.receivedAt)-t>step))issue('LATE','warning','Received after one expected interval');
      // A revision is applicable only to the exact immutable raw evidence set reviewed.
      const evidence=rows.map(r=>r.rawId).sort();
      const neighborEvidence=[...(groups.get(iso(t-step))||[]),...(groups.get(iso(t+step))||[])].map(r=>r.rawId).sort();
      const currentApproval=approved&&JSON.stringify(approved.evidence)===JSON.stringify(evidence)&&(approved.method!=='LINEAR_INTERPOLATION'||JSON.stringify(approved.interpolationInputs)===JSON.stringify(neighborEvidence))?approved:undefined;
      if(approved&&!currentApproval){for(const i of issues)if(i.status==='RESOLVED')i.status='OPEN';issue('EVIDENCE_CHANGED','critical','Raw evidence arrived after approval; revision is stale');}
      const blockers=issues.some(i=>i.severity==='critical'&&i.status!=='RESOLVED');
      const trustedValue=blockers?null:currentApproval?currentApproval.value:observedValue;
      const status:Slot['status']=trustedValue===null?(rows.length?'BLOCKED':'MISSING'):currentApproval?(rows.length?'CORRECTED':'ESTIMATED'):'VALID';
      out.push({pointId:p.id,timestamp,raw:rows,observedValue,trustedValue,status,issues,revision:currentApproval||pending});
    }
    return out;
  }
  propose(c:Context,pointId:string,timestamp:string,reason:string,manualValue?:number):Revision{
    this.write(c,'operator');reason=str(reason,'Reason',500);
    return this.txn(()=>{
      const p=this.point(c,pointId),slots=this.slots(c,pointId),idx=slots.findIndex(s=>s.timestamp===timestamp),slot=slots[idx];
      require(slot&&slot.issues.some(i=>i.severity==='critical'&&i.status==='OPEN'),'No eligible open exception');
      require(slot.raw.length<=1&&!slot.issues.some(i=>i.rule==='DUPLICATE'||i.rule==='EVIDENCE_CHANGED'),'Duplicate or stale evidence requires investigation');
      require(!slot.revision,'A revision already exists for this slot');
      let value:number,method:string,interpolationInputs:string[]=[];
      if(manualValue!==undefined){value=finite(manualValue);method='MANUAL';}
      else {require(slot.raw.length===0,'Interpolation only for missing intervals; enter corrected value');const prev=slots[idx-1],next=slots[idx+1];require(prev?.status==='VALID'&&next?.status==='VALID'&&prev.trustedValue!==null&&next.trustedValue!==null,'Interpolation requires valid immediate neighbors');value=(prev.trustedValue+next.trustedValue)/2;method='LINEAR_INTERPOLATION';interpolationInputs=[...prev.raw,...next.raw].map(r=>r.rawId).sort();}
      require(Number.isFinite(value)&&value>=p.min&&value<=p.max,'Proposed normalized value outside configured range');
      const r:Revision={id:randomUUID(),pointId,timestamp,value,method,reason,evidence:slot.raw.map(r=>r.rawId).sort(),interpolationInputs,createdBy:c.actorId,createdAt:now(),status:'PENDING'};
      this.db.prepare('INSERT INTO revisions VALUES (?,?,?,?,?)').run(c.tenantId,r.id,r.pointId,r.timestamp,JSON.stringify(r));this.audit(c,'REVISION_PROPOSED',r.id,r);return r;
    });
  }
  decide(c:Context,id:string,approve:boolean,reason:string):Revision{
    this.write(c,'reviewer');reason=str(reason,'Decision reason',500);require(typeof approve==='boolean','Explicit approval decision required');
    return this.txn(()=>{const r=this.records<Revision>('SELECT data FROM revisions WHERE tenant=? AND id=?',c.tenantId,id)[0];if(!r)throw new DomainError('Revision not found',404);
      require(r.status==='PENDING','Revision already decided');require(r.createdBy!==c.actorId,'Proposer cannot review own revision');
      const slots=this.slots(c,r.pointId),index=slots.findIndex(s=>s.timestamp===r.timestamp),slot=slots[index];
      if(approve){require(JSON.stringify(r.evidence)===JSON.stringify(slot.raw.map(x=>x.rawId).sort())&&slot.raw.length<=1,'Raw evidence changed; reject and re-investigate');if(r.method==='LINEAR_INTERPOLATION'){const prev=slots[index-1],next=slots[index+1];require(prev?.status==='VALID'&&next?.status==='VALID'&&JSON.stringify(r.interpolationInputs)===JSON.stringify([...prev.raw,...next.raw].map(x=>x.rawId).sort()),'Interpolation input evidence changed; reject and re-investigate');}}
      const updated:Revision={...r,status:approve?'APPROVED':'REJECTED',decidedBy:c.actorId,decidedAt:now(),decisionReason:reason};this.db.prepare('UPDATE revisions SET data=? WHERE tenant=? AND id=?').run(JSON.stringify(updated),c.tenantId,id);this.audit(c,approve?'REVISION_APPROVED':'REVISION_REJECTED',id,updated);return updated;});
  }
  summary(c:Context){
    const points=this.points(c),slots=points.flatMap(p=>this.slots(c,p.id)),issues=slots.flatMap(s=>s.issues);
    const count=slots.length,observed=slots.filter(s=>s.raw.length>0).length,unique=slots.filter(s=>s.raw.length===1).length,valid=slots.filter(s=>s.status==='VALID').length,onTime=slots.filter(s=>s.raw.length>0&&!s.issues.some(i=>i.rule==='LATE')).length,trusted=slots.filter(s=>s.trustedValue!==null).length;
    // Observed data quality never improves just because an estimate was approved.
    const metrics={completeness:ratio(observed,count),validity:ratio(valid,observed),uniqueness:ratio(unique,observed),timeliness:ratio(onTime,observed),trustedCoverage:ratio(trusted,count)};
    const score=count&&observed?Number(((metrics.completeness!*0.35)+(metrics.validity!*0.35)+(metrics.timeliness!*0.15)+(metrics.uniqueness!*0.15)).toFixed(1)):null;
    return {pointCount:points.length,expected:count,observed,trusted,missing:count-observed,open:issues.filter(i=>i.status==='OPEN').length,pending:issues.filter(i=>i.status==='PENDING').length,score,metrics,sites:[...new Set(points.map(p=>p.site))].map(site=>{const ids=points.filter(p=>p.site===site).map(p=>p.id),ss=slots.filter(s=>ids.includes(s.pointId));return {site,points:ids.length,coverage:ratio(ss.filter(s=>s.trustedValue!==null).length,ss.length),exceptions:ss.flatMap(s=>s.issues).filter(i=>i.status==='OPEN').length};}),issues,slots};
  }
  trusted(c:Context){return this.points(c).flatMap(p=>this.slots(c,p.id).filter(s=>s.trustedValue!==null).map(s=>({pointId:p.id,timestamp:s.timestamp,value:s.trustedValue,unit:p.unit,status:s.status,rawIds:s.raw.map(r=>r.rawId),revisionId:s.revision?.status==='APPROVED'?s.revision.id:null,ruleVersion:'EDMQ-MVP-1'})));}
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
}
