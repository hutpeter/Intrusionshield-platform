import {randomUUID} from 'node:crypto';
import {SecurityDetectionError,securityUuid,securityDigest,normalizeSecurityEvent,securitySources,type SecuritySourcePort,type SecurityAuthorization,type SecurityActor,type SecurityAction,type SecurityEvent,type SecurityDetectionEngine} from './engine.js';
import type {IncidentService} from '../privacy-incidents/index.js';

export type ConnectorSource=SecurityEvent['source'];
export type Connector={id:string;name:string;source:ConnectorSource;machineId:string;state:'DRAFT'|'ACTIVE'|'SUSPENDED';expectedIntervalMinutes:number;createdBy:string;createdAt:string;approvedBy?:string;approvedAt?:string;suspendedAt?:string;lastSuccess:string|null;lastFailure:string|null;lastOutcome:'SUCCESS'|'FAILURE'|null;accepted:number;duplicates:number;failures:number;forwarded:number};
type ConnectorAudit={sequence:number;at:string;actorId:string;type:string;connectorId:string;stateDigest:string;previousHash:string;hash:string};
export type ConnectorState={tenantId:string;version:number;connectors:Connector[];audit:ConnectorAudit[]};
export interface ConnectorRepository{load(tenantId:string):Promise<ConnectorState|undefined>;save(state:ConnectorState,expectedVersion:number):Promise<boolean>}
/** The platform must verify service-account type, active membership and source enrollment. */
export interface ConnectorTrustPort{eligible(tenantId:string,machineId:string,source:ConnectorSource):Promise<boolean>}
/** Source-specific egress adapters read immutable, already verified audit records
 * by opaque ref. Never call an arbitrary URL or trust event fields from HTTP. */
