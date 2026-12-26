import {createHash,randomUUID} from 'node:crypto';
import {FMError,type Context,type Role} from './fm.ts';
import {check,identifier,uuid} from './estate-snapshot.ts';
import {type EstateProvider,type ProviderFactory,type Parameter,withProvider} from './estate-sql.ts';
import {calendarInput,businessDeadline,type BusinessCalendar} from './business-calendar.ts';

export type Priority='P1'|'P2'|'P3'|'P4';
type RequestStatus='SUBMITTED'|'ACCEPTED'|'REJECTED';
type WorkStatus='ASSIGNED'|'IN_PROGRESS'|'ON_HOLD'|'COMPLETED'|'CLOSED'|'CANCELED';
export type Transition='START'|'HOLD'|'RESUME'|'COMPLETE'|'RETURN'|'CLOSE'|'CANCEL'|'REOPEN';
type RecordType='REQUEST'|'WORK';
type BaseRow={tenant:string;site:string;id:string;version:number};
export type PilotRequest=BaseRow&{location:string;asset:string|null;requester:string;description:string;status:RequestStatus;created:string;workId:string|null;workStatus:WorkStatus|null;due:string|null};
export type PilotWork=BaseRow&{request:string;assignee:string;priority:Priority;status:WorkStatus;created:string;responseDue:string;due:string;responded:string|null;completedBy:string|null;completedAt:string|null;closedAt:string|null;policySnapshot:string;location:string;asset:string|null;description:string};
export type PilotPolicy={id:string;version:number;responseMinutes:number;resolutionMinutes:number;calendarVersion:number|null;calendar:BusinessCalendar|null};
export interface PilotDirectory{
 // Resolve live tenant/site technician eligibility, not a submitted role or claim.
 canAssign(tenant:string,site:string,identity:string):Promise<boolean>;
 // Server-owned versioned priority policy, with explicit elapsed/business configuration.
 policy(tenant:string,site:string,priority:Priority):Promise<PilotPolicy|null>;
}
export type PilotResult={recordType:RecordType;id:string;version:number;status:RequestStatus|WorkStatus;replayed:boolean};
type CommandReceipt=Omit<PilotResult,'replayed'>&{digest:string};
type CommandBase={commandId:string};
export type Submit=CommandBase&{location:string;asset:string|null;description:string};
export type Assign=CommandBase&{id:string;version:number;assignee:string;priority:Priority};
export type Reject=CommandBase&{id:string;version:number;reason:string};
export type Reassign=CommandBase&{id:string;version:number;assignee:string;reason:string};
export type Change=CommandBase&{id:string;version:number;action:Transition;reason:string};
const managers:Role[]=['ADMIN','DISPATCHER','SUPERVISOR','AUDITOR'];
const readers:Role[]=[...managers,'TECHNICIAN','REQUESTER'];
const triage:Role[]=['DISPATCHER','SUPERVISOR'];
const submitRoles:Role[]=['ADMIN','DISPATCHER','SUPERVISOR','TECHNICIAN','REQUESTER'];
const workReaders:Role[]=[...managers,'TECHNICIAN'];
const next:Record<WorkStatus,Partial<Record<Transition,WorkStatus>>>={ASSIGNED:{START:'IN_PROGRESS',CANCEL:'CANCELED'},IN_PROGRESS:{HOLD:'ON_HOLD',COMPLETE:'COMPLETED',CANCEL:'CANCELED'},ON_HOLD:{RESUME:'IN_PROGRESS',CANCEL:'CANCELED'},COMPLETED:{RETURN:'IN_PROGRESS',CLOSE:'CLOSED',CANCEL:'CANCELED'},CLOSED:{REOPEN:'ASSIGNED'},CANCELED:{}};
const allowedTransitions=['START','HOLD','RESUME','COMPLETE','RETURN','CLOSE','CANCEL','REOPEN'] as const;
const techActions=['START','HOLD','RESUME','COMPLETE'];
const p=(v:Record<string,unknown>):Parameter[]=>Object.entries(v).map(([name,value])=>({name,value}));
const uid=(v:unknown,label:string)=>{check(uuid(v),'Invalid '+label);return v};
const text=(v:unknown,max:number,label:string)=>{check(typeof v==='string'&&v.trim().length>0&&v.trim().length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v),'Invalid '+label);return v.trim()};
const actor=(v:unknown)=>{check(identifier(v),'Invalid identity');return v};
const version=(v:unknown)=>{check(Number.isInteger(v)&&Number(v)>0&&Number(v)<2147483647,'Invalid version');return v as number};
const priority=(v:unknown)=>{check(['P1','P2','P3','P4'].includes(v as string),'Invalid priority');return v as Priority};
const action=(v:unknown)=>{check(allowedTransitions.includes(v as Transition),'Invalid transition');return v as Transition};
const dt=(value:string|null)=>value===null?null:new Date(value).toISOString().slice(0,23);
const date=(col:string)=>"CASE WHEN "+col+" IS NULL THEN NULL ELSE STUFF(CONVERT(char(23),"+col+",121),11,1,'T')+'Z' END";
const guid=(col:string)=>'LOWER(CONVERT(varchar(36),'+col+'))';
const scope=(alias:string)=>alias+'.TenantId=@tenant AND '+alias+'.SiteId=CONVERT(uniqueidentifier,@site)';
const prefix=(c:Context,site:string)=>({tenant:c.tenantId,site,actor:c.actorId});
const assertCount=(n:number)=>check(n===1,'Unexpected affected row count','CONFLICT');
function access(c:Context,site:string,roles:readonly Role[]){
 check(identifier(c.tenantId)&&identifier(c.actorId)&&uuid(site)&&roles.includes(c.role)&&(c.sites==='*'||c.sites.includes(site)),'Pilot operation not authorized','DENIED');
}
const ability=(a:Transition)=>techActions.includes(a)?['TECHNICIAN'] as Role[]:a==='CANCEL'?triage:['SUPERVISOR'] as Role[];
const requestCols='r.TenantId AS tenant,'+guid('r.SiteId')+' AS site,'+guid('r.Id')+' AS id,'+guid('r.LocationId')+' AS location,'+guid('r.AssetId')+' AS asset,r.Requester AS requester,r.Description AS description,r.Status AS status,'+date('r.CreatedUtc')+' AS created,r.Version AS version,'+guid('w.Id')+' AS workId,w.Status AS workStatus,'+date('w.ResolutionDueUtc')+' AS due';
const workCols='w.TenantId AS tenant,'+guid('w.SiteId')+' AS site,'+guid('w.Id')+' AS id,'+guid('w.RequestId')+' AS request,w.Assignee AS assignee,w.Priority AS priority,w.Status AS status,'+date('w.CreatedUtc')+' AS created,'+date('w.ResponseDueUtc')+' AS responseDue,'+date('w.ResolutionDueUtc')+' AS due,'+date('w.RespondedUtc')+' AS responded,w.CompletedBy AS completedBy,'+date('w.CompletedUtc')+' AS completedAt,'+date('w.ClosedUtc')+' AS closedAt,w.Version AS version,w.PolicySnapshot AS policySnapshot,'+guid('r.LocationId')+' AS location,'+guid('r.AssetId')+' AS asset,r.Description AS description';
const requestJoin=' FROM FMS.PilotRequest r LEFT JOIN FMS.PilotWork w ON r.TenantId=w.TenantId AND r.SiteId=w.SiteId AND r.Id=w.RequestId';
const workJoin=' FROM FMS.PilotWork w INNER JOIN FMS.PilotRequest r ON r.TenantId=w.TenantId AND r.SiteId=w.SiteId AND r.Id=w.RequestId';
const requestVisibility=(c:Context)=>c.role==='REQUESTER'?' AND r.Requester=@actor':c.role==='TECHNICIAN'?' AND (r.Requester=@actor OR w.Assignee=@actor)':'';
const workVisibility=(c:Context)=>c.role==='TECHNICIAN'?' AND w.Assignee=@actor':'';
function validRows<T extends BaseRow>(rows:T[],c:Context,site:string,bound:number):T[]{
 check(Array.isArray(rows)&&rows.length<=bound&&rows.every(r=>r.tenant===c.tenantId&&r.site===site&&uuid(r.id)&&Number.isInteger(r.version)&&r.version>0)&&new Set(rows.map(r=>r.id)).size===rows.length,'Repository scope violation','ERROR');return rows;
}
async function readRequest(db:EstateProvider,c:Context,site:string,id:string){
 const rows=validRows((await db.query<PilotRequest>('SELECT '+requestCols+requestJoin+' WHERE '+scope('r')+' AND r.Id=CONVERT(uniqueidentifier,@id)'+requestVisibility(c),p({...prefix(c,site),id}))).rows,c,site,1);
 check(rows.length===1,'Request not found','NOT_FOUND');
 if(c.role==='REQUESTER')check(rows[0].requester===c.actorId,'Request not found','NOT_FOUND');
 return rows[0];
}
async function readWork(db:EstateProvider,c:Context,site:string,id:string){
 const rows=validRows((await db.query<PilotWork>('SELECT '+workCols+workJoin+' WHERE '+scope('w')+' AND w.Id=CONVERT(uniqueidentifier,@id)'+workVisibility(c),p({...prefix(c,site),id}))).rows,c,site,1);
 check(rows.length===1,'Work not found','NOT_FOUND');
 if(c.role==='TECHNICIAN')check(rows[0].assignee===c.actorId,'Work not found','NOT_FOUND');
 return rows[0];
}
async function record(db:EstateProvider,c:Context,site:string,recordType:RecordType,id:string,action:string,now:string,detail:unknown){
 assertCount(await db.execute('INSERT FMS.PilotEvent(TenantId,SiteId,RecordId,RecordType,Actor,Action,AtUtc,Detail) VALUES(@tenant,@site,@id,@recordType,@actor,@action,CONVERT(datetime2(3),@now,126),@detail)',p({...prefix(c,site),id,recordType,action,now:dt(now),detail:JSON.stringify(detail)})));
}
const result=(recordType:RecordType,id:string,version:number,status:PilotResult['status']):Omit<PilotResult,'replayed'>=>({recordType,id,version,status});
function checkedPolicy(raw:PilotPolicy|null,zone:string){
 check(raw&&identifier(raw.id)&&Number.isInteger(raw.version)&&raw.version>0&&raw.version<=2147483647,'No authorized SLA policy','CONFLICT');
 check(Number.isInteger(raw.responseMinutes)&&raw.responseMinutes>0&&Number.isInteger(raw.resolutionMinutes)&&raw.resolutionMinutes>=raw.responseMinutes&&raw.resolutionMinutes<=525600,'Invalid SLA policy');
 check((raw.calendar===null&&raw.calendarVersion===null)||(raw.calendar!==null&&Number.isInteger(raw.calendarVersion)&&Number(raw.calendarVersion)>0),'Invalid SLA calendar binding');
 try{new Intl.DateTimeFormat('en',{timeZone:zone})}catch{throw new FMError('VALIDATION','Invalid estate time zone')}
 return {id:raw.id,version:raw.version,responseMinutes:raw.responseMinutes,resolutionMinutes:raw.resolutionMinutes,timezone:zone,calendarVersion:raw.calendarVersion,calendar:raw.calendar===null?null:calendarInput(raw.calendar)};
}
const deadline=(created:string,minutes:number,policy:ReturnType<typeof checkedPolicy>)=>policy.calendar===null?new Date(Date.parse(created)+minutes*60000).toISOString():businessDeadline(created,minutes,policy.timezone,policy.calendar);
export class SqlReactivePilot{
 private readonly factory:ProviderFactory;private readonly directory:PilotDirectory;private readonly clock:()=>Date;
 constructor(factory:ProviderFactory,directory:PilotDirectory,clock=()=>new Date()){this.factory=factory;this.directory=directory;this.clock=clock}
 // Pilot uses a coarse exclusive site transaction lock. All mutations go through
 // this module; runtime principal must be the only writer. Scale-out lock behavior
 // requires SQL engine testing. Receipt makes an ambiguous commit retry safe.
 private async mutate(c:Context,site:string,op:string,command:CommandBase,run:(db:EstateProvider,now:string)=>Promise<Omit<PilotResult,'replayed'>>):Promise<PilotResult>{
  uid(command.commandId,'command ID');
  const digest=createHash('sha256').update(JSON.stringify({op,command})).digest('hex');
  return withProvider(this.factory,async db=>{
   await db.beginTransaction();let committed=false;
   try{
    const lock=await db.query<{result:number}>("DECLARE @r int; EXEC @r=sys.sp_getapplock @Resource=@resource,@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=10000; SELECT @r AS result;",p({resource:'Ruby.FMS.Pilot:'+createHash('sha256').update(JSON.stringify([c.tenantId,site])).digest('hex')}));
    check(lock.rows.length===1&&Number.isInteger(lock.rows[0].result)&&lock.rows[0].result>=0,'Pilot site lock unavailable','CONFLICT');
    const rows=(await db.query<CommandReceipt>('SELECT Digest AS digest,RecordType AS recordType,'+guid('RecordId')+' AS id,ResultVersion AS version,ResultStatus AS status FROM FMS.PilotCommand WHERE TenantId=@tenant AND SiteId=CONVERT(uniqueidentifier,@site) AND Actor=@actor AND CommandId=CONVERT(uniqueidentifier,@commandId)',p({...prefix(c,site),commandId:command.commandId}))).rows;
    check(rows.length<=1,'Duplicate command receipt','ERROR');
    let output:PilotResult;
    if(rows.length){
     const r=rows[0];check(r.digest===digest,'Command ID reused with different input','CONFLICT');
     check(r.recordType==='REQUEST'||r.recordType==='WORK','Invalid command receipt','ERROR');
     // Re-check current visibility; no replay leakage after reassignment.
     if(r.recordType==='REQUEST')await readRequest(db,c,site,uid(r.id,'receipt ID'));
     else await readWork(db,c,site,uid(r.id,'receipt ID'));
     output={recordType:r.recordType,id:r.id,version:r.version,status:r.status,replayed:true};
    }else{
     const now=this.clock().toISOString(),r=await run(db,now);
     assertCount(await db.execute('INSERT FMS.PilotCommand(TenantId,SiteId,Actor,CommandId,Digest,RecordId,RecordType,ResultVersion,ResultStatus,AtUtc) VALUES(@tenant,@site,@actor,@commandId,@digest,@id,@recordType,@version,@status,CONVERT(datetime2(3),@now,126))',p({...prefix(c,site),commandId:command.commandId,digest,...r,now:dt(now)})));
     output={...r,replayed:false};
    }
    try{await db.commitTransaction();committed=true}catch{throw new FMError('ERROR','Commit outcome unknown; retry the identical command ID to reconcile')}
    return output;
   }catch(e){if(!committed)await db.rollbackTransaction().catch(()=>undefined);throw e}
  });
 }
 async submit(c:Context,site:string,input:Submit){
  access(c,site,submitRoles);
  const cmd={commandId:uid(input.commandId,'command ID'),location:uid(input.location,'location'),asset:input.asset===null?null:uid(input.asset,'asset'),description:text(input.description,3000,'description')};
  return this.mutate(c,site,'SUBMIT',cmd,async(db,now)=>{
   const l=(await db.query<{tenant:string;site:string;id:string}>('SELECT TenantId AS tenant,'+guid('SiteId')+' AS site,'+guid('Id')+' AS id FROM FMS.EstateLocation WHERE TenantId=@tenant AND SiteId=CONVERT(uniqueidentifier,@site) AND Id=CONVERT(uniqueidentifier,@location)',p({...prefix(c,site),location:cmd.location}))).rows;
   check(l.length===1&&l[0].tenant===c.tenantId&&l[0].site===site&&l[0].id===cmd.location,'Location not found','NOT_FOUND');
   if(cmd.asset!==null){
    const a=(await db.query<{tenant:string;site:string;location:string;id:string;status:string}>('SELECT TenantId AS tenant,'+guid('SiteId')+' AS site,'+guid('LocationId')+' AS location,'+guid('Id')+' AS id,Status AS status FROM FMS.EstateAsset WHERE TenantId=@tenant AND SiteId=CONVERT(uniqueidentifier,@site) AND Id=CONVERT(uniqueidentifier,@asset)',p({...prefix(c,site),asset:cmd.asset}))).rows;
    check(a.length===1&&a[0].tenant===c.tenantId&&a[0].site===site&&a[0].id===cmd.asset&&a[0].location===cmd.location&&a[0].status!=='RETIRED','Asset unavailable for location','NOT_FOUND');
   }
   const id=randomUUID();
   assertCount(await db.execute("INSERT FMS.PilotRequest(TenantId,SiteId,Id,LocationId,AssetId,Requester,Description,Status,CreatedUtc,Version) VALUES(@tenant,@site,@id,@location,@asset,@actor,@description,'SUBMITTED',CONVERT(datetime2(3),@now,126),1)",p({...prefix(c,site),id,location:cmd.location,asset:cmd.asset,description:cmd.description,now:dt(now)})));
   await record(db,c,site,'REQUEST',id,'REQUEST_SUBMITTED',now,{location:cmd.location,asset:cmd.asset});return result('REQUEST',id,1,'SUBMITTED');
  });
 }
 async reject(c:Context,site:string,input:Reject){
  access(c,site,triage);
  const cmd={commandId:uid(input.commandId,'command ID'),id:uid(input.id,'request ID'),version:version(input.version),reason:text(input.reason,1000,'reason')};
  return this.mutate(c,site,'REJECT',cmd,async(db,now)=>{
   const r=await readRequest(db,c,site,cmd.id);check(r.version===cmd.version&&r.status==='SUBMITTED','Stale or already triaged request','CONFLICT');
   assertCount(await db.execute("UPDATE FMS.PilotRequest SET Status='REJECTED',Version=Version+1 WHERE TenantId=@tenant AND SiteId=CONVERT(uniqueidentifier,@site) AND Id=CONVERT(uniqueidentifier,@id) AND Version=@version AND Status='SUBMITTED'",p({...prefix(c,site),id:cmd.id,version:cmd.version})));
   await record(db,c,site,'REQUEST',cmd.id,'REQUEST_REJECTED',now,{reason:cmd.reason,priorVersion:cmd.version});return result('REQUEST',cmd.id,cmd.version+1,'REJECTED');
  });
 }
 async assign(c:Context,site:string,input:Assign){
  access(c,site,triage);
  const cmd={commandId:uid(input.commandId,'command ID'),id:uid(input.id,'request ID'),version:version(input.version),assignee:actor(input.assignee),priority:priority(input.priority)};
  return this.mutate(c,site,'ASSIGN',cmd,async(db,now)=>{
   const r=await readRequest(db,c,site,cmd.id);check(r.version===cmd.version&&r.status==='SUBMITTED'&&r.workId===null,'Stale or already triaged request','CONFLICT');
   check(await this.directory.canAssign(c.tenantId,site,cmd.assignee)===true,'Assignee not authorized','DENIED');
   const zones=(await db.query<{tenant:string;site:string;timezone:string}>("SELECT TenantId AS tenant,"+guid('SiteId')+" AS site, TimeZone AS timezone FROM FMS.EstateLocation WHERE TenantId=@tenant AND SiteId=CONVERT(uniqueidentifier,@site) AND Id=SiteId AND Kind='SITE'",p(prefix(c,site)))).rows;
   check(zones.length===1&&zones[0].tenant===c.tenantId&&zones[0].site===site&&identifier(zones[0].timezone),'Site time zone not found','NOT_FOUND');
   const policy=checkedPolicy(await this.directory.policy(c.tenantId,site,cmd.priority),zones[0].timezone);
   const response=deadline(r.created,policy.responseMinutes,policy),due=deadline(r.created,policy.resolutionMinutes,policy);
   const id=randomUUID();
   assertCount(await db.execute("INSERT FMS.PilotWork(TenantId,SiteId,Id,RequestId,Assignee,Priority,Status,CreatedUtc,ResponseDueUtc,ResolutionDueUtc,PolicySnapshot,Version) VALUES(@tenant,@site,@id,@request,@assignee,@priority,'ASSIGNED',CONVERT(datetime2(3),@now,126),CONVERT(datetime2(3),@response,126),CONVERT(datetime2(3),@due,126),@policy,1)",p({...prefix(c,site),id,request:cmd.id,assignee:cmd.assignee,priority:cmd.priority,now:dt(now),response:dt(response),due:dt(due),policy:JSON.stringify(policy)})));
   assertCount(await db.execute("UPDATE FMS.PilotRequest SET Status='ACCEPTED',Version=Version+1 WHERE TenantId=@tenant AND SiteId=CONVERT(uniqueidentifier,@site) AND Id=CONVERT(uniqueidentifier,@id) AND Version=@version AND Status='SUBMITTED'",p({...prefix(c,site),id:cmd.id,version:cmd.version})));
   await record(db,c,site,'REQUEST',cmd.id,'REQUEST_ACCEPTED',now,{work:id,priorVersion:cmd.version});
   await record(db,c,site,'WORK',id,'WORK_ASSIGNED',now,{assignee:cmd.assignee,priority:cmd.priority,policy:policy.id,version:policy.version,response,due});
   return result('WORK',id,1,'ASSIGNED');
  });
 }
 async reassign(c:Context,site:string,input:Reassign){
  access(c,site,triage);
  const cmd={commandId:uid(input.commandId,'command ID'),id:uid(input.id,'work ID'),version:version(input.version),assignee:actor(input.assignee),reason:text(input.reason,1000,'reason')};
  return this.mutate(c,site,'REASSIGN',cmd,async(db,now)=>{
   const w=await readWork(db,c,site,cmd.id);check(w.version===cmd.version&&['ASSIGNED','ON_HOLD'].includes(w.status),'Stale or ineligible work','CONFLICT');
   check(w.assignee!==cmd.assignee,'Select a different technician');
   check(await this.directory.canAssign(c.tenantId,site,cmd.assignee)===true,'Assignee not authorized','DENIED');
   assertCount(await db.execute("UPDATE FMS.PilotWork SET Assignee=@assignee,Version=Version+1 WHERE TenantId=@tenant AND SiteId=CONVERT(uniqueidentifier,@site) AND Id=CONVERT(uniqueidentifier,@id) AND Version=@version AND Status=@oldStatus",p({...prefix(c,site),id:cmd.id,version:cmd.version,assignee:cmd.assignee,oldStatus:w.status})));
   await record(db,c,site,'WORK',cmd.id,'WORK_REASSIGNED',now,{previous:w.assignee,assignee:cmd.assignee,reason:cmd.reason,priorVersion:cmd.version});return result('WORK',cmd.id,cmd.version+1,w.status);
  });
 }
 async transition(c:Context,site:string,input:Change){
  const act=action(input.action);access(c,site,ability(act));
  const cmd={commandId:uid(input.commandId,'command ID'),id:uid(input.id,'work ID'),version:version(input.version),action:act,reason:text(input.reason,2000,'reason')};
  return this.mutate(c,site,'TRANSITION',cmd,async(db,now)=>{
   const w=await readWork(db,c,site,cmd.id);check(w.version===cmd.version,'Stale work','CONFLICT');
   const target=next[w.status]?.[act];check(target,'Invalid work transition','CONFLICT');
   if(techActions.includes(act)){check(w.assignee===c.actorId,'Assigned technician required','DENIED');check(await this.directory.canAssign(c.tenantId,site,c.actorId)===true,'Technician no longer eligible','DENIED')}
   if(act==='CLOSE')check(w.completedBy&&w.completedBy!==c.actorId,'Independent supervisor review required','DENIED');
   const reset=act==='RETURN'||act==='REOPEN',responded=w.responded??(act==='START'?now:null);
   const completedBy=act==='COMPLETE'?c.actorId:reset?null:w.completedBy;
   const completedAt=act==='COMPLETE'?now:reset?null:w.completedAt;
   const closedAt=act==='CLOSE'?now:act==='REOPEN'?null:w.closedAt;
   assertCount(await db.execute("UPDATE FMS.PilotWork SET Status=@status,RespondedUtc=CONVERT(datetime2(3),@responded,126),CompletedBy=@completedBy,CompletedUtc=CONVERT(datetime2(3),@completedAt,126),ClosedUtc=CONVERT(datetime2(3),@closedAt,126),Version=Version+1 WHERE TenantId=@tenant AND SiteId=CONVERT(uniqueidentifier,@site) AND Id=CONVERT(uniqueidentifier,@id) AND Version=@version AND Status=@oldStatus",p({...prefix(c,site),id:cmd.id,version:cmd.version,status:target,oldStatus:w.status,responded:dt(responded),completedBy,completedAt:dt(completedAt),closedAt:dt(closedAt)})));
   await record(db,c,site,'WORK',cmd.id,'WORK_'+act,now,{from:w.status,to:target,reason:cmd.reason,priorVersion:cmd.version});return result('WORK',cmd.id,cmd.version+1,target);
  });
 }
 request(c:Context,site:string,id:string){access(c,site,readers);uid(id,'request ID');return withProvider(this.factory,db=>readRequest(db,c,site,id))}
 work(c:Context,site:string,id:string){access(c,site,workReaders);uid(id,'work ID');return withProvider(this.factory,db=>readWork(db,c,site,id))}
 async audit(c:Context,site:string,type:RecordType,id:string){
  check(type==='REQUEST'||type==='WORK','Invalid record type');access(c,site,managers);uid(id,'record ID');
  return withProvider(this.factory,async db=>{
   if(type==='REQUEST')await readRequest(db,c,site,id);else await readWork(db,c,site,id);
   const rows=(await db.query<{tenant:string;site:string;id:string;recordType:RecordType;sequence:string;actor:string;action:string;at:string;detail:string}>('SELECT TOP (@take) TenantId AS tenant,'+guid('SiteId')+' AS site,'+guid('RecordId')+' AS id,RecordType AS recordType,CONVERT(varchar(20),Sequence) AS sequence,Actor AS actor,Action AS action,'+date('AtUtc')+' AS at,Detail AS detail FROM FMS.PilotEvent WHERE TenantId=@tenant AND SiteId=CONVERT(uniqueidentifier,@site) AND RecordType=@recordType AND RecordId=CONVERT(uniqueidentifier,@id) ORDER BY Sequence DESC',p({...prefix(c,site),recordType:type,id,take:201}))).rows;
   check(rows.length<=201&&rows.every(r=>r.tenant===c.tenantId&&r.site===site&&r.recordType===type&&r.id===id),'Audit scope violation','ERROR');return {items:rows.slice(0,200),truncated:rows.length>200};
  });
 }
 async list(c:Context,site:string,type:RecordType,limit=100,after:string|null=null){
  check(type==='REQUEST'||type==='WORK','Invalid record type');access(c,site,type==='REQUEST'?readers:workReaders);
  check(Number.isInteger(limit)&&limit>=1&&limit<=200&&(after===null||uuid(after)),'Invalid page');
  const a=type==='REQUEST'?'r':'w';
  return withProvider(this.factory,async db=>{
   const rows=validRows((await db.query<PilotRequest|PilotWork>('SELECT TOP (@take) '+(type==='REQUEST'?requestCols+requestJoin:workCols+workJoin)+' WHERE '+scope(a)+' AND (@after IS NULL OR '+a+'.Id>CONVERT(uniqueidentifier,@after))'+(type==='REQUEST'?requestVisibility(c):workVisibility(c))+' ORDER BY '+a+'.Id',p({...prefix(c,site),take:limit+1,after}))).rows,c,site,limit+1);
   if(c.role==='REQUESTER')check(rows.every(r=>'requester' in r&&r.requester===c.actorId),'Repository ownership violation','ERROR');
   if(c.role==='TECHNICIAN'&&type==='WORK')check(rows.every(r=>'assignee' in r&&r.assignee===c.actorId),'Repository assignment violation','ERROR');
   const items=rows.slice(0,limit);return {items,next:rows.length>limit?items.at(-1)!.id:null};
  });
 }
}
