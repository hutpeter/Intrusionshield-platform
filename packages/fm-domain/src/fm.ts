import { DatabaseSync } from 'node:sqlite';
import { randomUUID, createHash } from 'node:crypto';
import { businessDeadline, calendarInput, type BusinessCalendar } from './business-calendar.ts';
import { csvRows } from './csv.ts';
import { day, addDays, localDay, endOfLocalDay, matches, type Frequency } from './calendar.ts';

export type Role = 'ADMIN' | 'DISPATCHER' | 'TECHNICIAN' | 'SUPERVISOR' | 'REQUESTER' | 'AUDITOR';
export type Context = Readonly<{ tenantId: string; actorId: string; role: Role; sites: readonly string[] | '*' }>;
type Row = Record<string, any>;
export type AssigneeAuthorizer = (tenantId:string, siteId:string, actorId:string)=>boolean;
type Kind = 'SITE' | 'BUILDING' | 'FLOOR' | 'SPACE';
type Status = 'ASSIGNED' | 'IN_PROGRESS' | 'ON_HOLD' | 'COMPLETED' | 'CLOSED' | 'CANCELED';
type Priority = 'P1' | 'P2' | 'P3' | 'P4';
type Transition = 'START' | 'HOLD' | 'RESUME' | 'COMPLETE' | 'RETURN' | 'CLOSE' | 'CANCEL' | 'REOPEN';
const roles: Role[]=['ADMIN','DISPATCHER','TECHNICIAN','SUPERVISOR','REQUESTER','AUDITOR'];
const parents: Record<Kind,Kind|null>={SITE:null,BUILDING:'SITE',FLOOR:'BUILDING',SPACE:'FLOOR'};
export class FMError extends Error { readonly code:string; constructor(code:string,message:string){super(message);this.code=code;} }
function requireThat(condition:unknown,code:string,message:string):asserts condition {
  if(!condition) throw new FMError(code,message);
}
function field(value:unknown,label:string,max=200):string{
  requireThat(typeof value==='string' && value.trim().length>0 && value.trim().length<=max,'VALIDATION',label+' required or too long');
  return value.trim();
}
function member<T extends string>(value:unknown, values:readonly T[],label:string):T {
  requireThat(typeof value==='string' && values.includes(value as T),'VALIDATION','Invalid '+label);return value as T;
}
const next: Record<Status,Partial<Record<Transition,Status>>>={
  ASSIGNED:{START:'IN_PROGRESS',CANCEL:'CANCELED'},
  IN_PROGRESS:{HOLD:'ON_HOLD',COMPLETE:'COMPLETED',CANCEL:'CANCELED'},
  ON_HOLD:{RESUME:'IN_PROGRESS',CANCEL:'CANCELED'},
  COMPLETED:{RETURN:'IN_PROGRESS',CLOSE:'CLOSED',CANCEL:'CANCELED'},
  CLOSED:{REOPEN:'ASSIGNED'},CANCELED:{}
};
// Local demonstration adapter. Context is trusted service input; never derive it from an HTTP body.
export class Facilities {
  private db:DatabaseSync;
  private readonly clock:()=>Date;
  private readonly canAssign:AssigneeAuthorizer;
  constructor(path=':memory:',clock:()=>Date=()=>new Date(),canAssign:AssigneeAuthorizer=()=>false){
    this.clock=clock; this.canAssign=canAssign;
    this.db=new DatabaseSync(path);
    this.db.exec(`
      PRAGMA foreign_keys=ON;
      PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS locations(
        tenant TEXT NOT NULL,id TEXT NOT NULL,site TEXT NOT NULL,parent TEXT,kind TEXT NOT NULL,code TEXT NOT NULL,name TEXT NOT NULL,timezone TEXT,
        PRIMARY KEY(tenant,id), UNIQUE(tenant,code), FOREIGN KEY(tenant,parent) REFERENCES locations(tenant,id)
      );
      CREATE TABLE IF NOT EXISTS assets(
        tenant TEXT NOT NULL,id TEXT NOT NULL,site TEXT NOT NULL,location TEXT NOT NULL,tag TEXT NOT NULL,name TEXT NOT NULL,category TEXT NOT NULL,status TEXT NOT NULL,
        manufacturer TEXT,model TEXT,serial TEXT,condition INTEGER,version INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY(tenant,id),UNIQUE(tenant,tag),FOREIGN KEY(tenant,location) REFERENCES locations(tenant,id)
      );
      CREATE TABLE IF NOT EXISTS requests(
        tenant TEXT NOT NULL,id TEXT NOT NULL,site TEXT NOT NULL,location TEXT NOT NULL,asset TEXT,requester TEXT NOT NULL,description TEXT NOT NULL,
        created TEXT NOT NULL,status TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(tenant,id),
        FOREIGN KEY(tenant,location) REFERENCES locations(tenant,id),FOREIGN KEY(tenant,asset) REFERENCES assets(tenant,id)
      );
      CREATE TABLE IF NOT EXISTS work(
        tenant TEXT NOT NULL,id TEXT NOT NULL,site TEXT NOT NULL,request TEXT NOT NULL,location TEXT NOT NULL,asset TEXT,assignee TEXT NOT NULL,
        priority TEXT NOT NULL,status TEXT NOT NULL,created TEXT NOT NULL, due TEXT NOT NULL,completed_by TEXT,completed_at TEXT, closed_at TEXT,version INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY(tenant,id),UNIQUE(tenant,request),FOREIGN KEY(tenant,request) REFERENCES requests(tenant,id),
        FOREIGN KEY(tenant,location) REFERENCES locations(tenant,id),FOREIGN KEY(tenant,asset) REFERENCES assets(tenant,id)
      );
      CREATE TABLE IF NOT EXISTS audit(
        seq INTEGER PRIMARY KEY AUTOINCREMENT,tenant TEXT NOT NULL,site TEXT NOT NULL,actor TEXT NOT NULL,record TEXT NOT NULL,action TEXT NOT NULL,at TEXT NOT NULL,details TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS pm_plans(
        tenant TEXT NOT NULL,id TEXT NOT NULL,site TEXT NOT NULL,location TEXT NOT NULL,asset TEXT,name TEXT NOT NULL,created TEXT NOT NULL,
        PRIMARY KEY(tenant,id), FOREIGN KEY(tenant,location) REFERENCES locations(tenant,id), FOREIGN KEY(tenant,asset) REFERENCES assets(tenant,id)
      );
      CREATE TABLE IF NOT EXISTS pm_versions(
        tenant TEXT NOT NULL,plan TEXT NOT NULL,version INTEGER NOT NULL,effective TEXT NOT NULL,anchor TEXT NOT NULL,frequency TEXT NOT NULL,interval_n INTEGER NOT NULL,
        assignee TEXT NOT NULL,priority TEXT NOT NULL,checklist TEXT NOT NULL,active INTEGER NOT NULL,reason TEXT NOT NULL,
        PRIMARY KEY(tenant,plan,version), FOREIGN KEY(tenant,plan) REFERENCES pm_plans(tenant,id)
      );
      CREATE TABLE IF NOT EXISTS pm_occurrences(
        tenant TEXT NOT NULL,plan TEXT NOT NULL,day TEXT NOT NULL,version INTEGER NOT NULL,work TEXT NOT NULL,request TEXT NOT NULL,
        PRIMARY KEY(tenant,plan,day), UNIQUE(tenant,work), UNIQUE(tenant,request),FOREIGN KEY(tenant,plan,version) REFERENCES pm_versions(tenant,plan,version),
        FOREIGN KEY(tenant,work) REFERENCES work(tenant,id), FOREIGN KEY(tenant,request) REFERENCES requests(tenant,id)
      );
      CREATE TABLE IF NOT EXISTS checklist_results(
        tenant TEXT NOT NULL,work TEXT NOT NULL,item INTEGER NOT NULL,attempt INTEGER NOT NULL,result TEXT NOT NULL,note TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,
        PRIMARY KEY(tenant,work,item,attempt), FOREIGN KEY(tenant,work) REFERENCES work(tenant,id)
      );
      CREATE TABLE IF NOT EXISTS checklist_reset(tenant TEXT NOT NULL,work TEXT NOT NULL,item INTEGER NOT NULL,minimum_attempt INTEGER NOT NULL,PRIMARY KEY(tenant,work,item),FOREIGN KEY(tenant,work) REFERENCES work(tenant,id));
      CREATE TABLE IF NOT EXISTS inspection_followups(
        tenant TEXT NOT NULL,work TEXT NOT NULL,item INTEGER NOT NULL,attempt INTEGER NOT NULL,request TEXT NOT NULL,
        PRIMARY KEY(tenant,work,item,attempt), FOREIGN KEY(tenant,work,item,attempt) REFERENCES checklist_results(tenant,work,item,attempt),
        FOREIGN KEY(tenant,request) REFERENCES requests(tenant,id)
      );
      CREATE TABLE IF NOT EXISTS work_costs(
        tenant TEXT NOT NULL,id TEXT NOT NULL,work TEXT NOT NULL,kind TEXT NOT NULL,description TEXT NOT NULL,minutes INTEGER,amount_minor INTEGER NOT NULL,currency TEXT NOT NULL,
        actor TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(tenant,id),FOREIGN KEY(tenant,work) REFERENCES work(tenant,id)
      );
      CREATE TABLE IF NOT EXISTS sla_policies(
        tenant TEXT NOT NULL,site TEXT NOT NULL,priority TEXT NOT NULL,version INTEGER NOT NULL,response_min INTEGER NOT NULL,resolution_min INTEGER NOT NULL,
        PRIMARY KEY(tenant,site,priority,version),FOREIGN KEY(tenant,site) REFERENCES locations(tenant,id)
      );
      CREATE TABLE IF NOT EXISTS work_sla(
        tenant TEXT NOT NULL,work TEXT NOT NULL,policy_version INTEGER,response_due TEXT NOT NULL,resolution_due TEXT NOT NULL,first_response TEXT NOT NULL,
        override_reason TEXT,PRIMARY KEY(tenant,work),FOREIGN KEY(tenant,work) REFERENCES work(tenant,id)
      );
      CREATE TABLE IF NOT EXISTS import_receipts(
        tenant TEXT NOT NULL,digest TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(tenant,digest)
      );
      CREATE TABLE IF NOT EXISTS pm_schedules(
        tenant TEXT NOT NULL,plan TEXT NOT NULL,site TEXT NOT NULL,start_day TEXT NOT NULL,through_day TEXT,
        horizon INTEGER NOT NULL,enabled INTEGER NOT NULL,version INTEGER NOT NULL DEFAULT 1,retry_at TEXT,
        PRIMARY KEY(tenant,plan),FOREIGN KEY(tenant,plan) REFERENCES pm_plans(tenant,id)
      );
      CREATE TABLE IF NOT EXISTS pm_schedule_runs(
        seq INTEGER PRIMARY KEY AUTOINCREMENT,tenant TEXT NOT NULL,site TEXT NOT NULL,plan TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,
        from_day TEXT NOT NULL,to_day TEXT NOT NULL,status TEXT NOT NULL,generated INTEGER NOT NULL,replayed INTEGER NOT NULL,error TEXT,
        FOREIGN KEY(tenant,plan) REFERENCES pm_plans(tenant,id)
      );
      CREATE TABLE IF NOT EXISTS spare_parts(
        tenant TEXT NOT NULL,id TEXT NOT NULL,site TEXT NOT NULL,sku TEXT NOT NULL,name TEXT NOT NULL,unit TEXT NOT NULL,
        on_hand INTEGER NOT NULL DEFAULT 0 CHECK(on_hand BETWEEN 0 AND 1000000000),
        reorder_level INTEGER NOT NULL CHECK(reorder_level BETWEEN 0 AND 1000000000),version INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY(tenant,id),UNIQUE(tenant,site,sku),FOREIGN KEY(tenant,site) REFERENCES locations(tenant,id)
      );
      CREATE TABLE IF NOT EXISTS stock_movements(
        seq INTEGER PRIMARY KEY AUTOINCREMENT,tenant TEXT NOT NULL,id TEXT NOT NULL,site TEXT NOT NULL,part TEXT NOT NULL,work TEXT,
        kind TEXT NOT NULL CHECK(kind IN('RECEIPT','ISSUE','RETURN')),quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 1000000000),
        issue_id TEXT,balance_after INTEGER NOT NULL CHECK(balance_after BETWEEN 0 AND 1000000000),
        reason TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,
        UNIQUE(tenant,id),FOREIGN KEY(tenant,part) REFERENCES spare_parts(tenant,id),
        FOREIGN KEY(tenant,work) REFERENCES work(tenant,id),FOREIGN KEY(tenant,issue_id) REFERENCES stock_movements(tenant,id),
        CHECK((kind='RECEIPT' AND work IS NULL AND issue_id IS NULL) OR (kind='ISSUE' AND work IS NOT NULL AND issue_id IS NULL)
        OR (kind='RETURN' AND work IS NOT NULL AND issue_id IS NOT NULL))
      );
      CREATE INDEX IF NOT EXISTS fm_stock_work ON stock_movements(tenant,work,seq);
      CREATE INDEX IF NOT EXISTS fm_stock_part ON stock_movements(tenant,part,seq);
      CREATE INDEX IF NOT EXISTS fm_stock_return ON stock_movements(tenant,issue_id);
      CREATE TRIGGER IF NOT EXISTS fm_stock_no_update BEFORE UPDATE ON stock_movements BEGIN SELECT RAISE(ABORT,'stock movement immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_stock_no_delete BEFORE DELETE ON stock_movements BEGIN SELECT RAISE(ABORT,'stock movement immutable'); END;
      CREATE TABLE IF NOT EXISTS fm_vendors(
        tenant TEXT NOT NULL,id TEXT NOT NULL,site TEXT NOT NULL,code TEXT NOT NULL,name TEXT NOT NULL,contact TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN('CONTRACTOR','SUPPLIER','BOTH')),active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)),version INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY(tenant,id),UNIQUE(tenant,site,code),FOREIGN KEY(tenant,site) REFERENCES locations(tenant,id)
      );
      CREATE TABLE IF NOT EXISTS fm_contracts(
        tenant TEXT NOT NULL,id TEXT NOT NULL,site TEXT NOT NULL,vendor TEXT NOT NULL,reference TEXT NOT NULL,title TEXT NOT NULL,scope TEXT NOT NULL,
        starts TEXT NOT NULL,ends TEXT NOT NULL,response_min INTEGER NOT NULL,resolution_min INTEGER NOT NULL,
        PRIMARY KEY(tenant,id),UNIQUE(tenant,site,reference),FOREIGN KEY(tenant,site) REFERENCES locations(tenant,id),
        FOREIGN KEY(tenant,vendor) REFERENCES fm_vendors(tenant,id),CHECK(starts<=ends AND response_min>0 AND resolution_min>=response_min)
      );
      CREATE TABLE IF NOT EXISTS fm_engagements(
        tenant TEXT NOT NULL,id TEXT NOT NULL,site TEXT NOT NULL,work TEXT NOT NULL,contract TEXT NOT NULL,
        opened TEXT NOT NULL,response_due TEXT NOT NULL,resolution_due TEXT NOT NULL,acknowledged TEXT,completed TEXT,status TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY(tenant,id),UNIQUE(tenant,work),FOREIGN KEY(tenant,work) REFERENCES work(tenant,id),
        FOREIGN KEY(tenant,contract) REFERENCES fm_contracts(tenant,id),
        CHECK(status IN('REFERRED','ACKNOWLEDGED','COMPLETED','CANCELED'))
      );
      CREATE TABLE IF NOT EXISTS fm_purchase_requests(
        tenant TEXT NOT NULL,id TEXT NOT NULL,site TEXT NOT NULL,part TEXT NOT NULL,vendor TEXT NOT NULL,
        quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 1000000000),received INTEGER NOT NULL DEFAULT 0 CHECK(received>=0 AND received<=quantity),
        unit_minor INTEGER NOT NULL CHECK(unit_minor>=0),currency TEXT NOT NULL,reason TEXT NOT NULL,created_by TEXT NOT NULL,created TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN('SUBMITTED','APPROVED','REJECTED','ORDERED','PART_RECEIVED','RECEIVED','CANCELED')),
        decision_by TEXT,decision_at TEXT,order_ref TEXT,version INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY(tenant,id),UNIQUE(tenant,site,order_ref),FOREIGN KEY(tenant,part) REFERENCES spare_parts(tenant,id),
        FOREIGN KEY(tenant,vendor) REFERENCES fm_vendors(tenant,id)
      );
      CREATE TABLE IF NOT EXISTS fm_purchase_receipts(
        tenant TEXT NOT NULL,id TEXT NOT NULL,purchase TEXT NOT NULL,reference TEXT NOT NULL,
        quantity INTEGER NOT NULL CHECK(quantity>0),movement TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,
        PRIMARY KEY(tenant,id),UNIQUE(tenant,purchase,reference),UNIQUE(tenant,movement),
        FOREIGN KEY(tenant,purchase) REFERENCES fm_purchase_requests(tenant,id),FOREIGN KEY(tenant,movement) REFERENCES stock_movements(tenant,id)
      );
      CREATE TRIGGER IF NOT EXISTS fm_contract_no_update BEFORE UPDATE ON fm_contracts BEGIN SELECT RAISE(ABORT,'contract terms immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_contract_no_delete BEFORE DELETE ON fm_contracts BEGIN SELECT RAISE(ABORT,'contract terms immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_purchase_receipt_no_update BEFORE UPDATE ON fm_purchase_receipts BEGIN SELECT RAISE(ABORT,'purchase receipt immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_purchase_receipt_no_delete BEFORE DELETE ON fm_purchase_receipts BEGIN SELECT RAISE(ABORT,'purchase receipt immutable'); END;
      CREATE INDEX IF NOT EXISTS fm_purchase_queue ON fm_purchase_requests(tenant,site,status);
      CREATE INDEX IF NOT EXISTS fm_engagement_status ON fm_engagements(tenant,site,status);
      CREATE TABLE IF NOT EXISTS fm_business_calendars(
        tenant TEXT NOT NULL,site TEXT NOT NULL,version INTEGER NOT NULL,definition TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,reason TEXT NOT NULL,
        PRIMARY KEY(tenant,site,version),FOREIGN KEY(tenant,site) REFERENCES locations(tenant,id)
      );
      CREATE TABLE IF NOT EXISTS fm_policy_calendar(
        tenant TEXT NOT NULL,site TEXT NOT NULL,priority TEXT NOT NULL,policy_version INTEGER NOT NULL,calendar_version INTEGER NOT NULL,
        PRIMARY KEY(tenant,site,priority,policy_version),FOREIGN KEY(tenant,site,priority,policy_version) REFERENCES sla_policies(tenant,site,priority,version),
        FOREIGN KEY(tenant,site,calendar_version) REFERENCES fm_business_calendars(tenant,site,version)
      );
      CREATE TABLE IF NOT EXISTS fm_contract_calendar(
        tenant TEXT NOT NULL,contract TEXT NOT NULL,site TEXT NOT NULL,calendar_version INTEGER NOT NULL,
        PRIMARY KEY(tenant,contract),FOREIGN KEY(tenant,contract) REFERENCES fm_contracts(tenant,id),
        FOREIGN KEY(tenant,site,calendar_version) REFERENCES fm_business_calendars(tenant,site,version)
      );
      CREATE TABLE IF NOT EXISTS fm_vendor_compliance(
        tenant TEXT NOT NULL,vendor TEXT NOT NULL,version INTEGER NOT NULL,insurance INTEGER NOT NULL CHECK(insurance IN(0,1)),certification INTEGER NOT NULL CHECK(certification IN(0,1)),
        actor TEXT NOT NULL,at TEXT NOT NULL,reason TEXT NOT NULL,
        PRIMARY KEY(tenant,vendor,version),FOREIGN KEY(tenant,vendor) REFERENCES fm_vendors(tenant,id)
      );
      CREATE TABLE IF NOT EXISTS fm_vendor_credentials(
        tenant TEXT NOT NULL,id TEXT NOT NULL,vendor TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN('INSURANCE','CERTIFICATION')),
        reference TEXT NOT NULL,issuer TEXT NOT NULL,starts TEXT NOT NULL,ends TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,
        PRIMARY KEY(tenant,id),UNIQUE(tenant,vendor,kind,reference),FOREIGN KEY(tenant,vendor) REFERENCES fm_vendors(tenant,id),CHECK(starts<=ends)
      );
      CREATE TABLE IF NOT EXISTS fm_credential_revocations(
        tenant TEXT NOT NULL,credential TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,reason TEXT NOT NULL,
        PRIMARY KEY(tenant,credential),FOREIGN KEY(tenant,credential) REFERENCES fm_vendor_credentials(tenant,id)
      );
      CREATE TRIGGER IF NOT EXISTS fm_calendar_no_update BEFORE UPDATE ON fm_business_calendars BEGIN SELECT RAISE(ABORT,'calendar versions immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_calendar_no_delete BEFORE DELETE ON fm_business_calendars BEGIN SELECT RAISE(ABORT,'calendar versions immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_policy_calendar_no_update BEFORE UPDATE ON fm_policy_calendar BEGIN SELECT RAISE(ABORT,'policy calendar immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_policy_calendar_no_delete BEFORE DELETE ON fm_policy_calendar BEGIN SELECT RAISE(ABORT,'policy calendar immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_contract_calendar_no_update BEFORE UPDATE ON fm_contract_calendar BEGIN SELECT RAISE(ABORT,'contract calendar immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_contract_calendar_no_delete BEFORE DELETE ON fm_contract_calendar BEGIN SELECT RAISE(ABORT,'contract calendar immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_compliance_no_update BEFORE UPDATE ON fm_vendor_compliance BEGIN SELECT RAISE(ABORT,'compliance policy immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_compliance_no_delete BEFORE DELETE ON fm_vendor_compliance BEGIN SELECT RAISE(ABORT,'compliance policy immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_credential_no_update BEFORE UPDATE ON fm_vendor_credentials BEGIN SELECT RAISE(ABORT,'credential immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_credential_no_delete BEFORE DELETE ON fm_vendor_credentials BEGIN SELECT RAISE(ABORT,'credential immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_revocation_no_update BEFORE UPDATE ON fm_credential_revocations BEGIN SELECT RAISE(ABORT,'revocation immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_revocation_no_delete BEFORE DELETE ON fm_credential_revocations BEGIN SELECT RAISE(ABORT,'revocation immutable'); END;
      CREATE TABLE IF NOT EXISTS work_evidence(
        tenant TEXT NOT NULL,id TEXT NOT NULL,work TEXT NOT NULL,filename TEXT NOT NULL,mime TEXT NOT NULL,bytes INTEGER NOT NULL,
        sha256 TEXT NOT NULL,description TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,content BLOB NOT NULL,
        PRIMARY KEY(tenant,id),FOREIGN KEY(tenant,work) REFERENCES work(tenant,id)
      );
      CREATE TRIGGER IF NOT EXISTS fm_evidence_no_update BEFORE UPDATE ON work_evidence BEGIN SELECT RAISE(ABORT,'evidence immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_evidence_no_delete BEFORE DELETE ON work_evidence BEGIN SELECT RAISE(ABORT,'evidence immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_schedule_run_no_update BEFORE UPDATE ON pm_schedule_runs BEGIN SELECT RAISE(ABORT,'schedule run immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_schedule_run_no_delete BEFORE DELETE ON pm_schedule_runs BEGIN SELECT RAISE(ABORT,'schedule run immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_plan_version_no_update BEFORE UPDATE ON pm_versions BEGIN SELECT RAISE(ABORT,'plan versions immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_plan_version_no_delete BEFORE DELETE ON pm_versions BEGIN SELECT RAISE(ABORT,'plan versions immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_checklist_no_update BEFORE UPDATE ON checklist_results BEGIN SELECT RAISE(ABORT,'checklist evidence immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_checklist_no_delete BEFORE DELETE ON checklist_results BEGIN SELECT RAISE(ABORT,'checklist evidence immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_cost_no_update BEFORE UPDATE ON work_costs BEGIN SELECT RAISE(ABORT,'cost entries immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_cost_no_delete BEFORE DELETE ON work_costs BEGIN SELECT RAISE(ABORT,'cost entries immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT,'audit is immutable'); END;
      CREATE TRIGGER IF NOT EXISTS fm_audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT,'audit is immutable'); END;
    `);
  }
  close(){this.db.close()}
  private ctx(c:Context, allowed:readonly Role[]=roles){
    field(c.tenantId,'tenant');field(c.actorId,'actor');
    requireThat(allowed.includes(c.role),'DENIED','Role not authorized');
    requireThat(c.sites==='*'||Array.isArray(c.sites),'DENIED','Missing site scope');
  }
  private scope(c:Context,site:string){requireThat(c.sites==='*'||c.sites.includes(site),'NOT_FOUND','Record not found');}
  private time(){return this.clock().toISOString()}
  private tx<T>(f:()=>T){this.db.exec('BEGIN IMMEDIATE');try{const r=f();this.db.exec('COMMIT');return r}catch(e){this.db.exec('ROLLBACK');throw e}}
  private lookup(c:Context,table:'locations'|'assets'|'requests'|'work'|'pm_plans',id:string):Row{
    this.ctx(c);const r=this.db.prepare('SELECT * FROM '+table+' WHERE tenant=? AND id=?').get(c.tenantId,field(id,'id')) as Row|undefined;
    requireThat(r,'NOT_FOUND','Record not found');this.scope(c,r.site);return r;
  }
  private log(c:Context,site:string,id:string,action:string,details:any){
    this.db.prepare('INSERT INTO audit(tenant,site,actor,record,action,at,details) VALUES(?,?,?,?,?,?,?)').run(c.tenantId,site,c.actorId,id,action,this.time(),JSON.stringify(details));
  }
  private checkVersion(r:Row,version:number){
    requireThat(Number.isSafeInteger(version)&&version===r.version,'CONFLICT','Stale version');
  }
  addLocation(c:Context,input:{kind:Kind;parent?:string;code:string;name:string;timezone?:string}){
    this.ctx(c,['ADMIN','SUPERVISOR']);
    const kind=member(input.kind,['SITE','BUILDING','FLOOR','SPACE'] as const,'location kind');
    const id=randomUUID(),code=field(input.code,'code',80),name=field(input.name,'name');
    return this.tx(()=>{
      let parent:string|null=null,site=id,tz:string|null=null;
      if(kind==='SITE'){
        requireThat(!input.parent,'VALIDATION','Site cannot have parent');
        requireThat(c.role==='ADMIN'&&c.sites==='*','DENIED','Only portfolio administrator can create sites');
        tz=field(input.timezone,'site timezone',80);
        try{new Intl.DateTimeFormat('en',{timeZone:tz}).format()}catch{throw new FMError('VALIDATION','Invalid time zone')}
      }else{
        const pr=this.lookup(c,'locations',field(input.parent,'parent'));
        requireThat(pr.kind===parents[kind],'VALIDATION','Invalid parent kind');
        parent=pr.id;site=pr.site;
      }
      requireThat(!this.db.prepare('SELECT 1 FROM locations WHERE tenant=? AND code=?').get(c.tenantId,code),'CONFLICT','Location code already exists');
      this.db.prepare('INSERT INTO locations VALUES(?,?,?,?,?,?,?,?)').run(c.tenantId,id,site,parent,kind,code,name,tz);
      this.log(c,site,id,'LOCATION_CREATED',{kind,parent,code});return this.lookup({...c,sites:'*'},'locations',id);
    });
  }
  addAsset(c:Context,input:{location:string;tag:string;name:string;category:string;manufacturer?:string;model?:string;serial?:string;condition?:number}){
    this.ctx(c,['ADMIN','SUPERVISOR']);const id=randomUUID(),tag=field(input.tag,'tag',80),name=field(input.name,'name'),category=field(input.category,'category');
    const opt=(s:unknown,l:string)=>s===undefined?null:field(s,l);
    requireThat(input.condition===undefined||Number.isSafeInteger(input.condition)&&input.condition>=1&&input.condition<=5,'VALIDATION','Condition must be 1–5');
    return this.tx(()=>{
      const l=this.lookup(c,'locations',input.location);
      requireThat(!this.db.prepare('SELECT 1 FROM assets WHERE tenant=? AND tag=?').get(c.tenantId,tag),'CONFLICT','Asset tag already exists');
      this.db.prepare('INSERT INTO assets(tenant,id,site,location,tag,name,category,status,manufacturer,model,serial,condition) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(c.tenantId,id,l.site,l.id,tag,name,category,'ACTIVE',opt(input.manufacturer,'manufacturer'),opt(input.model,'model'),opt(input.serial,'serial'),input.condition??null);
      this.log(c,l.site,id,'ASSET_CREATED',{tag,location:l.id});return this.lookup(c,'assets',id);
    });
  }
  assetByTag(c:Context,tag:string){
    this.ctx(c,['ADMIN','DISPATCHER','TECHNICIAN','SUPERVISOR','AUDITOR']);const r=this.db.prepare('SELECT * FROM assets WHERE tenant=? AND tag=?').get(c.tenantId,field(tag,'tag')) as Row|undefined;
    requireThat(r,'NOT_FOUND','Record not found');this.scope(c,r.site);return r;
  }
  submit(c:Context,input:{location:string;asset?:string;description:string}){
    this.ctx(c,['REQUESTER','DISPATCHER','SUPERVISOR','ADMIN','TECHNICIAN']);
    const id=randomUUID(),description=field(input.description,'description',3000);
    return this.tx(()=>{
      const l=this.lookup(c,'locations',input.location);let asset:string|null=null;
      if(input.asset){const a=this.lookup(c,'assets',input.asset);requireThat(a.location===l.id&&a.status!=='RETIRED','VALIDATION','Asset must be active at request location');asset=a.id}
      this.db.prepare('INSERT INTO requests(tenant,id,site,location,asset,requester,description,created,status) VALUES(?,?,?,?,?,?,?,?,?)').run(c.tenantId,id,l.site,l.id,asset,c.actorId,description,this.time(),'SUBMITTED');
      this.log(c,l.site,id,'REQUEST_SUBMITTED',{location:l.id,asset});return this.lookup(c,'requests',id);
    });
  }
  request(c:Context,id:string){
    const r=this.lookup(c,'requests',id);
    if(c.role==='REQUESTER')requireThat(r.requester===c.actorId,'NOT_FOUND','Record not found');
    if(c.role==='TECHNICIAN'){
      requireThat(r.requester===c.actorId||!!this.db.prepare('SELECT 1 FROM work WHERE tenant=? AND request=? AND assignee=?').get(c.tenantId,r.id,c.actorId),'NOT_FOUND','Record not found');
    }
    return r;
  }
  reject(c:Context,id:string,version:number,reason:string){
    this.ctx(c,['DISPATCHER','SUPERVISOR']);const why=field(reason,'reason',1000);
    return this.tx(()=>{const r=this.lookup(c,'requests',id);this.checkVersion(r,version);requireThat(r.status==='SUBMITTED','TRANSITION','Request already triaged');
      this.db.prepare("UPDATE requests SET status='REJECTED',version=version+1 WHERE tenant=? AND id=?").run(c.tenantId,id);
      this.log(c,r.site,id,'REQUEST_REJECTED',{reason:why});return this.request(c,id);
    });
  }
  assign(c:Context,id:string,version:number,input:{assignee:string;priority:Priority;due?:string;overrideReason?:string}){
    this.ctx(c,['DISPATCHER','SUPERVISOR']);const assignee=field(input.assignee,'assignee'),priority=member(input.priority,['P1','P2','P3','P4'] as const,'priority');
    return this.tx(()=>{
      const r=this.lookup(c,'requests',id);this.checkVersion(r,version);
      requireThat(r.status==='SUBMITTED','TRANSITION','Request already triaged');
      // Fail closed unless the injected directory authorizer confirms tenant/site technician membership.
      requireThat(this.canAssign(c.tenantId,r.site,assignee),'DENIED','Assignee not authorized for this site');
      const wid=randomUUID(),policy=this.db.prepare('SELECT * FROM sla_policies WHERE tenant=? AND site=? AND priority=? ORDER BY version DESC LIMIT 1').get(c.tenantId,r.site,priority) as Row|undefined;
      const resolutionMin=policy?.resolution_min??({P1:240,P2:1440,P3:4320,P4:10080}[priority]);
      const responseMin=policy?.response_min??({P1:15,P2:60,P3:240,P4:1440}[priority]);
      const calendarVersion=policy?this.policyCalendarVersion(c,r.site,priority,policy.version):null;
      const iso=(m:number)=>this.deadline(c,r.site,r.created,m,calendarVersion);
      const computed=iso(resolutionMin),responseDue=iso(responseMin);
      let due=computed,overrideReason:string|null=null;
      if(input.due!==undefined){
        due=field(input.due,'due timestamp');requireThat(Number.isFinite(Date.parse(due))&&new Date(due).toISOString()===due&&Date.parse(due)>this.clock().getTime(),'VALIDATION','Due must be a future canonical UTC timestamp');
        overrideReason=policy?field(input.overrideReason,'Override reason',1000):(input.overrideReason?field(input.overrideReason,'Override reason',1000):'Explicit prototype deadline');
      }
      this.db.prepare('INSERT INTO work(tenant,id,site,request,location,asset,assignee,priority,status,created,due) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(c.tenantId,wid,r.site,r.id,r.location,r.asset,assignee,priority,'ASSIGNED',this.time(),due);
      this.db.prepare('INSERT INTO work_sla VALUES(?,?,?,?,?,?,?)').run(c.tenantId,wid,policy?.version??null,responseDue,due,this.time(),overrideReason);
      this.db.prepare("UPDATE requests SET status='ACCEPTED',version=version+1 WHERE tenant=? AND id=?").run(c.tenantId,id);
      this.log(c,r.site,id,'REQUEST_ACCEPTED',{workId:wid});this.log(c,r.site,wid,'WORK_ASSIGNED',{assignee,priority,due,request:id,calendarVersion});
      return this.lookup(c,'work',wid);
    });
  }
  work(c:Context,id:string){
    this.ctx(c,['ADMIN','DISPATCHER','TECHNICIAN','SUPERVISOR','AUDITOR']);const w=this.lookup(c,'work',id);
    if(c.role==='TECHNICIAN')requireThat(w.assignee===c.actorId,'NOT_FOUND','Record not found');
    return w;
  }
  reassign(c:Context,id:string,version:number,input:{assignee:string;reason:string}){
    this.ctx(c,['DISPATCHER','SUPERVISOR']);
    const assignee=field(input.assignee,'assignee'),reason=field(input.reason,'Reassignment reason',1000);
    return this.tx(()=>{
      const w=this.work(c,id);this.checkVersion(w,version);
      requireThat(['ASSIGNED','ON_HOLD'].includes(w.status),'TRANSITION','Only assigned or on-hold work can be reassigned; put active work on hold first');
      requireThat(assignee!==w.assignee,'VALIDATION','Select a different technician');
      requireThat(this.canAssign(c.tenantId,w.site,assignee),'DENIED','Assignee not authorized for this site');
      this.db.prepare('UPDATE work SET assignee=?,version=version+1 WHERE tenant=? AND id=?').run(assignee,c.tenantId,id);
      this.log(c,w.site,id,'WORK_REASSIGNED',{previous:w.assignee,assignee,reason,priorVersion:version,status:w.status});
      return this.work(c,id);
    });
  }
  transition(c:Context,id:string,version:number,action:Transition,reason:string){
    this.ctx(c,['TECHNICIAN','DISPATCHER','SUPERVISOR']);member(action,['START','HOLD','RESUME','COMPLETE','RETURN','CLOSE','CANCEL','REOPEN'] as const,'transition');const why=field(reason,'reason or work note',2000);
    return this.tx(()=>{
      const w=this.work(c,id);this.checkVersion(w,version);
      const target=next[w.status as Status]?.[action];requireThat(target,'TRANSITION','Invalid work transition');
      if(['START','HOLD','RESUME','COMPLETE'].includes(action))requireThat(c.role==='TECHNICIAN'&&c.actorId===w.assignee,'DENIED','Assigned technician required');
      else if(action==='CANCEL')requireThat(['DISPATCHER','SUPERVISOR'].includes(c.role),'DENIED','Dispatcher or supervisor required');
      else requireThat(c.role==='SUPERVISOR','DENIED','Supervisor required');
      if(action==='COMPLETE'){
        const check=this.checklist(c,id);
        requireThat(check.every(item=>item.result!==null),'VALIDATION','Complete every required checklist item');
      }
      if(action==='CLOSE'||action==='CANCEL')requireThat(!this.db.prepare("SELECT 1 FROM fm_engagements WHERE tenant=? AND work=? AND status IN('REFERRED','ACKNOWLEDGED')").get(c.tenantId,w.id),'TRANSITION','Complete or cancel the contractor referral before closing or canceling this work');
      if(action==='CLOSE')requireThat(w.completed_by&&w.completed_by!==c.actorId,'DENIED','Independent completion reviewer required');
      const completedBy=action==='COMPLETE'?c.actorId:['RETURN','REOPEN'].includes(action)?null:w.completed_by;
      const completedAt=action==='COMPLETE'?this.time():['RETURN','REOPEN'].includes(action)?null:w.completed_at;
      const closedAt=action==='CLOSE'?this.time():action==='REOPEN'?null:w.closed_at;
      this.db.prepare('UPDATE work SET status=?,completed_by=?,completed_at=?,closed_at=?,version=version+1 WHERE tenant=? AND id=?').run(target,completedBy,completedAt,closedAt,c.tenantId,id);
      if(action==='RETURN'||action==='REOPEN'){
        for(const item of this.checklist(c,id))this.db.prepare('INSERT INTO checklist_reset VALUES(?,?,?,?) ON CONFLICT(tenant,work,item) DO UPDATE SET minimum_attempt=excluded.minimum_attempt').run(c.tenantId,id,item.index,item.attempt);
      }
      this.log(c,w.site,id,'WORK_'+action,{from:w.status,to:target,reason:why,priorVersion:version});
      return this.work(c,id);
    });
  }
  requesterStatus(c:Context,id:string){
    const r=this.request(c,id);
    const w=this.db.prepare('SELECT id,status,due,closed_at FROM work WHERE tenant=? AND request=?').get(c.tenantId,id) as Row|undefined;
    return {request:r,work:w??null};
  }
  audit(c:Context,id:string){
    this.ctx(c,['ADMIN','SUPERVISOR','AUDITOR','DISPATCHER']);
    const rs=this.db.prepare('SELECT seq,site,actor,record,action,at,details FROM audit WHERE tenant=? AND record=? ORDER BY seq').all(c.tenantId,field(id,'id')) as Row[];
    return rs.filter(r=>c.sites==='*'||c.sites.includes(r.site));
  }
  summary(c:Context){
    this.ctx(c,['ADMIN','DISPATCHER','SUPERVISOR','AUDITOR']);
    const ws=this.db.prepare('SELECT site,status,due FROM work WHERE tenant=?').all(c.tenantId) as Row[];
    const authorized=ws.filter(w=>c.sites==='*'||c.sites.includes(w.site));const open=authorized.filter(w=>!['CLOSED','CANCELED'].includes(w.status));
    return {total:authorized.length,open:open.length,overdue:open.filter(w=>w.due<this.time()).length,closed:authorized.filter(w=>w.status==='CLOSED').length};
  }

  // Tenant-scoped read models. The demo serves bounded lists; production should use SQL pagination.
  locations(c:Context){this.ctx(c);return this.scoped(c,'locations');}
  assets(c:Context){this.ctx(c);const rows=this.scoped(c,'assets'); return c.role==='REQUESTER'?rows.map(({id,site,location,tag,name,status})=>({id,site,location,tag,name,status})):rows;}
  requests(c:Context){
    this.ctx(c);return this.scoped(c,'requests').filter(r=>{
      if(this.db.prepare('SELECT 1 FROM pm_occurrences WHERE tenant=? AND request=?').get(c.tenantId,r.id))return false;
      if(c.role==='REQUESTER')return r.requester===c.actorId;
      if(c.role==='TECHNICIAN')return r.requester===c.actorId||!!this.db.prepare('SELECT 1 FROM work WHERE tenant=? AND request=? AND assignee=?').get(c.tenantId,r.id,c.actorId);
      return true;
    }).map(r=>({...r,work:this.db.prepare('SELECT id,status,due,closed_at FROM work WHERE tenant=? AND request=?').get(c.tenantId,r.id)??null}));
  }
  orders(c:Context){this.ctx(c,['ADMIN','DISPATCHER','SUPERVISOR','AUDITOR','TECHNICIAN']);
    return this.scoped(c,'work').filter(w=>c.role!=='TECHNICIAN'||w.assignee===c.actorId).map(w=>{
      const request=this.db.prepare('SELECT description FROM requests WHERE tenant=? AND id=?').get(c.tenantId,w.request) as Row;
      const pm=this.db.prepare('SELECT plan,day,version FROM pm_occurrences WHERE tenant=? AND work=?').get(c.tenantId,w.id) as Row|undefined;
      const sla=this.db.prepare('SELECT * FROM work_sla WHERE tenant=? AND work=?').get(c.tenantId,w.id);
      return {...w,description:request.description,pm:pm??null,sla:sla?{...sla,calendar_version:sla.policy_version===null?null:this.policyCalendarVersion(c,w.site,w.priority,sla.policy_version)}:null};
    });
  }
  private scoped(c:Context,table:'locations'|'assets'|'requests'|'work'|'pm_plans'|'sla_policies'){
    return (this.db.prepare('SELECT * FROM '+table+' WHERE tenant=?').all(c.tenantId) as Row[]).filter(r=>c.sites==='*'||c.sites.includes(r.site));
  }
  updateAsset(c:Context,id:string,version:number,input:{name:string;category:string;condition?:number|null;status:'ACTIVE'|'OUT_OF_SERVICE'|'RETIRED';reason:string}){
    this.ctx(c,['ADMIN','SUPERVISOR']);const name=field(input.name,'name'),category=field(input.category,'category'),status=member(input.status,['ACTIVE','OUT_OF_SERVICE','RETIRED'] as const,'asset status'),reason=field(input.reason,'reason',1000);
    requireThat(input.condition==null||Number.isInteger(input.condition)&&input.condition>=1&&input.condition<=5,'VALIDATION','Invalid condition');
    return this.tx(()=>{const a=this.lookup(c,'assets',id);this.checkVersion(a,version);
      if(status==='RETIRED'){
        requireThat(!this.db.prepare("SELECT 1 FROM work WHERE tenant=? AND asset=? AND status NOT IN('CLOSED','CANCELED')").get(c.tenantId,id),'CONFLICT','Asset has open work');
        requireThat(!this.db.prepare('SELECT 1 FROM pm_plans p JOIN pm_versions v ON p.tenant=v.tenant AND p.id=v.plan WHERE p.tenant=? AND p.asset=? AND v.active=1 AND v.version=(SELECT MAX(version) FROM pm_versions WHERE tenant=p.tenant AND plan=p.id)').get(c.tenantId,id),'CONFLICT','Asset has an active PM plan');
      }
      this.db.prepare('UPDATE assets SET name=?,category=?,condition=?,status=?,version=version+1 WHERE tenant=? AND id=?').run(name,category,input.condition??null,status,c.tenantId,id);
      this.log(c,a.site,id,'ASSET_UPDATED',{before:{name:a.name,category:a.category,condition:a.condition,status:a.status},after:{name,category,condition:input.condition??null,status},reason});return this.lookup(c,'assets',id);
    });
  }
  private businessCalendar(c:Context,site:string,version:number):BusinessCalendar{
    requireThat(Number.isSafeInteger(version)&&version>0,'VALIDATION','Select a calendar version');
    this.scope(c,site);const r=this.db.prepare('SELECT definition FROM fm_business_calendars WHERE tenant=? AND site=? AND version=?').get(c.tenantId,site,version) as Row|undefined;
    requireThat(r,'NOT_FOUND','Business calendar not found at this site');return calendarInput(JSON.parse(r.definition));
  }
  setBusinessCalendar(c:Context,siteId:string,expected:number,input:BusinessCalendar&{reason:string}){
    this.ctx(c,['ADMIN','SUPERVISOR']);const reason=field(input.reason,'Reason',1000),cal=calendarInput(input);
    return this.tx(()=>{const site=this.lookup(c,'locations',siteId);requireThat(site.kind==='SITE','VALIDATION','Select a site');
      const latest=(this.db.prepare('SELECT MAX(version) AS n FROM fm_business_calendars WHERE tenant=? AND site=?').get(c.tenantId,site.id) as Row).n??0;
      requireThat(Number.isSafeInteger(expected)&&expected===latest,'CONFLICT','Stale business calendar version');
      const version=latest+1;this.db.prepare('INSERT INTO fm_business_calendars VALUES(?,?,?,?,?,?,?)').run(c.tenantId,site.id,version,JSON.stringify(cal),c.actorId,this.time(),reason);
      this.log(c,site.id,site.id,'BUSINESS_CALENDAR_CREATED',{version,...cal,reason});return {site:site.id,version,...cal};
    });
  }
  businessCalendars(c:Context){
    this.ctx(c,['ADMIN','SUPERVISOR','DISPATCHER','AUDITOR']);
    return (this.db.prepare('SELECT * FROM fm_business_calendars WHERE tenant=? ORDER BY site,version DESC').all(c.tenantId) as Row[])
      .filter(r=>c.sites==='*'||c.sites.includes(r.site)).map(({definition,...r})=>({...r,...JSON.parse(definition)}));
  }
  private policyCalendarVersion(c:Context,site:string,priority:string,policyVersion:number){
    return (this.db.prepare('SELECT calendar_version FROM fm_policy_calendar WHERE tenant=? AND site=? AND priority=? AND policy_version=?').get(c.tenantId,site,priority,policyVersion) as Row|undefined)?.calendar_version??null;
  }
  private contractCalendarVersion(c:Context,contract:string){
    return (this.db.prepare('SELECT calendar_version FROM fm_contract_calendar WHERE tenant=? AND contract=?').get(c.tenantId,contract) as Row|undefined)?.calendar_version??null;
  }
  private deadline(c:Context,site:string,start:string,minutes:number,calendarVersion:number|null){
    return calendarVersion===null?new Date(Date.parse(start)+minutes*60000).toISOString():businessDeadline(start,minutes,this.siteZone(c,site),this.businessCalendar(c,site,calendarVersion));
  }
  private providerCompliance(c:Context,v:Row){
    const policy=this.db.prepare('SELECT * FROM fm_vendor_compliance WHERE tenant=? AND vendor=? ORDER BY version DESC LIMIT 1').get(c.tenantId,v.id) as Row|undefined;
    const date=localDay(this.clock(),this.siteZone(c,v.site));
    const credentials=(this.db.prepare('SELECT d.*,r.at AS revoked_at,r.reason AS revoked_reason FROM fm_vendor_credentials d LEFT JOIN fm_credential_revocations r ON r.tenant=d.tenant AND r.credential=d.id WHERE d.tenant=? AND d.vendor=? ORDER BY d.ends,d.id').all(c.tenantId,v.id) as Row[])
      .map(d=>({...d,status:d.revoked_at?'REVOKED':date<d.starts?'FUTURE':date>d.ends?'EXPIRED':'VALID',days_remaining:Math.round((Date.parse(d.ends)-Date.parse(date))/86400000)}));
    const required=['INSURANCE','CERTIFICATION'].filter(k=>k==='INSURANCE'?policy?.insurance===1:policy?.certification===1);
    const missing=required.filter(k=>!credentials.some(d=>d.kind===k&&d.status==='VALID'));
    return {policy:policy??null,credentials,required,missing,status:missing.length?'BLOCKED':required.length?'COMPLIANT':'NOT_REQUIRED'};
  }
  setVendorCompliance(c:Context,id:string,expected:number,input:{insurance:boolean;certification:boolean;reason:string}){
    this.ctx(c,['ADMIN','SUPERVISOR']);const reason=field(input.reason,'Policy reason',1000);
    requireThat(typeof input.insurance==='boolean'&&typeof input.certification==='boolean','VALIDATION','Explicit requirement flags required');
    return this.tx(()=>{const v=this.commercial(c,'fm_vendors',id);requireThat(v.kind!=='SUPPLIER','VALIDATION','Compliance policy is for service contractors');
      const n=(this.db.prepare('SELECT MAX(version) AS n FROM fm_vendor_compliance WHERE tenant=? AND vendor=?').get(c.tenantId,id) as Row).n??0;
      requireThat(Number.isSafeInteger(expected)&&n===expected,'CONFLICT','Stale compliance policy version');const version=n+1;
      this.db.prepare('INSERT INTO fm_vendor_compliance VALUES(?,?,?,?,?,?,?,?)').run(c.tenantId,id,version,Number(input.insurance),Number(input.certification),c.actorId,this.time(),reason);
      this.log(c,v.site,id,'VENDOR_COMPLIANCE_POLICY',{version,insurance:input.insurance,certification:input.certification,reason});return this.providerCompliance(c,v);
    });
  }
  recordCredential(c:Context,id:string,input:{kind:'INSURANCE'|'CERTIFICATION';reference:string;issuer:string;starts:string;ends:string}){
    this.ctx(c,['ADMIN','SUPERVISOR']);const kind=member(input.kind,['INSURANCE','CERTIFICATION'] as const,'credential kind'),reference=field(input.reference,'Evidence reference',120).toUpperCase(),issuer=field(input.issuer,'Issuer',200),starts=day(input.starts),ends=day(input.ends),cid=randomUUID();
    requireThat(starts<=ends,'VALIDATION','Credential expiry must not precede start');
    return this.tx(()=>{const v=this.commercial(c,'fm_vendors',id);requireThat(v.kind!=='SUPPLIER','VALIDATION','Credentials are for service contractors');
      requireThat(!this.db.prepare('SELECT 1 FROM fm_vendor_credentials WHERE tenant=? AND vendor=? AND kind=? AND reference=?').get(c.tenantId,id,kind,reference),'CONFLICT','Credential reference already recorded; use new renewal reference');
      this.db.prepare('INSERT INTO fm_vendor_credentials VALUES(?,?,?,?,?,?,?,?,?,?)').run(c.tenantId,cid,id,kind,reference,issuer,starts,ends,c.actorId,this.time());
      this.log(c,v.site,id,'VENDOR_CREDENTIAL_RECORDED',{credential:cid,kind,reference,starts,ends});return {id:cid,...this.providerCompliance(c,v)};
    });
  }
  revokeCredential(c:Context,vendorId:string,input:{credential:string;reason:string}){
    this.ctx(c,['ADMIN','SUPERVISOR']);const id=field(input.credential,'Credential'),reason=field(input.reason,'Revocation reason',1000);
    return this.tx(()=>{const v=this.commercial(c,'fm_vendors',vendorId);requireThat(!!this.db.prepare('SELECT 1 FROM fm_vendor_credentials WHERE tenant=? AND vendor=? AND id=?').get(c.tenantId,v.id,id),'NOT_FOUND','Credential not found');
      requireThat(!this.db.prepare('SELECT 1 FROM fm_credential_revocations WHERE tenant=? AND credential=?').get(c.tenantId,id),'CONFLICT','Credential already revoked');
      this.db.prepare('INSERT INTO fm_credential_revocations VALUES(?,?,?,?,?)').run(c.tenantId,id,c.actorId,this.time(),reason);
      this.log(c,v.site,v.id,'VENDOR_CREDENTIAL_REVOKED',{credential:id,reason});return this.providerCompliance(c,v);
    });
  }
  setSla(c:Context,input:{site:string;priority:Priority;responseMinutes:number;resolutionMinutes:number;calendarVersion?:number}){
    this.ctx(c,['ADMIN','SUPERVISOR']);const site=this.lookup(c,'locations',input.site);requireThat(site.kind==='SITE','VALIDATION','Select a site');
    const priority=member(input.priority,['P1','P2','P3','P4'] as const,'priority'),a=input.responseMinutes,b=input.resolutionMinutes;
    requireThat(Number.isSafeInteger(a)&&Number.isSafeInteger(b)&&a>0&&b>=a&&b<=525600,'VALIDATION','Use positive minutes, response <= resolution, maximum 525600');
    return this.tx(()=>{const old=this.db.prepare('SELECT MAX(version) AS version FROM sla_policies WHERE tenant=? AND site=? AND priority=?').get(c.tenantId,site.id,priority) as Row;
      const version=(old.version??0)+1;const calendarVersion=input.calendarVersion??null;if(calendarVersion!==null)this.businessCalendar(c,site.id,calendarVersion);
      this.db.prepare('INSERT INTO sla_policies VALUES(?,?,?,?,?,?)').run(c.tenantId,site.id,priority,version,a,b);if(calendarVersion!==null)this.db.prepare('INSERT INTO fm_policy_calendar VALUES(?,?,?,?,?)').run(c.tenantId,site.id,priority,version,calendarVersion);
      this.log(c,site.id,site.id,'SLA_VERSION_CREATED',{priority,version,responseMinutes:a,resolutionMinutes:b,calendarVersion});return {version,calendarVersion};
    });
  }
  slaPolicies(c:Context){this.ctx(c,['ADMIN','SUPERVISOR','DISPATCHER','AUDITOR']);return this.scoped(c,'sla_policies').map(p=>({...p,calendar_version:this.policyCalendarVersion(c,p.site,p.priority,p.version)}));}
  private siteZone(c:Context,site:string){return this.lookup(c,'locations',site).timezone as string}
  private planInput(input:any){
    const anchor=day(input.anchor),effective=day(input.effective??anchor);
    const frequency=member(input.frequency,['DAILY','WEEKLY','MONTHLY','ANNUAL'] as const,'frequency') as Frequency,interval=input.interval;
    requireThat(Number.isInteger(interval)&&interval>=1&&interval<=52,'VALIDATION','Interval must be 1–52');
    requireThat(Array.isArray(input.checklist)&&input.checklist.length>=1&&input.checklist.length<=20,'VALIDATION','Provide 1–20 checklist items');
    const checklist=input.checklist.map((x:unknown)=>field(x,'checklist item',300));requireThat(new Set(checklist).size===checklist.length,'VALIDATION','Duplicate checklist item');
    const priority=member(input.priority,['P1','P2','P3','P4'] as const,'priority'),assignee=field(input.assignee,'assignee');
    requireThat(input.active===undefined||typeof input.active==='boolean','VALIDATION','Active must be boolean');
    return {anchor,effective,frequency,interval,checklist,priority,assignee,active:input.active===false?0:1,reason:field(input.reason??'Initial approved plan','reason',1000)};
  }
  private versionInsert(c:Context,id:string,version:number,v:ReturnType<Facilities['planInput']>){
    this.db.prepare('INSERT INTO pm_versions VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(c.tenantId,id,version,v.effective,v.anchor,v.frequency,v.interval,v.assignee,v.priority,JSON.stringify(v.checklist),v.active,v.reason);
  }
  addPlan(c:Context,input:{name:string;location:string;asset?:string;anchor:string;effective?:string;frequency:Frequency;interval:number;checklist:string[];assignee:string;priority:Priority;reason?:string}){
    this.ctx(c,['ADMIN','SUPERVISOR']);const name=field(input.name,'plan name'),v=this.planInput(input),id=randomUUID();
    return this.tx(()=>{const l=this.lookup(c,'locations',input.location);let asset:string|null=null;
      if(input.asset){const a=this.lookup(c,'assets',input.asset);requireThat(a.location===l.id&&a.status!=='RETIRED','VALIDATION','Asset must be active at plan location');asset=a.id}
      requireThat(this.canAssign(c.tenantId,l.site,v.assignee),'DENIED','Assignee not authorized for this site');
      this.db.prepare('INSERT INTO pm_plans VALUES(?,?,?,?,?,?,?)').run(c.tenantId,id,l.site,l.id,asset,name,this.time());
      this.versionInsert(c,id,1,v);this.log(c,l.site,id,'PM_PLAN_CREATED',{version:1,...v});return {id,version:1};
    });
  }
  revisePlan(c:Context,id:string,expected:number,input:any){
    this.ctx(c,['ADMIN','SUPERVISOR']);const v=this.planInput(input);
    return this.tx(()=>{const p=this.lookup(c,'pm_plans',id),last=this.db.prepare('SELECT * FROM pm_versions WHERE tenant=? AND plan=? ORDER BY version DESC LIMIT 1').get(c.tenantId,id) as Row;
      requireThat(expected===last.version,'CONFLICT','Stale plan version');
      requireThat(v.effective>last.effective&&v.effective>=localDay(this.clock(),this.siteZone(c,p.site)),'VALIDATION','Revision effective date must be later than prior version and not past');
      const occ=this.db.prepare('SELECT MAX(day) AS day FROM pm_occurrences WHERE tenant=? AND plan=?').get(c.tenantId,id) as Row;
      requireThat(!occ.day||v.effective>occ.day,'CONFLICT','Cannot revise an already generated occurrence');
      requireThat(this.canAssign(c.tenantId,p.site,v.assignee),'DENIED','Assignee not authorized for this site');
      if(v.active && p.asset)requireThat(this.lookup(c,'assets',p.asset).status!=='RETIRED','VALIDATION','Retired asset cannot have active plan');
      this.versionInsert(c,id,last.version+1,v);
      // A prospective version may affect dates already evaluated but with no generated occurrence.
      // Replay from its effective day if needed; generated occurrences remain immutable.
      const schedule=this.db.prepare('SELECT start_day,through_day FROM pm_schedules WHERE tenant=? AND plan=?').get(c.tenantId,id) as Row|undefined;
      if(schedule?.through_day&&v.effective<=schedule.through_day)this.db.prepare('UPDATE pm_schedules SET through_day=?,retry_at=NULL WHERE tenant=? AND plan=?').run(v.effective<=schedule.start_day?null:addDays(v.effective,-1),c.tenantId,id);
      this.log(c,p.site,id,'PM_PLAN_REVISED',{version:last.version+1,...v});return {id,version:last.version+1};
    });
  }
  plans(c:Context){
    this.ctx(c,['ADMIN','SUPERVISOR','DISPATCHER','AUDITOR']);
    return this.scoped(c,'pm_plans').map(p=>({...p,versions:(this.db.prepare('SELECT * FROM pm_versions WHERE tenant=? AND plan=? ORDER BY version DESC').all(c.tenantId,p.id) as Row[]).map(v=>({...v,checklist:JSON.parse(v.checklist)}))}));
  }
  generate(c:Context,id:string,from:string,to:string){
    this.ctx(c,['ADMIN','SUPERVISOR']);from=day(from);to=day(to);
    requireThat(from<=to&&Date.parse(to)-Date.parse(from)<=366*86400000,'VALIDATION','Maximum generation window 367 days');
    return this.tx(()=>this.generateWithinTransaction(c,id,from,to));
  }
  private generateWithinTransaction(c:Context,id:string,from:string,to:string){
      const p=this.lookup(c,'pm_plans',id),tz=this.siteZone(c,p.site);
      if(p.asset)requireThat(this.lookup(c,'assets',p.asset).status!=='RETIRED','VALIDATION','Retired asset cannot generate work');
      const vs=this.db.prepare('SELECT * FROM pm_versions WHERE tenant=? AND plan=? ORDER BY effective DESC').all(c.tenantId,id) as Row[];
      let generated=0,replayed=0;const workIds:string[]=[];
      for(let d=from;d<=to;d=addDays(d,1)){
        const old=this.db.prepare('SELECT work FROM pm_occurrences WHERE tenant=? AND plan=? AND day=?').get(c.tenantId,id,d) as Row|undefined;
        if(old){replayed++;workIds.push(old.work);continue}
        const v=vs.find(x=>x.effective<=d);
        if(!v||!v.active||!matches(v.anchor,d,v.frequency,v.interval_n))continue;
        requireThat(this.canAssign(c.tenantId,p.site,v.assignee),'DENIED','Plan assignee no longer authorized');
        const rid=randomUUID(),wid=randomUUID(),due=endOfLocalDay(d,tz);
        this.db.prepare('INSERT INTO requests(tenant,id,site,location,asset,requester,description,created,status) VALUES(?,?,?,?,?,?,?,?,?)').run(c.tenantId,rid,p.site,p.location,p.asset,c.actorId,'Preventive: '+p.name,this.time(),'ACCEPTED');
        this.db.prepare('INSERT INTO work(tenant,id,site,request,location,asset,assignee,priority,status,created,due) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(c.tenantId,wid,p.site,rid,p.location,p.asset,v.assignee,v.priority,'ASSIGNED',this.time(),due);
        this.db.prepare('INSERT INTO pm_occurrences VALUES(?,?,?,?,?,?)').run(c.tenantId,id,d,v.version,wid,rid);
        this.log(c,p.site,wid,'PM_OCCURRENCE_GENERATED',{plan:id,day:d,version:v.version,timezone:tz,due});
        workIds.push(wid);generated++;
      }
      return {generated,replayed,workIds};
  }
  // A plan must explicitly opt in. The start date is fixed when configured; pause preserves catch-up cursor.
  configureSchedule(c:Context,id:string,expected:number,input:{start:string;horizon:number;enabled:boolean;reason:string}){
    this.ctx(c,['ADMIN','SUPERVISOR']);
    const start=day(input.start),reason=field(input.reason,'Schedule change reason',1000);
    requireThat(Number.isInteger(input.horizon)&&input.horizon>=0&&input.horizon<=90&&typeof input.enabled==='boolean','VALIDATION','Lookahead 0–90 days; enabled flag required');
    return this.tx(()=>{
      const p=this.lookup(c,'pm_plans',id),old=this.db.prepare('SELECT * FROM pm_schedules WHERE tenant=? AND plan=?').get(c.tenantId,id) as Row|undefined;
      requireThat(expected===(old?.version??0),'CONFLICT','Stale schedule version');
      requireThat(!old||old.start_day===start,'VALIDATION','Initial schedule date is immutable; pause preserves the cursor');
      if(!old)this.db.prepare('INSERT INTO pm_schedules(tenant,plan,site,start_day,horizon,enabled) VALUES(?,?,?,?,?,?)').run(c.tenantId,id,p.site,start,input.horizon,input.enabled?1:0);
      else this.db.prepare('UPDATE pm_schedules SET horizon=?,enabled=?,version=version+1,retry_at=NULL WHERE tenant=? AND plan=?').run(input.horizon,input.enabled?1:0,c.tenantId,id);
      this.log(c,p.site,id,'PM_SCHEDULE_CONFIGURED',{start,horizon:input.horizon,enabled:input.enabled,reason,version:expected+1});
      return {plan:id,version:expected+1};
    });
  }
  schedules(c:Context){
    this.ctx(c,['ADMIN','SUPERVISOR','DISPATCHER','AUDITOR']);
    return (this.db.prepare('SELECT * FROM pm_schedules WHERE tenant=? ORDER BY plan').all(c.tenantId) as Row[]).filter(x=>c.sites==='*'||c.sites.includes(x.site));
  }
  scheduleRuns(c:Context){
    this.ctx(c,['ADMIN','SUPERVISOR','DISPATCHER','AUDITOR']);
    return (this.db.prepare('SELECT * FROM pm_schedule_runs WHERE tenant=? ORDER BY seq DESC LIMIT 1000').all(c.tenantId) as Row[]).filter(x=>c.sites==='*'||c.sites.includes(x.site));
  }
  runSchedules(c:Context){
    this.ctx(c,['ADMIN','SUPERVISOR']);
    const results:Row[]=[];
    for(const candidate of this.schedules(c)){
      // Read the current config/cursor only once the write lock is held. A concurrent
      // process, pause, or revision may have changed it after the candidate scan.
      const result=this.tx(()=>{
        const schedule=this.db.prepare('SELECT * FROM pm_schedules WHERE tenant=? AND plan=?').get(c.tenantId,candidate.plan) as Row|undefined;
        if(!schedule)return null;this.scope(c,schedule.site);
        const now=this.time();
        if(!schedule.enabled||(schedule.retry_at&&schedule.retry_at>now))return null;
        const today=localDay(new Date(now),this.siteZone(c,schedule.site));
        const target=addDays(today,schedule.horizon),from=schedule.through_day?addDays(schedule.through_day,1):schedule.start_day;
        if(from>target)return null;
        const to=[target,addDays(from,366)].sort()[0];let status='SUCCESS',generated=0,replayed=0,error:string|null=null;
        // Roll back partial generation on failure, but commit failure history and retry.
        // The successful occurrence set, cursor and run event commit together.
        this.db.exec('SAVEPOINT pm_window');
        try{const r=this.generateWithinTransaction(c,schedule.plan,from,to);generated=r.generated;replayed=r.replayed;this.db.exec('RELEASE pm_window');}
        catch(e){this.db.exec('ROLLBACK TO pm_window');this.db.exec('RELEASE pm_window');status='FAILED';error=e instanceof FMError?e.code+': '+e.message:'Generation failed'}
        if(status==='SUCCESS')this.db.prepare('UPDATE pm_schedules SET through_day=?,retry_at=NULL WHERE tenant=? AND plan=?').run(to,c.tenantId,schedule.plan);
        else this.db.prepare('UPDATE pm_schedules SET retry_at=? WHERE tenant=? AND plan=?').run(new Date(Date.parse(now)+5*60000).toISOString(),c.tenantId,schedule.plan);
        this.db.prepare('INSERT INTO pm_schedule_runs(tenant,site,plan,actor,at,from_day,to_day,status,generated,replayed,error) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(c.tenantId,schedule.site,schedule.plan,c.actorId,now,from,to,status,generated,replayed,error);
        this.log(c,schedule.site,schedule.plan,'PM_SCHEDULE_RUN',{from,to,status,generated,replayed,error});
        return {plan:schedule.plan,from,to,status,generated,replayed,error};
      });
      if(result)results.push(result);
    }
    return results;
  }
  private part(c:Context,id:string):Row{
    this.ctx(c,['ADMIN','SUPERVISOR','DISPATCHER','AUDITOR','TECHNICIAN']);
    const r=this.db.prepare('SELECT * FROM spare_parts WHERE tenant=? AND id=?').get(c.tenantId,field(id,'part')) as Row|undefined;
    requireThat(r,'NOT_FOUND','Part not found');this.scope(c,r.site);return r;
  }
  private quantity(q:unknown,allowZero=false){
    requireThat(typeof q==='number'&&Number.isSafeInteger(q)&&q>=(allowZero?0:1)&&q<=1000000000,'VALIDATION','Quantity must be a whole number in the permitted range');return q;
  }
  registerPart(c:Context,input:{site:string;sku:string;name:string;unit:string;reorderLevel:number}){
    this.ctx(c,['ADMIN','SUPERVISOR']);
    const sku=field(input.sku,'SKU',80).toUpperCase(),name=field(input.name,'Part name'),unit=field(input.unit,'Unit',40),reorder=this.quantity(input.reorderLevel,true),id=randomUUID();
    return this.tx(()=>{
      const site=this.lookup(c,'locations',input.site);requireThat(site.kind==='SITE','VALIDATION','Select a site');
      requireThat(!this.db.prepare('SELECT 1 FROM spare_parts WHERE tenant=? AND site=? AND sku=?').get(c.tenantId,site.id,sku),'CONFLICT','SKU already exists at this site');
      this.db.prepare('INSERT INTO spare_parts(tenant,id,site,sku,name,unit,reorder_level) VALUES(?,?,?,?,?,?,?)').run(c.tenantId,id,site.id,sku,name,unit,reorder);
      this.log(c,site.id,id,'SPARE_PART_REGISTERED',{sku,name,unit,reorderLevel:reorder});return this.part(c,id);
    });
  }
  stock(c:Context){
    this.ctx(c,['ADMIN','SUPERVISOR','DISPATCHER','AUDITOR','TECHNICIAN']);
    return (this.db.prepare('SELECT * FROM spare_parts WHERE tenant=? ORDER BY sku,site').all(c.tenantId) as Row[]).filter(p=>c.sites==='*'||c.sites.includes(p.site)).map(p=>({...p,low:p.on_hand<=p.reorder_level}));
  }
  private movement(c:Context,p:Row,kind:'RECEIPT'|'ISSUE'|'RETURN',quantity:number,reason:string,work:string|null=null,issue:string|null=null){
    const balance=p.on_hand+(kind==='ISSUE'?-quantity:quantity),id=randomUUID();
    requireThat(balance>=0,'CONFLICT','Insufficient stock');requireThat(balance<=1000000000,'VALIDATION','Stock limit exceeded');
    this.db.prepare('UPDATE spare_parts SET on_hand=?,version=version+1 WHERE tenant=? AND id=?').run(balance,c.tenantId,p.id);
    this.db.prepare('INSERT INTO stock_movements(tenant,id,site,part,work,kind,quantity,issue_id,balance_after,reason,actor,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(c.tenantId,id,p.site,p.id,work,kind,quantity,issue,balance,reason,c.actorId,this.time());
    this.log(c,p.site,p.id,'STOCK_'+kind,{movement:id,work,issue,quantity,balance,reason});
    if(work)this.log(c,p.site,work,'WORK_STOCK_'+kind,{movement:id,part:p.id,sku:p.sku,quantity,issue,reason});
    return {id,part:this.part(c,p.id)};
  }
  receiveStock(c:Context,id:string,version:number,input:{quantity:number;reason:string}){
    this.ctx(c,['ADMIN','SUPERVISOR']);const quantity=this.quantity(input.quantity),reason=field(input.reason,'Receipt reference / reason',1000);
    return this.tx(()=>{const p=this.part(c,id);this.checkVersion(p,version);return this.movement(c,p,'RECEIPT',quantity,reason)});
  }
  issueStock(c:Context,id:string,version:number,input:{part:string;partVersion:number;quantity:number;reason:string}){
    this.ctx(c,['TECHNICIAN']);const quantity=this.quantity(input.quantity),reason=field(input.reason,'Issue reason',1000);
    return this.tx(()=>{
      const w=this.work(c,id);this.checkVersion(w,version);requireThat(w.status==='IN_PROGRESS','TRANSITION','Materials can only be issued to in-progress work');
      const p=this.part(c,input.part);requireThat(p.site===w.site,'NOT_FOUND','Part not found at this work site');this.checkVersion(p,input.partVersion);
      const r=this.movement(c,p,'ISSUE',quantity,reason,w.id);
      this.db.prepare('UPDATE work SET version=version+1 WHERE tenant=? AND id=?').run(c.tenantId,w.id);
      return {...r,work:this.work(c,id)};
    });
  }
  returnStock(c:Context,id:string,version:number,input:{issue:string;partVersion:number;quantity:number;reason:string}){
    this.ctx(c,['TECHNICIAN']);const quantity=this.quantity(input.quantity),reason=field(input.reason,'Return reason',1000);
    return this.tx(()=>{
      const w=this.work(c,id);this.checkVersion(w,version);requireThat(w.status==='IN_PROGRESS','TRANSITION','Materials can only be returned during in-progress work');
      const issue=this.db.prepare("SELECT * FROM stock_movements WHERE tenant=? AND work=? AND id=? AND kind='ISSUE'").get(c.tenantId,w.id,field(input.issue,'Original issue')) as Row|undefined;
      requireThat(issue,'NOT_FOUND','Original issue not found for this work');
      const p=this.part(c,issue.part);requireThat(p.site===w.site,'NOT_FOUND','Part not found at this work site');this.checkVersion(p,input.partVersion);
      const returned=(this.db.prepare("SELECT COALESCE(SUM(quantity),0) AS n FROM stock_movements WHERE tenant=? AND issue_id=? AND kind='RETURN'").get(c.tenantId,issue.id) as Row).n;
      requireThat(quantity<=issue.quantity-returned,'CONFLICT','Return exceeds quantity remaining on original issue');
      const r=this.movement(c,p,'RETURN',quantity,reason,w.id,issue.id);
      this.db.prepare('UPDATE work SET version=version+1 WHERE tenant=? AND id=?').run(c.tenantId,w.id);
      return {...r,work:this.work(c,id)};
    });
  }
  stockHistory(c:Context){
    this.ctx(c,['ADMIN','SUPERVISOR','DISPATCHER','AUDITOR']);
    return (this.db.prepare('SELECT m.*,p.sku,p.name,p.unit FROM stock_movements m JOIN spare_parts p ON p.tenant=m.tenant AND p.id=m.part WHERE m.tenant=? ORDER BY m.seq DESC LIMIT 2000').all(c.tenantId) as Row[]).filter(r=>c.sites==='*'||c.sites.includes(r.site));
  }
  workMaterials(c:Context,id:string){
    this.work(c,id);
    return (this.db.prepare("SELECT m.*,p.sku,p.name,p.unit,CASE WHEN m.kind='ISSUE' THEN m.quantity-(SELECT COALESCE(SUM(r.quantity),0) FROM stock_movements r WHERE r.tenant=m.tenant AND r.issue_id=m.id AND r.kind='RETURN') ELSE 0 END AS returnable FROM stock_movements m JOIN spare_parts p ON p.tenant=m.tenant AND p.id=m.part WHERE m.tenant=? AND m.work=? ORDER BY m.seq").all(c.tenantId,id) as Row[]);
  }
  // Commercial records are site-scoped; vendor access is internal only.
  private commercial(c:Context,table:'fm_vendors'|'fm_contracts'|'fm_engagements'|'fm_purchase_requests',id:string):Row{
    this.ctx(c,['ADMIN','SUPERVISOR','DISPATCHER','AUDITOR']);
    const r=this.db.prepare('SELECT * FROM '+table+' WHERE tenant=? AND id=?').get(c.tenantId,field(id,'record')) as Row|undefined;
    requireThat(r,'NOT_FOUND','Record not found');this.scope(c,r.site);return r;
  }
  private vendorFor(c:Context,id:string,site:string,kind:'SUPPLIER'|'CONTRACTOR'){
    const v=this.commercial(c,'fm_vendors',id);
    requireThat(v.site===site,'NOT_FOUND','Vendor not available at this site');
    requireThat(v.active===1&&(v.kind===kind||v.kind==='BOTH'),'VALIDATION','Select an active eligible vendor');return v;
  }
  registerVendor(c:Context,input:{site:string;code:string;name:string;kind:'CONTRACTOR'|'SUPPLIER'|'BOTH';contact:string}){
    this.ctx(c,['ADMIN','SUPERVISOR']);const code=field(input.code,'Vendor code',80).toUpperCase(),name=field(input.name,'Vendor name'),
      kind=member(input.kind,['CONTRACTOR','SUPPLIER','BOTH'] as const,'vendor kind'),contact=field(input.contact,'Business contact',500),id=randomUUID();
    return this.tx(()=>{const s=this.lookup(c,'locations',input.site);requireThat(s.kind==='SITE','VALIDATION','Select a site');
      requireThat(!this.db.prepare('SELECT 1 FROM fm_vendors WHERE tenant=? AND site=? AND code=?').get(c.tenantId,s.id,code),'CONFLICT','Vendor code already exists at this site');
      this.db.prepare('INSERT INTO fm_vendors(tenant,id,site,code,name,contact,kind) VALUES(?,?,?,?,?,?,?)').run(c.tenantId,id,s.id,code,name,contact,kind);
      this.log(c,s.id,id,'VENDOR_REGISTERED',{code,name,kind});return this.commercial(c,'fm_vendors',id);
    });
  }
  setVendorActive(c:Context,id:string,version:number,input:{active:boolean;reason:string}){
    this.ctx(c,['ADMIN','SUPERVISOR']);const reason=field(input.reason,'Reason',1000);
    requireThat(typeof input.active==='boolean','VALIDATION','Active flag required');
    return this.tx(()=>{const v=this.commercial(c,'fm_vendors',id);this.checkVersion(v,version);
      requireThat(v.active!==Number(input.active),'VALIDATION','Vendor status unchanged');
      this.db.prepare('UPDATE fm_vendors SET active=?,version=version+1 WHERE tenant=? AND id=?').run(Number(input.active),c.tenantId,id);
      this.log(c,v.site,id,'VENDOR_STATUS_CHANGED',{active:input.active,reason});return this.commercial(c,'fm_vendors',id);
    });
  }
  vendors(c:Context){
    this.ctx(c,['ADMIN','SUPERVISOR','DISPATCHER','AUDITOR']);
    return (this.db.prepare('SELECT * FROM fm_vendors WHERE tenant=? ORDER BY code,site').all(c.tenantId) as Row[]).filter(r=>c.sites==='*'||c.sites.includes(r.site)).map(v=>({...v,compliance:this.providerCompliance(c,v)}));
  }
  addContract(c:Context,input:{vendor:string;reference:string;title:string;scope:string;starts:string;ends:string;responseMinutes:number;resolutionMinutes:number;calendarVersion?:number}){
    this.ctx(c,['ADMIN','SUPERVISOR']);const id=randomUUID(),reference=field(input.reference,'Contract reference',80).toUpperCase(),title=field(input.title,'Contract title'),scope=field(input.scope,'Service scope',2000);
    const starts=day(input.starts),ends=day(input.ends),a=input.responseMinutes,b=input.resolutionMinutes;
    requireThat(starts<=ends,'VALIDATION','Contract end must not precede start');
    requireThat(Number.isSafeInteger(a)&&Number.isSafeInteger(b)&&a>0&&b>=a&&b<=525600,'VALIDATION','Invalid elapsed SLA minutes');
    return this.tx(()=>{const v=this.commercial(c,'fm_vendors',input.vendor);this.vendorFor(c,v.id,v.site,'CONTRACTOR');
      requireThat(!this.db.prepare('SELECT 1 FROM fm_contracts WHERE tenant=? AND site=? AND reference=?').get(c.tenantId,v.site,reference),'CONFLICT','Contract reference already exists');
      const calendarVersion=input.calendarVersion??null;if(calendarVersion!==null)this.businessCalendar(c,v.site,calendarVersion);
      this.db.prepare('INSERT INTO fm_contracts VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(c.tenantId,id,v.site,v.id,reference,title,scope,starts,ends,a,b);if(calendarVersion!==null)this.db.prepare('INSERT INTO fm_contract_calendar VALUES(?,?,?,?)').run(c.tenantId,id,v.site,calendarVersion);
      this.log(c,v.site,id,'CONTRACT_REGISTERED',{vendor:v.id,reference,starts,ends,responseMinutes:a,resolutionMinutes:b,calendarVersion});return this.commercial(c,'fm_contracts',id);
    });
  }
  contracts(c:Context){
    this.ctx(c,['ADMIN','SUPERVISOR','DISPATCHER','AUDITOR']);
    return (this.db.prepare('SELECT x.*,v.name AS vendor_name,v.active AS vendor_active FROM fm_contracts x JOIN fm_vendors v ON v.tenant=x.tenant AND v.id=x.vendor WHERE x.tenant=? ORDER BY x.ends,x.reference').all(c.tenantId) as Row[])
      .filter(r=>c.sites==='*'||c.sites.includes(r.site)).map(r=>{const date=localDay(this.clock(),this.siteZone(c,r.site));return {...r,calendar_version:this.contractCalendarVersion(c,r.id),compliance_status:this.providerCompliance(c,this.commercial(c,'fm_vendors',r.vendor)).status,status:date<r.starts?'FUTURE':date>r.ends?'EXPIRED':r.vendor_active?'ACTIVE':'INACTIVE_VENDOR',days_remaining:Math.round((Date.parse(r.ends)-Date.parse(date))/86400000)}});
  }
  referContractor(c:Context,workId:string,version:number,input:{contract:string;reason:string}){
    this.ctx(c,['ADMIN','SUPERVISOR','DISPATCHER']);const reason=field(input.reason,'Referral reason',1000),id=randomUUID();
    return this.tx(()=>{const w=this.work(c,workId);this.checkVersion(w,version);
      requireThat(['ASSIGNED','IN_PROGRESS','ON_HOLD'].includes(w.status),'TRANSITION','Work must be open for referral');
      const x=this.commercial(c,'fm_contracts',input.contract);requireThat(x.site===w.site,'NOT_FOUND','Contract not available at work site');const vendor=this.vendorFor(c,x.vendor,w.site,'CONTRACTOR');const compliance=this.providerCompliance(c,vendor);
      requireThat(compliance.missing.length===0,'DENIED','Contractor compliance requirements not met: '+compliance.missing.join(', '));
      const now=this.clock(),date=localDay(now,this.siteZone(c,w.site));
      requireThat(date>=x.starts&&date<=x.ends,'VALIDATION','Contract is not in effect at the work site');
      requireThat(!this.db.prepare('SELECT 1 FROM fm_engagements WHERE tenant=? AND work=?').get(c.tenantId,w.id),'CONFLICT','Work already has a contractor referral');
      const calendarVersion=this.contractCalendarVersion(c,x.id);const due=(minutes:number)=>this.deadline(c,w.site,now.toISOString(),minutes,calendarVersion);
      this.db.prepare('INSERT INTO fm_engagements(tenant,id,site,work,contract,opened,response_due,resolution_due,status) VALUES(?,?,?,?,?,?,?,?,?)').run(c.tenantId,id,w.site,w.id,x.id,now.toISOString(),due(x.response_min),due(x.resolution_min),'REFERRED');
      this.db.prepare('UPDATE work SET version=version+1 WHERE tenant=? AND id=?').run(c.tenantId,w.id);
      this.log(c,w.site,w.id,'CONTRACTOR_REFERRED',{engagement:id,contract:x.id,vendor:x.vendor,reason,calendarVersion,compliancePolicyVersion:compliance.policy?.version??null,credentialIds:compliance.credentials.filter(d=>d.status==='VALID'&&compliance.required.includes(d.kind)).map(d=>d.id)});return this.commercial(c,'fm_engagements',id);
    });
  }
  updateEngagement(c:Context,id:string,version:number,input:{action:'ACKNOWLEDGE'|'COMPLETE'|'CANCEL';note:string}){
    this.ctx(c,['ADMIN','SUPERVISOR','DISPATCHER']);const action=member(input.action,['ACKNOWLEDGE','COMPLETE','CANCEL'] as const,'engagement action'),note=field(input.note,'Service evidence / note',1000);
    return this.tx(()=>{const e=this.commercial(c,'fm_engagements',id);this.checkVersion(e,version);
      requireThat(action==='ACKNOWLEDGE'?e.status==='REFERRED':action==='COMPLETE'?e.status==='ACKNOWLEDGED':['REFERRED','ACKNOWLEDGED'].includes(e.status),'TRANSITION','Invalid contractor service transition');
      const stamp=this.time(),status=action==='ACKNOWLEDGE'?'ACKNOWLEDGED':action==='COMPLETE'?'COMPLETED':'CANCELED';
      this.db.prepare('UPDATE fm_engagements SET status=?,acknowledged=?,completed=?,version=version+1 WHERE tenant=? AND id=?').run(status,action==='ACKNOWLEDGE'?stamp:e.acknowledged,action==='COMPLETE'?stamp:e.completed,c.tenantId,id);
      this.log(c,e.site,e.work,'CONTRACTOR_'+status,{engagement:id,contract:e.contract,note});return this.commercial(c,'fm_engagements',id);
    });
  }
  engagements(c:Context){
    this.ctx(c,['ADMIN','SUPERVISOR','DISPATCHER','AUDITOR']);
    return (this.db.prepare('SELECT e.*,x.reference AS contract_ref,v.name AS vendor_name FROM fm_engagements e JOIN fm_contracts x ON x.tenant=e.tenant AND x.id=e.contract JOIN fm_vendors v ON v.tenant=x.tenant AND v.id=x.vendor WHERE e.tenant=? ORDER BY e.opened DESC').all(c.tenantId) as Row[])
      .filter(r=>c.sites==='*'||c.sites.includes(r.site)).map(r=>({...r,calendar_version:this.contractCalendarVersion(c,r.contract),response_breach:r.status!=='CANCELED'&&(r.acknowledged??this.time())>r.response_due,resolution_breach:r.status!=='CANCELED'&&(r.completed??this.time())>r.resolution_due}));
  }
  createPurchase(c:Context,input:{part:string;vendor:string;quantity:number;unitMinor:number;currency:string;reason:string}){
    this.ctx(c,['ADMIN','SUPERVISOR','DISPATCHER']);const quantity=this.quantity(input.quantity),unit=input.unitMinor,currency=member(input.currency,['CAD','USD','EUR','GBP'] as const,'currency'),
      reason=field(input.reason,'Purchase justification',1000),id=randomUUID();
    requireThat(Number.isSafeInteger(unit)&&unit>=0&&unit<=1000000000&&Number.isSafeInteger(unit*quantity),'VALIDATION','Estimated cost exceeds safe range');
    return this.tx(()=>{const p=this.part(c,input.part),v=this.vendorFor(c,input.vendor,p.site,'SUPPLIER');
      this.db.prepare('INSERT INTO fm_purchase_requests(tenant,id,site,part,vendor,quantity,unit_minor,currency,reason,created_by,created,status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(c.tenantId,id,p.site,p.id,v.id,quantity,unit,currency,reason,c.actorId,this.time(),'SUBMITTED');
      this.log(c,p.site,id,'PURCHASE_SUBMITTED',{part:p.id,vendor:v.id,quantity,unitMinor:unit,currency,reason});return this.commercial(c,'fm_purchase_requests',id);
    });
  }
  advancePurchase(c:Context,id:string,version:number,input:{action:'APPROVE'|'REJECT'|'ORDER'|'CANCEL';note:string;orderRef?:string}){
    this.ctx(c,['ADMIN','SUPERVISOR','DISPATCHER']);const action=member(input.action,['APPROVE','REJECT','ORDER','CANCEL'] as const,'purchase action'),note=field(input.note,'Reason / note',1000);
    return this.tx(()=>{const p=this.commercial(c,'fm_purchase_requests',id);this.checkVersion(p,version);
      let status:string,orderRef=p.order_ref,decisionBy=p.decision_by,decisionAt=p.decision_at;
      if(action==='APPROVE'||action==='REJECT'){
        requireThat(['ADMIN','SUPERVISOR'].includes(c.role)&&c.actorId!==p.created_by,'DENIED','Independent supervisor or administrator required');
        requireThat(p.status==='SUBMITTED','TRANSITION','Purchase not pending approval');status=action==='APPROVE'?'APPROVED':'REJECTED';
        if(action==='APPROVE')this.vendorFor(c,p.vendor,p.site,'SUPPLIER');decisionBy=c.actorId;decisionAt=this.time();
      }else if(action==='ORDER'){
        requireThat(p.status==='APPROVED','TRANSITION','Purchase must be approved before ordering');this.vendorFor(c,p.vendor,p.site,'SUPPLIER');
        orderRef=field(input.orderRef,'External order reference',80).toUpperCase();
        requireThat(!this.db.prepare('SELECT 1 FROM fm_purchase_requests WHERE tenant=? AND site=? AND order_ref=?').get(c.tenantId,p.site,orderRef),'CONFLICT','Order reference already exists at this site');status='ORDERED';
      }else{
        requireThat(['ADMIN','SUPERVISOR'].includes(c.role)||p.created_by===c.actorId,'DENIED','Only requester or management may cancel');
        requireThat(['SUBMITTED','APPROVED'].includes(p.status),'TRANSITION','Only a purchase not yet ordered may be canceled');status='CANCELED';
      }
      this.db.prepare('UPDATE fm_purchase_requests SET status=?,decision_by=?,decision_at=?,order_ref=?,version=version+1 WHERE tenant=? AND id=?').run(status,decisionBy,decisionAt,orderRef,c.tenantId,id);
      this.log(c,p.site,id,'PURCHASE_'+status,{note,orderRef});return this.commercial(c,'fm_purchase_requests',id);
    });
  }
  receivePurchase(c:Context,id:string,version:number,input:{partVersion:number;quantity:number;reference:string}){
    this.ctx(c,['ADMIN','SUPERVISOR']);const quantity=this.quantity(input.quantity),reference=field(input.reference,'Delivery reference',80).toUpperCase();
    return this.tx(()=>{const p=this.commercial(c,'fm_purchase_requests',id);this.checkVersion(p,version);
      requireThat(['ORDERED','PART_RECEIVED'].includes(p.status),'TRANSITION','Only ordered purchases can receive stock');
      requireThat(!this.db.prepare('SELECT 1 FROM fm_purchase_receipts WHERE tenant=? AND purchase=? AND reference=?').get(c.tenantId,id,reference),'CONFLICT','Delivery reference has already been received');
      requireThat(quantity<=p.quantity-p.received,'CONFLICT','Receipt exceeds remaining ordered quantity');
      const part=this.part(c,p.part);requireThat(part.site===p.site,'NOT_FOUND','Part not available at this site');this.checkVersion(part,input.partVersion);
      const movement=this.movement(c,part,'RECEIPT',quantity,'Purchase '+p.order_ref+' / delivery '+reference);
      const rid=randomUUID(),received=p.received+quantity,status=received===p.quantity?'RECEIVED':'PART_RECEIVED';
      this.db.prepare('INSERT INTO fm_purchase_receipts VALUES(?,?,?,?,?,?,?,?)').run(c.tenantId,rid,id,reference,quantity,movement.id,c.actorId,this.time());
      this.db.prepare('UPDATE fm_purchase_requests SET received=?,status=?,version=version+1 WHERE tenant=? AND id=?').run(received,status,c.tenantId,id);
      this.log(c,p.site,id,'PURCHASE_RECEIPT',{receipt:rid,movement:movement.id,reference,quantity,received,status});
      return {purchase:this.commercial(c,'fm_purchase_requests',id),part:movement.part,receipt:rid,movement:movement.id};
    });
  }
  purchases(c:Context){
    this.ctx(c,['ADMIN','SUPERVISOR','DISPATCHER','AUDITOR']);
    return (this.db.prepare('SELECT p.*,v.name AS vendor_name,s.sku,s.name AS part_name FROM fm_purchase_requests p JOIN fm_vendors v ON v.tenant=p.tenant AND v.id=p.vendor JOIN spare_parts s ON s.tenant=p.tenant AND s.id=p.part WHERE p.tenant=? ORDER BY p.created DESC,p.id').all(c.tenantId) as Row[])
      .filter(r=>c.sites==='*'||c.sites.includes(r.site)).map(r=>({...r,estimate_minor:r.quantity*r.unit_minor,receipts:this.db.prepare('SELECT id,reference,quantity,movement,actor,at FROM fm_purchase_receipts WHERE tenant=? AND purchase=? ORDER BY at,id').all(c.tenantId,r.id)}));
  }
  addEvidence(c:Context,id:string,version:number,input:{filename:string;mime:string;description:string;base64:string}){
    this.ctx(c,['TECHNICIAN']);
    const filename=field(input.filename,'filename',120),mime=member(input.mime,['image/png','image/jpeg','application/pdf'] as const,'evidence type'),description=field(input.description,'evidence description',500);
    requireThat(/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,119}$/.test(filename)&&!filename.includes('..'),'VALIDATION','Filename must use letters, numbers, spaces, dots, underscores or hyphens');
    const extensions={'image/png':/\.png$/i,'image/jpeg':/\.jpe?g$/i,'application/pdf':/\.pdf$/i};
    requireThat(extensions[mime].test(filename),'VALIDATION','Filename extension does not match evidence type');
    requireThat(typeof input.base64==='string'&&input.base64.length<=1398104&&input.base64.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(input.base64),'VALIDATION','Use base64 evidence of up to 1 MiB');
    const content=Buffer.from(input.base64,'base64');
    requireThat(content.length>0&&content.length<=1048576&&content.toString('base64')===input.base64,'VALIDATION','Invalid or oversized evidence');
    const recognized=mime==='image/png'?content.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')):mime==='image/jpeg'?content.subarray(0,3).equals(Buffer.from('ffd8ff','hex')):content.subarray(0,5).equals(Buffer.from('%PDF-'));
    requireThat(recognized,'VALIDATION','Evidence signature does not match declared type');
    const hash=createHash('sha256').update(content).digest('hex');
    return this.tx(()=>{
      const w=this.work(c,id);this.checkVersion(w,version);requireThat(w.status==='IN_PROGRESS','TRANSITION','Evidence may be attached only to in-progress work');
      const count=this.db.prepare('SELECT COUNT(*) AS n FROM work_evidence WHERE tenant=? AND work=?').get(c.tenantId,id) as Row;
      requireThat(count.n<10,'VALIDATION','Maximum 10 evidence files per work order');
      requireThat(!this.db.prepare('SELECT 1 FROM work_evidence WHERE tenant=? AND work=? AND sha256=?').get(c.tenantId,id,hash),'CONFLICT','This file is already attached');
      const eid=randomUUID();
      this.db.prepare('INSERT INTO work_evidence VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(c.tenantId,eid,id,filename,mime,content.length,hash,description,c.actorId,this.time(),content);
      this.db.prepare('UPDATE work SET version=version+1 WHERE tenant=? AND id=?').run(c.tenantId,id);
      this.log(c,w.site,id,'WORK_EVIDENCE_ATTACHED',{id:eid,filename,mime,bytes:content.length,sha256:hash,description});
      return {id:eid,sha256:hash,bytes:content.length,work:this.work(c,id)};
    });
  }
  evidence(c:Context,work:string){
    this.work(c,work);
    return this.db.prepare('SELECT id,filename,mime,bytes,sha256,description,actor,at FROM work_evidence WHERE tenant=? AND work=? ORDER BY at,id').all(c.tenantId,work);
  }
  evidenceFile(c:Context,work:string,id:string){
    this.work(c,work);
    const row=this.db.prepare('SELECT filename,mime,bytes,sha256,content FROM work_evidence WHERE tenant=? AND work=? AND id=?').get(c.tenantId,work,field(id,'evidence ID')) as Row|undefined;
    requireThat(row,'NOT_FOUND','Evidence not found');const data=Buffer.from(row.content);
    requireThat(data.length===row.bytes&&createHash('sha256').update(data).digest('hex')===row.sha256,'CONFLICT','Evidence integrity check failed');
    return {...row,content:data};
  }
  occurrences(c:Context){this.ctx(c,['ADMIN','SUPERVISOR','DISPATCHER','AUDITOR','TECHNICIAN']);return this.orders(c).filter(w=>w.pm);}
  checklist(c:Context,id:string){
    const w=this.work(c,id);
    const v=this.db.prepare('SELECT v.checklist FROM pm_occurrences o JOIN pm_versions v ON o.tenant=v.tenant AND o.plan=v.plan AND o.version=v.version WHERE o.tenant=? AND o.work=?').get(c.tenantId,id) as Row|undefined;
    if(!v)return [];
    const rows=this.db.prepare('SELECT r.*,f.request AS followup FROM checklist_results r LEFT JOIN inspection_followups f ON r.tenant=f.tenant AND r.work=f.work AND r.item=f.item AND r.attempt=f.attempt WHERE r.tenant=? AND r.work=? ORDER BY attempt DESC').all(c.tenantId,id) as Row[];
    return (JSON.parse(v.checklist) as string[]).map((label,index)=>{const last=rows.find(r=>r.item===index);const reset=this.db.prepare('SELECT minimum_attempt FROM checklist_reset WHERE tenant=? AND work=? AND item=?').get(c.tenantId,id,index) as Row|undefined;const result=last&&last.attempt>(reset?.minimum_attempt??0)?last:undefined;return {index,label,result:result?.result??null,note:result?.note??null,attempt:last?.attempt??0,followup:result?.followup??null,history:rows.filter(r=>r.item===index)}});
  }
  checkItem(c:Context,id:string,version:number,input:{item:number;result:'PASS'|'FAIL'|'NA';note:string}){
    this.ctx(c,['TECHNICIAN']);const result=member(input.result,['PASS','FAIL','NA'] as const,'inspection result'),note=field(input.note,'inspection note',1000);
    return this.tx(()=>{const w=this.work(c,id);this.checkVersion(w,version);requireThat(w.status==='IN_PROGRESS','TRANSITION','Work must be in progress');
      const item=this.checklist(c,id).find(x=>x.index===input.item);requireThat(item,'VALIDATION','Unknown checklist item');
      const attempt=item.attempt+1;
      this.db.prepare('INSERT INTO checklist_results VALUES(?,?,?,?,?,?,?,?)').run(c.tenantId,id,item.index,attempt,result,note,c.actorId,this.time());
      let followup:string|null=null;
      if(result==='FAIL'){
        followup=randomUUID();this.db.prepare('INSERT INTO requests(tenant,id,site,location,asset,requester,description,created,status) VALUES(?,?,?,?,?,?,?,?,?)').run(c.tenantId,followup,w.site,w.location,w.asset,c.actorId,'Corrective follow-up: '+item.label+' — '+note,this.time(),'SUBMITTED');
        this.db.prepare('INSERT INTO inspection_followups VALUES(?,?,?,?,?)').run(c.tenantId,id,item.index,attempt,followup);
        this.log(c,w.site,followup,'INSPECTION_FOLLOWUP_SUBMITTED',{work:id,item:item.index,attempt});
      }
      this.db.prepare('UPDATE work SET version=version+1 WHERE tenant=? AND id=?').run(c.tenantId,id);
      this.log(c,w.site,id,'CHECKLIST_RESULT',{item:item.index,attempt,result,note,followup});
      return {work:this.work(c,id),checklist:this.checklist(c,id),followup};
    });
  }
  inspections(c:Context){
    this.ctx(c,['ADMIN','DISPATCHER','TECHNICIAN','SUPERVISOR','AUDITOR']);
    return this.occurrences(c).map(w=>({...w,checklist:this.checklist(c,w.id)}));
  }
  addCost(c:Context,id:string,version:number,input:{kind:'LABOR'|'MATERIAL'|'OTHER';description:string;minutes?:number;amountMinor:number;currency:string}){
    this.ctx(c,['TECHNICIAN']);const kind=member(input.kind,['LABOR','MATERIAL','OTHER'] as const,'cost kind'),description=field(input.description,'description',500);
    const currency=field(input.currency,'currency',3);requireThat(/^[A-Z]{3}$/.test(currency),'VALIDATION','Currency code must be three uppercase letters');
    requireThat(Number.isSafeInteger(input.amountMinor)&&input.amountMinor>=0&&input.amountMinor<=1000000000,'VALIDATION','Invalid minor-unit amount');
    const minutes=kind==='LABOR'?input.minutes:null;requireThat(kind!=='LABOR'||Number.isSafeInteger(minutes)&&minutes!>0&&minutes!<=10080,'VALIDATION','Labor minutes must be 1–10080');
    return this.tx(()=>{const w=this.work(c,id);this.checkVersion(w,version);requireThat(w.status==='IN_PROGRESS','TRANSITION','Work must be in progress');
      const cid=randomUUID();this.db.prepare('INSERT INTO work_costs VALUES(?,?,?,?,?,?,?,?,?,?)').run(c.tenantId,cid,id,kind,description,minutes as number|null,input.amountMinor,currency,c.actorId,this.time());
      this.db.prepare('UPDATE work SET version=version+1 WHERE tenant=? AND id=?').run(c.tenantId,id);this.log(c,w.site,id,'COST_RECORDED',{id:cid,kind,minutes,amountMinor:input.amountMinor,currency});
      return this.work(c,id);
    });
  }
  costs(c:Context,id:string){this.work(c,id);return this.db.prepare('SELECT * FROM work_costs WHERE tenant=? AND work=? ORDER BY at,id').all(c.tenantId,id);}
  report(c:Context){
    this.ctx(c,['ADMIN','SUPERVISOR','DISPATCHER','AUDITOR']);const rows=this.orders(c),costs:Record<string,number>={},byPriority:Record<string,number>={},byStatus:Record<string,number>={};
    let laborMinutes=0,pmDue=0,pmOnTime=0,failedOpen=0,responseBreach=0,resolutionBreach=0;
    for(const w of rows){byPriority[w.priority]=(byPriority[w.priority]??0)+1;byStatus[w.status]=(byStatus[w.status]??0)+1;
      for(const l of this.costs(c,w.id) as Row[]){costs[l.currency]=(costs[l.currency]??0)+l.amount_minor;laborMinutes+=l.minutes??0}
      if(w.pm&&w.due<=this.time()&&w.status!=='CANCELED'){pmDue++;if(w.closed_at&&w.closed_at<=w.due)pmOnTime++}
      for(const item of this.checklist(c,w.id))for(const evidence of item.history)if(evidence.result==='FAIL'&&evidence.followup){
        const related=this.db.prepare('SELECT status FROM work WHERE tenant=? AND request=?').get(c.tenantId,evidence.followup) as Row|undefined;
        if(!related||related.status!=='CLOSED')failedOpen++;
      }
      const sla=w.sla as Row|null;if(sla&&sla.first_response>sla.response_due)responseBreach++;
      if(w.status!=='CANCELED'&&(w.closed_at??this.time())>w.due)resolutionBreach++;
    }
    return {...this.summary(c),byPriority,byStatus,costs,laborMinutes,pmDue,pmOnTime,failedOpen,responseBreach,resolutionBreach};
  }
  auditAll(c:Context){this.ctx(c,['ADMIN','SUPERVISOR','AUDITOR','DISPATCHER']);return (this.db.prepare('SELECT seq,site,actor,record,action,at,details FROM audit WHERE tenant=? ORDER BY seq DESC LIMIT 2000').all(c.tenantId) as Row[]).filter(r=>c.sites==='*'||c.sites.includes(r.site));}

  private assetPreview(c:Context,text:string){
    this.ctx(c,['ADMIN','SUPERVISOR']);
    const data=csvRows(text),seen=new Set<string>();
    const rows=data.map((row,index)=>{
      const [locationCode,tag,name,category,manufacturer,model,serial,conditionText]=row.map(x=>x.trim());
      const issues:string[]=[];let location:Row|undefined,condition:number|null=null;
      if(row.length!==8)issues.push('Expected 8 fields');
      if(!locationCode||!tag||!name||!category||tag.length>80||name.length>200||category.length>200||[manufacturer,model,serial].some(x=>x&&x.length>200))issues.push('Missing or invalid required field');
      if(conditionText){condition=Number(conditionText);if(!/^[1-5]$/.test(conditionText))issues.push('Condition must be 1–5 or empty')}
      location=this.db.prepare('SELECT * FROM locations WHERE tenant=? AND code=?').get(c.tenantId,locationCode??'') as Row|undefined;
      if(!location||!(c.sites==='*'||c.sites.includes(location.site)))issues.push('Location unavailable');
      if(seen.has(tag)||this.db.prepare('SELECT 1 FROM assets WHERE tenant=? AND tag=?').get(c.tenantId,tag??''))issues.push('Duplicate tag');
      seen.add(tag);
      return {row:index+2,tag,name,category,manufacturer:manufacturer||null,model:model||null,serial:serial||null,condition,location:location?.id??null,site:location?.site??null,issues}
    });
    const digest=createHash('sha256').update(text).digest('hex');
    return {digest,rows,valid:rows.every(r=>r.issues.length===0)};
  }
  previewImport(c:Context,text:string){const p=this.assetPreview(c,text);return {...p,rows:p.rows.map(({site,location,...r})=>r)};}
  commitImport(c:Context,text:string,digest:string){
    this.ctx(c,['ADMIN','SUPERVISOR']);requireThat(typeof text==='string'&&createHash('sha256').update(text).digest('hex')===digest,'CONFLICT','CSV digest changed; preview again');
    return this.tx(()=>{
      const prior=this.db.prepare('SELECT result FROM import_receipts WHERE tenant=? AND digest=?').get(c.tenantId,digest) as Row|undefined;
      if(prior){const result=JSON.parse(prior.result);requireThat(result.sites.every((site:string)=>c.sites==='*'||c.sites.includes(site)),'NOT_FOUND','Receipt unavailable');return {...result,replayed:true}}
      const p=this.assetPreview(c,text);requireThat(p.valid,'VALIDATION','Invalid CSV rows; preview again');
      const ids:string[]=[],sites=new Set<string>();
      for(const r of p.rows){const id=randomUUID();ids.push(id);sites.add(r.site!);
        this.db.prepare('INSERT INTO assets(tenant,id,site,location,tag,name,category,status,manufacturer,model,serial,condition) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(c.tenantId,id,r.site,r.location,r.tag,r.name,r.category,'ACTIVE',r.manufacturer,r.model,r.serial,r.condition);
        this.log(c,r.site!,id,'ASSET_IMPORTED',{tag:r.tag,digest,row:r.row});
      }
      const result={created:ids.length,ids,sites:[...sites],replayed:false};
      this.db.prepare('INSERT INTO import_receipts VALUES(?,?,?,?,?)').run(c.tenantId,digest,c.actorId,this.time(),JSON.stringify(result));return result;
    });
  }
}