export interface VerifiedConnectorRecordPort{resolve(actor:SecurityActor,ref:string):Promise<unknown>}
const bad=(code:SecurityDetectionError['code'],msg:string):never=>{throw new SecurityDetectionError(code,msg)};
const exact=(v:unknown,k:string[]):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const kinds:Record<ConnectorSource,Record<string,SecurityEvent['kind']>>={
 ATHENA:{PATIENT_RECORD_READ:'SENSITIVE_ACCESS',PATIENT_RECORD_EXPORT:'SENSITIVE_EXPORT'},
 IDENTITY:{AUTHENTICATION_FAILED:'FAILED_AUTHENTICATION',AUTHENTICATION_ANOMALY:'AUTHENTICATION_ANOMALY',PRIVILEGE_CHANGED:'PERMISSION_CHANGE'},
 DOCUMENT_MANAGEMENT:{DOCUMENT_READ:'SENSITIVE_ACCESS',DOCUMENT_EXPORTED:'SENSITIVE_EXPORT',DOCUMENT_SHARED_EXTERNALLY:'EXTERNAL_DISCLOSURE',DOCUMENT_PUBLIC_LINK:'PUBLIC_EXPOSURE'},
 EMAIL_SECURITY:{SENSITIVE_EMAIL_DISCLOSED:'EXTERNAL_DISCLOSURE'},DLP:{SENSITIVE_EXPORT:'SENSITIVE_EXPORT',DATA_LOSS:'DATA_LOSS'},
 DATA_CLASSIFICATION:{SENSITIVE_PUBLIC_EXPOSURE:'PUBLIC_EXPOSURE'},SECURITY_ANALYTICS:{ENDPOINT_ALERT:'ENDPOINT_ALERT',SENSITIVE_ACCESS:'SENSITIVE_ACCESS'},
 THIRD_PARTY:{ENDPOINT_ALERT:'ENDPOINT_ALERT',SENSITIVE_ACCESS:'SENSITIVE_ACCESS',EXTERNAL_DISCLOSURE:'EXTERNAL_DISCLOSURE',DATA_LOSS:'DATA_LOSS'}
};
const stateDigest=(s:ConnectorState)=>securityDigest({tenantId:s.tenantId,version:s.version,connectors:s.connectors});
export function verifyConnectorState(s:ConnectorState){try{return securityUuid(s.tenantId)&&Number.isSafeInteger(s.version)&&s.version>=0&&s.version<=5000&&s.audit.length===s.version&&s.connectors.length<=200&&new Set(s.connectors.map(c=>c.id)).size===s.connectors.length&&s.audit.every((x,i)=>{const {hash,...body}=x;return x.sequence===i+1&&x.previousHash===(s.audit[i-1]?.hash??'GENESIS')&&hash===securityDigest(body)})&&(s.version===0?s.connectors.length===0:s.audit.at(-1)?.stateDigest===stateDigest(s))}catch{return false}}
export class MemoryConnectorRepository implements ConnectorRepository{
 private rows=new Map<string,ConnectorState>();
 async load(t:string){const row=this.rows.get(t);return row&&structuredClone(row)}
 async save(s:ConnectorState,v:number){if(!verifyConnectorState(s)||s.version!==v+1)bad('INTEGRITY','Invalid connector state');const prior=this.rows.get(s.tenantId);if((prior?.version??0)!==v)return false;if(prior&&securityDigest(prior.audit)!==securityDigest(s.audit.slice(0,v)))bad('INTEGRITY','Audit history changed');this.rows.set(s.tenantId,structuredClone(s));return true}
}
export class SecurityConnectors implements SecuritySourcePort{
 constructor(private repo:ConnectorRepository,private auth:SecurityAuthorization,private trust:ConnectorTrustPort,private upstream:VerifiedConnectorRecordPort,private clock:()=>Date=()=>new Date()){}
 private async permit(a:SecurityActor,action:SecurityAction,id?:string){if(!securityUuid(a.tenantId)||!securityUuid(a.identityId)||(id!==undefined&&!securityUuid(id))||await this.auth.allowed(a,action,{tenantId:a.tenantId,...(id?{connectorId:id}:{})})!==true)bad('FORBIDDEN','Connector access denied')}
 private async load(t:string){const s=await this.repo.load(t)??{tenantId:t,version:0,connectors:[],audit:[]};if(s.tenantId!==t||!verifyConnectorState(s))bad('INTEGRITY','Connector integrity failure');return s}
 private async change<T>(a:SecurityActor,action:SecurityAction,id:string,type:string,apply:(s:ConnectorState,now:string)=>Promise<T>|T){
  for(let i=0;i<5;i++){await this.permit(a,action,id);const s=await this.load(a.tenantId),v=s.version,now=this.clock().toISOString();if(s.audit.at(-1)&&s.audit.at(-1)!.at>now)bad('UNAVAILABLE','Clock regressed');const result=await apply(s,now);if(s.connectors.length>200||s.audit.length>=5000)bad('UNAVAILABLE','Connector capacity reached; governed archive required');s.version++;const item={sequence:s.version,at:now,actorId:a.identityId,type,connectorId:id,stateDigest:stateDigest(s),previousHash:s.audit.at(-1)?.hash??'GENESIS'};s.audit.push({...item,hash:securityDigest(item)});await this.permit(a,action,id);if(await this.repo.save(s,v))return structuredClone(result)}return bad('CONFLICT','Connector state changed');
 }
 private require(s:ConnectorState,id:string){const c=s.connectors.find(x=>x.id===id);if(!c)return bad('NOT_FOUND','Connector not found');return c}
 async register(a:SecurityActor,input:unknown){
  if(!exact(input,['name','source','machineId','expectedIntervalMinutes']))return bad('INVALID','Unexpected connector fields');
  const {name,source,machineId,expectedIntervalMinutes}=input;
  if(typeof name!=='string'||!name.trim()||name.length>120||!securitySources.includes(source as ConnectorSource)||!securityUuid(machineId)||typeof expectedIntervalMinutes!=='number'||!Number.isSafeInteger(expectedIntervalMinutes)||expectedIntervalMinutes<1||expectedIntervalMinutes>1440)return bad('INVALID','Invalid connector definition');
  const id=randomUUID();return this.change(a,'connector-register',id,'REGISTERED',async(s,now)=>{if(!await this.trust.eligible(a.tenantId,machineId,source as ConnectorSource))bad('FORBIDDEN','Verified source machine required');const c:Connector={id,name:name.trim(),source:source as ConnectorSource,machineId,expectedIntervalMinutes,state:'DRAFT',createdBy:a.identityId,createdAt:now,lastSuccess:null,lastFailure:null,lastOutcome:null,accepted:0,duplicates:0,failures:0,forwarded:0};s.connectors.push(c);return c});
 }
 async approve(a:SecurityActor,id:string){return this.change(a,'connector-approve',id,'APPROVED',async(s,now)=>{const c=this.require(s,id);if(c.state!=='DRAFT')bad('CONFLICT','Draft required');if(c.createdBy===a.identityId||c.machineId===a.identityId||!await this.trust.eligible(a.tenantId,c.machineId,c.source))bad('FORBIDDEN','Independent approval and active machine required');c.state='ACTIVE';c.approvedAt=now;c.approvedBy=a.identityId;return c})}
 async suspend(a:SecurityActor,id:string){return this.change(a,'connector-suspend',id,'SUSPENDED',(s,now)=>{const c=this.require(s,id);if(c.state!=='ACTIVE')bad('CONFLICT','Active connector required');c.state='SUSPENDED';c.suspendedAt=now;return c})}
 private async active(a:SecurityActor,id:string){await this.permit(a,'connector-ingest',id);const c=this.require(await this.load(a.tenantId),id);if(c.state!=='ACTIVE'||c.machineId!==a.identityId||!await this.trust.eligible(a.tenantId,c.machineId,c.source))bad('FORBIDDEN','Active enrolled machine required');return c}
 async resolve(a:SecurityActor,ref:string){
  await this.permit(a,'connector-ingest');if(!securityUuid(ref))return null;
  const raw=await this.upstream.resolve(a,ref);
  if(!exact(raw,['tenantId','connectorId','eventId','source','eventType','observedAt','subjectId','resourceId','quantity','sensitivity'])||raw.tenantId!==a.tenantId||!securityUuid(raw.connectorId))return null;
  const c=await this.active(a,raw.connectorId);if(raw.source!==c.source||typeof raw.eventType!=='string'||!Object.hasOwn(kinds[c.source],raw.eventType))return null;
  return normalizeSecurityEvent({tenantId:raw.tenantId,connectorId:raw.connectorId,eventId:raw.eventId,source:c.source,kind:kinds[c.source][raw.eventType],observedAt:raw.observedAt,subjectId:raw.subjectId,resourceId:raw.resourceId,quantity:raw.quantity,sensitivity:raw.sensitivity},a.tenantId,this.clock().toISOString())
 }
 /** Retry the same upstream reference after transient errors. Engine and incident
  * bridge deduplicate independently; counters count completed attempts. */
 async process(a:SecurityActor,id:string,ref:string,engine:SecurityDetectionEngine,incident:IncidentService){
  await this.active(a,id);if(!securityUuid(ref))bad('INVALID','Invalid verified source reference');
  try{
   const result=await engine.ingestWithReceipt(a,ref,id);let forwarded=0;
   for(const alertId of result.alertIds){await this.active(a,id);const alert=await engine.privacyAlert(a,alertId);if(alert){await incident.ingestDetection(a,alertId);forwarded++}}
   await this.change(a,'connector-ingest',id,'PROCESSED',(s,now)=>{const c=this.require(s,id);if(result.outcome==='ACCEPTED')c.accepted++;else c.duplicates++;c.forwarded+=forwarded;c.lastSuccess=now;c.lastOutcome='SUCCESS';return null});
   return {outcome:result.outcome,alertCount:result.alertCount,forwarded};
  }catch(e){await this.change(a,'connector-ingest',id,'PROCESS_FAILED',(s,now)=>{const c=this.require(s,id);c.failures++;c.lastFailure=now;c.lastOutcome='FAILURE';return null});throw e}
 }
 async list(a:SecurityActor,offset=0,limit=25){await this.permit(a,'connector-read');if(!Number.isSafeInteger(offset)||offset<0||offset>200||!Number.isSafeInteger(limit)||limit<1||limit>100)bad('INVALID','Invalid pagination');const rows=[];for(const c of (await this.load(a.tenantId)).connectors)if(await this.auth.allowed(a,'connector-read',{tenantId:a.tenantId,connectorId:c.id})===true){const health=c.state!=='ACTIVE'?c.state:c.lastOutcome==='FAILURE'?'DEGRADED':!c.lastSuccess?'AWAITING_EVENT':this.clock().getTime()-Date.parse(c.lastSuccess)>c.expectedIntervalMinutes*60000?'STALE':'RECENT_EVENT';rows.push({...c,health})}return {items:rows.slice(offset,offset+limit),total:rows.length,nextOffset:offset+limit<rows.length?offset+limit:null}}
}
