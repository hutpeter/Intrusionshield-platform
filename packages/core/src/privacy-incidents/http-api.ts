import type {IncidentAiInput} from './assistant.js';
import { IncidentError, IncidentService } from './index.js';
import type { Actor, Category, Incident, Stage, RiskFactors, NoticeChannel, EvidenceKind, IncidentReportFilter, RootCauseCategory } from './index.js';

/** The host MUST implement this with verified Ruby session/JWT, current account
 * membership and entitlement. A browser-selected tenant or role is not trusted. */
export interface IncidentIdentityPort { authenticate(bearerToken:string):Promise<Actor|null> }
/** The host MUST authorize access to the immutable, tenant-owned DMS version
 * and verify its digest and scan status. Never accept a caller-supplied hash. */
export interface IncidentEvidencePort {
 resolve(actor:Actor,incidentId:string,documentId:string):Promise<{documentId:string;sha256:string}|null>
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function canonicalId(value:unknown):value is string{return typeof value==='string'&&uuid.test(value)&&value!=='00000000-0000-0000-0000-000000000000'}
const base='/api/v1/privacy/incidents';
const MAX_BODY=64*1024;
type Json=Record<string,unknown>;
const bad=(message:string):never=>{throw new IncidentError('INVALID',message)};
function text(b:Json,name:string):string{const v=b[name];if(typeof v!=='string')return bad('Invalid '+name);return v}
function number(b:Json,name:string):number{const v=b[name];if(typeof v!=='number'||!Number.isFinite(v))return bad('Invalid '+name);return v}
function strings(b:Json,name:string):string[]{const v=b[name];if(!Array.isArray(v)||v.some(x=>typeof x!=='string'))return bad('Invalid '+name);return v}
function exact(b:Json,keys:string[]){const all=Object.keys(b);if(all.length!==keys.length||!keys.every(k=>Object.hasOwn(b,k)))return bad('Missing or unexpected request fields')}
function result(status:number,data:unknown,etag?:number){const headers=new Headers({'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});if(etag!==undefined)headers.set('ETag','"'+etag+'"');return new Response(JSON.stringify(data),{status,headers})}
async function jsonBody(request:Request):Promise<Json>{
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')throw new IncidentError('MEDIA','JSON content required');
 const declared=request.headers.get('content-length');if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>MAX_BODY))throw new IncidentError('TOO_LARGE','Request too large');
 if(!request.body)return bad('Request body required');
 const reader=request.body.getReader();let bytes=0;const decoder=new TextDecoder('utf-8',{fatal:true});let content='';
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>MAX_BODY){await reader.cancel();throw new IncidentError('TOO_LARGE','Request too large')}content+=decoder.decode(value,{stream:true})}
  content+=decoder.decode();
 }catch(e){if(e instanceof IncidentError)throw e;return bad('Invalid UTF-8 body')}finally{reader.releaseLock()}
 let value:unknown;try{value=JSON.parse(content)}catch{return bad('Invalid JSON')}
 if(!value||typeof value!=='object'||Array.isArray(value))return bad('JSON object required');
 return value as Json;
}
function precondition(request:Request):number {
 const h=request.headers.get('if-match');if(!h)throw new IncidentError('PRECONDITION','If-Match required');
 if(!/^"[1-9]\d{0,9}"$/.test(h))return bad('Invalid If-Match');
 const value=Number(h.slice(1,-1));if(!Number.isSafeInteger(value)||value>=2147483647)return bad('Invalid If-Match');return value;
}
/** Framework-neutral HTTP adapter. Mount from Express/gateway using a trusted
 * host adapter without cookie auth. All domain operations enforce authz again. */
