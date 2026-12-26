import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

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
  private lookup(c:Context,table:'locations'|'assets'|'requests'|'work',id:string):Row{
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
      if(input.asset){const a=this.lookup(c,'assets',input.asset);requireThat(a.location===l.id,'VALIDATION','Asset must match request location');asset=a.id}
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
  assign(c:Context,id:string,version:number,input:{assignee:string;priority:Priority;due:string}){
    this.ctx(c,['DISPATCHER','SUPERVISOR']);const assignee=field(input.assignee,'assignee'),priority=member(input.priority,['P1','P2','P3','P4'] as const,'priority');
    const due=field(input.due,'due timestamp');requireThat(Number.isFinite(Date.parse(due))&&new Date(due).toISOString()===due&&Date.parse(due)>this.clock().getTime(),'VALIDATION','Due must be a future canonical UTC timestamp');
    return this.tx(()=>{
      const r=this.lookup(c,'requests',id);this.checkVersion(r,version);
      requireThat(r.status==='SUBMITTED','TRANSITION','Request already triaged');
      // Fail closed unless the injected directory authorizer confirms tenant/site technician membership.
      requireThat(this.canAssign(c.tenantId,r.site,assignee),'DENIED','Assignee not authorized for this site');
      const wid=randomUUID();
      this.db.prepare('INSERT INTO work(tenant,id,site,request,location,asset,assignee,priority,status,created,due) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(c.tenantId,wid,r.site,r.id,r.location,r.asset,assignee,priority,'ASSIGNED',this.time(),due);
      this.db.prepare("UPDATE requests SET status='ACCEPTED',version=version+1 WHERE tenant=? AND id=?").run(c.tenantId,id);
      this.log(c,r.site,id,'REQUEST_ACCEPTED',{workId:wid});this.log(c,r.site,wid,'WORK_ASSIGNED',{assignee,priority,due,request:id});
      return this.lookup(c,'work',wid);
    });
  }
  work(c:Context,id:string){
    this.ctx(c,['ADMIN','DISPATCHER','TECHNICIAN','SUPERVISOR','AUDITOR']);const w=this.lookup(c,'work',id);
    if(c.role==='TECHNICIAN')requireThat(w.assignee===c.actorId,'NOT_FOUND','Record not found');
    return w;
  }
  transition(c:Context,id:string,version:number,action:Transition,reason:string){
    this.ctx(c,['TECHNICIAN','DISPATCHER','SUPERVISOR']);member(action,['START','HOLD','RESUME','COMPLETE','RETURN','CLOSE','CANCEL','REOPEN'] as const,'transition');const why=field(reason,'reason or work note',2000);
    return this.tx(()=>{
      const w=this.work(c,id);this.checkVersion(w,version);
      const target=next[w.status as Status]?.[action];requireThat(target,'TRANSITION','Invalid work transition');
      if(['START','HOLD','RESUME','COMPLETE'].includes(action))requireThat(c.role==='TECHNICIAN'&&c.actorId===w.assignee,'DENIED','Assigned technician required');
      else if(action==='CANCEL')requireThat(['DISPATCHER','SUPERVISOR'].includes(c.role),'DENIED','Dispatcher or supervisor required');
      else requireThat(c.role==='SUPERVISOR','DENIED','Supervisor required');
      if(action==='CLOSE')requireThat(w.completed_by&&w.completed_by!==c.actorId,'DENIED','Independent completion reviewer required');
      const completedBy=action==='COMPLETE'?c.actorId:['RETURN','REOPEN'].includes(action)?null:w.completed_by;
      const completedAt=action==='COMPLETE'?this.time():['RETURN','REOPEN'].includes(action)?null:w.completed_at;
      const closedAt=action==='CLOSE'?this.time():action==='REOPEN'?null:w.closed_at;
      this.db.prepare('UPDATE work SET status=?,completed_by=?,completed_at=?,closed_at=?,version=version+1 WHERE tenant=? AND id=?').run(target,completedBy,completedAt,closedAt,c.tenantId,id);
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
}
