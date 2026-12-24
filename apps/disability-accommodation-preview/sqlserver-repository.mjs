// Asynchronous SQL Server case-aggregate repository boundary.
// Matches the observed Ruby IDatabaseProvider query/execute/transaction shape.
// The injected factory MUST provide an isolated request/transaction scope per
// operation, not the existing provider's shared mutable transaction instance.
// Caller must obtain tenantId/identityId from trusted Ruby Identity and perform
// case/field policy authorization (this is not an HTTP endpoint).
import {fail,date,choice,types,states,priorities} from './domain.mjs';
import {normalizeCase} from './operations.mjs';
const scopeKey=(v,max=128)=>typeof v==='string'&&v.length<=max&&/^[A-Za-z0-9._:-]+$/.test(v);
function trustedScope(scope){
 if(!scope||!scopeKey(scope.tenantId)||!scopeKey(scope.identityId))fail('Verified Ruby tenant and actor required',403);
 return {tenantId:scope.tenantId,actorId:scope.identityId};
}
const P=(name,value)=>({name,value});
const scopeParams=s=>[P('tenantId',s.tenantId)];
const READ='SELECT CaseId, Version, Body FROM dam.Cases WHERE TenantId=@tenantId AND CaseId=@caseId';
const LIST='SELECT TOP (@limit) CaseId, Version, Body FROM dam.Cases WHERE TenantId=@tenantId AND CaseId>@after ORDER BY CaseId';
const INSERT=`INSERT INTO dam.Cases(TenantId,CaseId,EmployeeId,Department,CaseType,CaseStatus,Priority,OpenedDate,ReviewDate,OwnerId,Version,Body)
VALUES(@tenantId,@caseId,@employeeId,@department,@caseType,@caseStatus,@priority,CONVERT(date,@openedDate,23),CONVERT(date,@reviewDate,23),@ownerId,@version,@body)`;
const UPDATE=`UPDATE dam.Cases SET EmployeeId=@employeeId,Department=@department,CaseType=@caseType,CaseStatus=@caseStatus,Priority=@priority,
OpenedDate=CONVERT(date,@openedDate,23),ReviewDate=CONVERT(date,@reviewDate,23),OwnerId=@ownerId,Version=@version,Body=@body,UpdatedUtc=SYSUTCDATETIME()
WHERE TenantId=@tenantId AND CaseId=@caseId AND Version=@expectedVersion`;
const AUDIT='INSERT INTO dam.AuditEvents(TenantId,CaseId,ActorId,EventCode,EventKind,Details) VALUES(@tenantId,@caseId,@actorId,@eventCode,@eventKind,@details)';
const codes=new Set(['case.created','case.updated','case.viewed','case.listed','case.assessment.completed','case.approval.recorded','case.document.linked','case.hrissync']);
function caseId(v){if(!scopeKey(v,64))fail('Invalid case identifier');return v}
function aggregate(s,c){
 if(!c||c.tenant!==s.tenantId)fail('Case tenant mismatch',403);
 caseId(c.id);
 if(!scopeKey(c.employeeId)||!Number.isInteger(c.version)||c.version<1||c.version>2147483647||typeof c.department!=='string'||!c.department.trim()||c.department.length>100||(c.ownerId!=null&&!scopeKey(c.ownerId)))fail('Invalid case aggregate');
 choice(c.type,types);choice(c.status,states);choice(c.priority,priorities);date(c.opened);date(c.review);
 if(c.review<c.opened)fail('Review date cannot precede intake');
 for(const name of ['actions','accommodations','plan','notes','documents','history','assessments','messages','absence','restrictions'])
  if(!Array.isArray(c[name]))fail('Invalid aggregate collection');
 const body=JSON.stringify(c);
 // Size guard is a transitional repository safeguard, not document storage.
 if(Buffer.byteLength(body,'utf8')>2_000_000)fail('Case aggregate exceeds transitional storage limit',413);
 return [...scopeParams(s),P('caseId',c.id),P('employeeId',c.employeeId),P('department',c.department),P('caseType',c.type),
  P('caseStatus',c.status),P('priority',c.priority),P('openedDate',c.opened),P('reviewDate',c.review),P('ownerId',c.ownerId??null),P('version',c.version),P('body',body)];
}
function decode(s,row){
 try{
  const c=JSON.parse(row.Body);
  if(c.tenant!==s.tenantId||c.id!==row.CaseId||c.version!==Number(row.Version))throw Error('inconsistent case row');
  return normalizeCase(c);
 }catch{fail('Case persistence integrity check failed',500)}
}
function safeDetails(input){
 // No free-text assessment, medical evidence, decision reason or message.
 const safe={};
 for(const key of ['version','count','policyVersion'])if(Number.isSafeInteger(input?.[key])&&input[key]>=0)safe[key]=input[key];
 if(scopeKey(input?.recordId))safe.recordId=input.recordId;
 return safe;
}
export function createSqlServerCaseRepository(acquire){
 if(typeof acquire!=='function')throw new Error('A request-scoped SQL provider factory is required');
 async function using(scope,fn){
  const s=trustedScope(scope),lease=await acquire();
  if(!lease||typeof lease.release!=='function'||!lease.provider)fail('SQL provider not configured',503);
  try{return await fn(lease.provider,s)}finally{await lease.release()}
 }
 async function transaction(p,fn){
  let started=false;
  try{await p.beginTransaction();started=true;const value=await fn();await p.commitTransaction();started=false;return value}
  catch(e){if(started){try{await p.rollbackTransaction()}catch{ /* host logs and disposes failed session */ }}throw e}
 }
 async function audit(p,s,id,eventCode,eventKind,details={}){
  if(!codes.has(eventCode))fail('Unsupported audit event');
  const n=await p.execute(AUDIT,[...scopeParams(s),P('caseId',id),P('actorId',s.actorId),P('eventCode',eventCode),P('eventKind',eventKind),P('details',JSON.stringify(safeDetails(details)))]);
  if(n!==1)fail('Audit persistence did not write one event',500);
 }
 return {
  async get(scope,id){
   caseId(id);return using(scope,async(p,s)=>transaction(p,async()=>{
    const r=await p.query(READ,[...scopeParams(s),P('caseId',id)]);
    if(!r.rows.length)return null;
    const c=decode(s,r.rows[0]);if(c.id!==id)fail('Case persistence integrity check failed',500);await audit(p,s,c.id,'case.viewed','Read',{version:c.version});return c;
   }));
  },
  async list(scope,{after='',limit=50}={}){
   if((after!==''&&!scopeKey(after,64))||!Number.isInteger(limit)||limit<1||limit>100)fail('Invalid page parameters');
   return using(scope,async(p,s)=>transaction(p,async()=>{
    const r=await p.query(LIST,[...scopeParams(s),P('after',after),P('limit',limit)]);
    const rows=r.rows.map(x=>decode(s,x));await audit(p,s,null,'case.listed','Read',{count:rows.length});
    return {rows,nextCursor:rows.length===limit?rows.at(-1).id:null};
   }));
  },
  async create(scope,c){
   if(c?.version!==1)fail('New case version must be 1');
   return using(scope,async(p,s)=>transaction(p,async()=>{
    const n=await p.execute(INSERT,aggregate(s,c));if(n!==1)fail('Case creation failed',500);
    await audit(p,s,c.id,'case.created','Write',{version:c.version});return structuredClone(c);
   }));
  },
  async update(scope,c,expectedVersion,{eventCode='case.updated',recordId,policyVersion}={}){
   if(!Number.isInteger(expectedVersion)||expectedVersion<1||c?.version!==expectedVersion+1)fail('Invalid case version');
   if(!['case.updated','case.assessment.completed','case.approval.recorded','case.document.linked','case.hrissync'].includes(eventCode))fail('Unsupported case mutation event');
   return using(scope,async(p,s)=>transaction(p,async()=>{
    const params=[...aggregate(s,c),P('expectedVersion',expectedVersion)];
    const n=await p.execute(UPDATE,params);if(n===0)fail('Case changed or is unavailable',409);if(n!==1)fail('Case update affected unexpected rows',500);
    await audit(p,s,c.id,eventCode,'Write',{version:c.version,recordId,policyVersion});return structuredClone(c);
   }));
  }
 };
}