export function createIncidentHttpHandler(service:IncidentService,identity:IncidentIdentityPort,evidence?:IncidentEvidencePort){
 return async (request:Request):Promise<Response>=>{
  try{
   const u=new URL(request.url),path=u.pathname,method=request.method;
   const match=/^\/api\/v1\/privacy\/incidents\/([a-f0-9-]+)(?:\/([a-z-]+))?$/.exec(path);
   const detectionPath=path===base+'/detections';
   const reportPath=['/analytics','/work-queue','/breach-register'].find(p=>path===base+p);
   if(path!==base&&!match&&!reportPath&&!detectionPath)return result(404,{error:'NOT_FOUND'});
   const h=request.headers.get('authorization');
   if(!h||!/^Bearer [A-Za-z0-9._~+\/-]{1,8192}={0,2}$/i.test(h))return result(401,{error:'UNAUTHENTICATED'});
   const actor=await identity.authenticate(h.slice(7));
   if(!actor||!canonicalId(actor.tenantId)||!canonicalId(actor.identityId))return result(401,{error:'UNAUTHENTICATED'});
   if(detectionPath){
    if(method!=='POST')return result(405,{error:'METHOD_NOT_ALLOWED'});
    if(u.search)return bad('Unexpected query parameters');const b=await jsonBody(request);exact(b,['eventRef']);const receipt=await service.ingestDetection(actor,text(b,'eventRef'));return result(receipt.outcome==='CREATED'?201:200,receipt);
   }
   if(reportPath){
    if(method!=='GET')return result(405,{error:'METHOD_NOT_ALLOWED'});
    const allowed=['from','to','category','severity','stage','mine',...(reportPath==='/analytics'?[]:['offset','limit'])];
    if([...u.searchParams.keys()].some(k=>!allowed.includes(k)||u.searchParams.getAll(k).length!==1))return bad('Invalid report query parameters');
    const f:IncidentReportFilter={};
    for(const k of ['from','to','category','severity','stage'] as const){const value=u.searchParams.get(k);if(value!==null)Object.assign(f,{[k]:value})}
    const mine=u.searchParams.get('mine');if(mine!==null){if(mine!=='true'&&mine!=='false')return bad('Invalid work scope');f.mine=mine==='true'}
    const offset=u.searchParams.get('offset')??'0',limit=u.searchParams.get('limit')??'50';
    if(!/^\d{1,4}$/.test(offset)||!/^\d{1,3}$/.test(limit))return bad('Invalid report pagination');
    return result(200,reportPath==='/analytics'?await service.analytics(actor,f):reportPath==='/work-queue'?await service.workQueue(actor,f,Number(offset),Number(limit)):await service.breachRegister(actor,f,Number(offset),Number(limit)));
   }
   if(path===base&&method==='GET'){
    if([...u.searchParams.keys()].some(k=>!['after','limit'].includes(k))||u.searchParams.getAll('limit').length>1||u.searchParams.getAll('after').length>1)return bad('Invalid query parameters');
    const after=u.searchParams.get('after'),raw=u.searchParams.get('limit')??'50';
    if(after!==null&&!canonicalId(after)||!/^\d{1,3}$/.test(raw))return bad('Invalid page cursor or size');
    return result(200,await service.registerPage(actor,after,Number(raw)));
   }
   if(u.search)return bad('Unexpected query parameters');
   if(path===base&&method==='POST'){
    const b=await jsonBody(request);exact(b,['title','description','category','discoveryAt','severity']);
    const i=await service.create(actor,{title:text(b,'title'),description:text(b,'description'),category:text(b,'category') as Category,discoveryAt:text(b,'discoveryAt'),severity:text(b,'severity')});
    return result(201,i,i.version);
   }
   if(!match)return result(405,{error:'METHOD_NOT_ALLOWED'});
   const [,id,command]=match;
   if(!canonicalId(id))return result(404,{error:'NOT_FOUND'});
   if(command==='evidence-index'&&method==='GET'){const data=await service.evidenceIndex(actor,id);return result(200,data,data.version)}
   if(command==='detection-history'&&method==='GET'){const data=await service.detectionHistory(actor,id);return result(200,data,data.version)}
   if(command==='ai-history'&&method==='GET'){const data=await service.aiHistory(actor,id);return result(200,data,data.version)}
   if(command==='notifications'&&method==='GET')return result(200,await service.notificationHistory(actor,id));
   if(command==='deadlines'&&method==='GET')return result(200,await service.deadlines(actor,id));
   if(!command&&method==='GET'){const i=await service.get(actor,id);return result(200,i,i.version)}
   if(!command||method!=='POST')return result(405,{error:'METHOD_NOT_ALLOWED'});
   const version=precondition(request),b=await jsonBody(request);let i:Incident;
   switch(command){
    case 'detection-review':exact(b,['eventDigest','decision','reason']);i=await service.reviewDetection(actor,id,version,text(b,'eventDigest'),text(b,'decision') as 'RELEVANT'|'DISMISSED',text(b,'reason'));break;
    case 'ai-request':exact(b,['purpose','eventType','dataTypes']);i=await service.requestAi(actor,id,version,{purpose:text(b,'purpose'),eventType:text(b,'eventType'),dataTypes:strings(b,'dataTypes')} as IncidentAiInput);break;
    case 'ai-review':{exact(b,['recommendationId','decision','reason']);const rid=text(b,'recommendationId');if(!canonicalId(rid))return bad('Invalid recommendation ID');i=await service.reviewAi(actor,id,version,rid,text(b,'decision') as 'ACCEPTED'|'REJECTED',text(b,'reason'));break;}
    case 'root-cause':exact(b,['category','reason']);i=await service.categorizeRootCause(actor,id,version,text(b,'category') as RootCauseCategory,text(b,'reason'));break;
    case 'evidence-register':{
     exact(b,['documentId','kind','description','reason']);const data=await service.registerEvidence(actor,id,version,{documentId:text(b,'documentId'),kind:text(b,'kind') as EvidenceKind,description:text(b,'description'),reason:text(b,'reason')});return result(200,data,data.version);
    }
    case 'evidence-access':case 'evidence-verify':case 'evidence-transfer-accept':case 'evidence-transfer-cancel':case 'evidence-hold':{
     exact(b,['evidenceId','reason']);const eid=text(b,'evidenceId'),why=text(b,'reason');if(!canonicalId(eid))return bad('Invalid evidence ID');
     const data=command==='evidence-access'?await service.accessEvidence(actor,id,version,eid,why):command==='evidence-verify'?await service.verifyEvidence(actor,id,version,eid,why):command==='evidence-transfer-accept'?await service.acceptCustody(actor,id,version,eid,why):command==='evidence-transfer-cancel'?await service.cancelCustody(actor,id,version,eid,why):await service.requestEvidenceHold(actor,id,version,eid,why);return result(200,data,data.version);
    }
    case 'evidence-transfer-request':{
     exact(b,['evidenceId','to','reason']);const eid=text(b,'evidenceId'),to=text(b,'to');if(!canonicalId(eid)||!canonicalId(to))return bad('Invalid evidence or custodian ID');
     const data=await service.requestCustody(actor,id,version,eid,to,text(b,'reason'));return result(200,data,data.version);
    }
    case 'evidence-release-request':case 'evidence-release-approve':case 'evidence-hold-attest':{
     exact(b,['evidenceId','holdId','reason',...(command==='evidence-hold-attest'?['proofId']:[])]);const eid=text(b,'evidenceId'),hid=text(b,'holdId'),why=text(b,'reason');if(!canonicalId(eid)||!canonicalId(hid))return bad('Invalid evidence or hold ID');
     const data=command==='evidence-release-request'?await service.requestHoldRelease(actor,id,version,eid,hid,why):command==='evidence-release-approve'?await service.approveHoldRelease(actor,id,version,eid,hid,why):await service.attestEvidenceHold(actor,id,version,eid,hid,text(b,'proofId'),why);return result(200,data,data.version);
    }
    case 'evidence-manifest':{
     exact(b,['evidenceIds','purpose']);const ids=strings(b,'evidenceIds');if(ids.some(x=>!canonicalId(x)))return bad('Invalid evidence ID');
     const data=await service.createEvidenceManifest(actor,id,version,ids,text(b,'purpose'));return result(200,data,data.version);
    }
    case 'notice-draft':{
     exact(b,['obligationId','documentId','audienceId','templateId','templateVersion','language','channel','reason']);
     i=await service.draftNotice(actor,id,version,{obligationId:text(b,'obligationId'),documentId:text(b,'documentId'),audienceId:text(b,'audienceId'),templateId:text(b,'templateId'),templateVersion:text(b,'templateVersion'),language:text(b,'language'),channel:text(b,'channel') as NoticeChannel,reason:text(b,'reason')});break;
    }
    case 'notice-approve':case 'notice-handoff':case 'notice-receipt':{
     exact(b,['noticeId','revisionId',command==='notice-receipt'?'receiptId':'reason']);
     const noticeId=text(b,'noticeId'),revisionId=text(b,'revisionId');if(!canonicalId(noticeId)||!canonicalId(revisionId))return bad('Invalid notification identity');
     i=command==='notice-approve'?await service.approveNotice(actor,id,version,noticeId,revisionId,text(b,'reason')):command==='notice-handoff'?await service.handoffNotice(actor,id,version,noticeId,revisionId,text(b,'reason')):await service.recordNoticeReceipt(actor,id,version,noticeId,revisionId,text(b,'receiptId'));break;
    }
    case 'regulatory-context':{
     exact(b,['awarenessAt','occurrenceAt','jurisdictions','organizationRole','reason']);
     i=await service.regulatoryContext(actor,id,version,{awarenessAt:b.awarenessAt===null?null:text(b,'awarenessAt'),occurrenceAt:b.occurrenceAt===null?null:text(b,'occurrenceAt'),jurisdictions:strings(b,'jurisdictions'),organizationRole:text(b,'organizationRole'),reason:text(b,'reason')});break;
    }
    case 'regulatory-evaluate':exact(b,[]);i=await service.prepareRegulatory(actor,id,version);break;
    case 'deadline-escalate':exact(b,[]);i=await service.escalateDeadlines(actor,id,version);break;
    case 'assign':{
     exact(b,['ownerId','investigatorIds','reason']);const ownerId=text(b,'ownerId'),investigatorIds=strings(b,'investigatorIds');
     if(!canonicalId(ownerId)||investigatorIds.some(id=>!canonicalId(id)))return bad('Invalid assignment identity');
     i=await service.assign(actor,id,version,{ownerId,investigatorIds,reason:text(b,'reason')});break;
    }
    case 'reassess':exact(b,['reason']);i=await service.reassess(actor,id,version,text(b,'reason'));break;
    case 'reopen':exact(b,['reason']);i=await service.reopen(actor,id,version,text(b,'reason'));break;
    case 'transition':exact(b,['next','reason']);i=await service.transition(actor,id,version,text(b,'next') as Stage,text(b,'reason'));break;
    case 'classify':exact(b,['breach','persons','dataCategories','systems']);i=await service.classify(actor,id,version,{breach:text(b,'breach') as Incident['breach'],persons:b.persons===null?null:number(b,'persons'),dataCategories:strings(b,'dataCategories'),systems:strings(b,'systems')});break;
    case 'comment':exact(b,['text']);i=await service.comment(actor,id,version,text(b,'text'));break;
    case 'evidence':{
     exact(b,['documentId','description']);if(!evidence)throw new IncidentError('UNAVAILABLE','Evidence integration unavailable');
     // Resolve only after the actor can access the case; the resolver itself must enforce evidence authorization.
     await service.get(actor,id);
     const doc=text(b,'documentId'),verified=await evidence.resolve(actor,id,doc);
     if(!verified)throw new IncidentError('NOT_FOUND','Evidence not found');
     i=await service.addEvidence(actor,id,version,{documentId:verified.documentId,sha256:verified.sha256,description:text(b,'description')});break;
    }
    case 'task':exact(b,['title']);i=await service.addTask(actor,id,version,text(b,'title'));break;
    case 'complete-task':exact(b,['taskId']);i=await service.completeTask(actor,id,version,text(b,'taskId'));break;
    case 'assess':{
      exact(b,['sensitivity','misuse','harm','containment','rationale']);
      const factors:RiskFactors={sensitivity:number(b,'sensitivity'),misuse:number(b,'misuse'),harm:number(b,'harm'),containment:number(b,'containment'),rationale:text(b,'rationale')};
      i=await service.assess(actor,id,version,factors);break;
    }
    case 'decide':exact(b,['rrosh','rationale']);i=await service.decide(actor,id,version,text(b,'rrosh') as 'YES'|'NO',text(b,'rationale'));break;
    case 'obligation':exact(b,['obligationId','kind','detail']);i=await service.obligation(actor,id,version,text(b,'obligationId'),text(b,'kind') as 'APPROVE'|'NOT_REQUIRED'|'DONE',text(b,'detail'));break;
    default:return result(404,{error:'NOT_FOUND'});
   }
   return result(200,i,i.version);
  }catch(e){
   if(e instanceof IncidentError){
    const status:Record<string,number>={INVALID:422,FORBIDDEN:403,NOT_FOUND:404,CONFLICT:412,PRECONDITION:428,MEDIA:415,TOO_LARGE:413,UNAVAILABLE:503,INTEGRITY:503};
    const code=status[e.code]??500;
    // Do not leak stored case data, database exceptions or security internals.
    return result(code,{error:code>=500?'SERVICE_UNAVAILABLE':e.code});
   }
   return result(503,{error:'SERVICE_UNAVAILABLE'});
  }
 };
}
