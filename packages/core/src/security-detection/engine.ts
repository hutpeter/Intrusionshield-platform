import {createHash,randomUUID} from 'node:crypto';

export const SECURITY_DETECTION_CAPABILITY='core.security-detection';
export const securitySources=['IDENTITY','EMAIL_SECURITY','DLP','DATA_CLASSIFICATION','SECURITY_ANALYTICS','ATHENA','DOCUMENT_MANAGEMENT','THIRD_PARTY'] as const;
export const securityKinds=['AUTHENTICATION_ANOMALY','FAILED_AUTHENTICATION','SENSITIVE_ACCESS','SENSITIVE_EXPORT','EXTERNAL_DISCLOSURE','PUBLIC_EXPOSURE','PERMISSION_CHANGE','DATA_LOSS','ENDPOINT_ALERT'] as const;
export const securitySeverities=['LOW','MEDIUM','HIGH','CRITICAL'] as const;
export const privacySignals=['POTENTIAL_DISCLOSURE','POTENTIAL_UNAUTHORIZED_ACCESS','POTENTIAL_DATA_LOSS','SENSITIVE_DATA_EXPOSURE','OTHER'] as const;
type Item<T extends readonly string[]>=T[number];
export type SecurityActor=Readonly<{tenantId:string;identityId:string}>;
export type SecurityAction='ingest'|'rule-draft'|'rule-approve'|'rule-retire'|'rule-read'|'simulate'|'alert-read'|'alert-review'|'privacy-forward'|'audit-read'|'connector-read'|'connector-register'|'connector-approve'|'connector-suspend'|'connector-ingest';
export interface SecurityAuthorization {allowed(actor:SecurityActor,action:SecurityAction,resource:{tenantId:string;alertId?:string;ruleId?:string;connectorId?:string}):Promise<boolean>}
export type SecurityEvent={tenantId:string;connectorId:string;eventId:string;source:Item<typeof securitySources>;kind:Item<typeof securityKinds>;observedAt:string;subjectId:string|null;resourceId:string|null;quantity:number|null;sensitivity:'UNKNOWN'|'LOW'|'MEDIUM'|'HIGH'|'RESTRICTED'};
/** Resolve an independently verified source reference. Host validates active
 * machine identity, connector enrollment/entitlement, provenance and source
 * authenticity. No arbitrary caller-created raw events. */
export interface SecuritySourcePort {resolve(actor:SecurityActor,ref:string):Promise<unknown>}
export type RuleMetric='COUNT'|'QUANTITY';
export type RuleScope='TENANT'|'SUBJECT'|'RESOURCE';
export type RuleCondition={mode:'MATCH'}|{mode:'THRESHOLD';metric:RuleMetric;minimum:number;windowMinutes:number}|{mode:'BASELINE';metric:RuleMetric;windowMinutes:number;historyWindows:number;ratio:number;minimum:number};
export type SecurityRule={name:string;kind:SecurityEvent['kind'];sources:SecurityEvent['source'][];minimumSensitivity:SecurityEvent['sensitivity'];scope:RuleScope;condition:RuleCondition;severity:Item<typeof securitySeverities>;correlation:{key:string;scope:RuleScope;windowMinutes:number};privacySignal:Item<typeof privacySignals>|null};
export type RuleRevision={id:string;version:number;definition:SecurityRule;createdBy:string;createdAt:string;approvedBy?:string;approvedAt?:string;retiredBy?:string;retiredAt?:string;retirementReason?:string};
export type StoredEvent={event:SecurityEvent;receivedAt:string;digest:string;actorId:string;alertIds:string[]};
export type SecurityAlert={id:string;tenantId:string;ruleId:string;ruleVersion:number;eventDigest:string;createdAt:string;severity:SecurityRule['severity'];kind:SecurityEvent['kind'];source:SecurityEvent['source'];scopeKey:string;groupId:string;dedupKey:string;metricValue:number|null;baseline:number|null;privacySignal:SecurityRule['privacySignal']};
export type AlertReview={alertId:string;by:string;at:string;decision:'ACKNOWLEDGED'|'FALSE_POSITIVE';reason:string};
export type SecurityAudit={sequence:number;at:string;actorId:string;type:string;reference:string;stateDigest:string;previousHash:string;hash:string};
export type SecurityState={tenantId:string;version:number;rules:RuleRevision[];events:StoredEvent[];alerts:SecurityAlert[];reviews:AlertReview[];audit:SecurityAudit[]};
export interface SecurityRepository {load(tenantId:string):Promise<SecurityState|undefined>;save(state:SecurityState,expectedVersion:number):Promise<boolean>}
export class SecurityDetectionError extends Error {constructor(public readonly code:'INVALID'|'FORBIDDEN'|'NOT_FOUND'|'CONFLICT'|'UNAVAILABLE'|'INTEGRITY',message:string){super(message)}}
const fail=(code:SecurityDetectionError['code'],message:string):never=>{throw new SecurityDetectionError(code,message)};
function requireValid(ok:unknown,message:string):asserts ok {if(!ok)fail('INVALID',message)}
export const securityDigest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export const securityUuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const uuidFrom=(v:unknown)=>{const h=securityDigest(v);return h.slice(0,8)+'-'+h.slice(8,12)+'-8'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20,32)};
export const securityBridgeConnectorId=(tenantId:string)=>uuidFrom(['ruby-security-privacy-bridge-v1',tenantId]);
const exact=(v:unknown,keys:string[]):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const member=<T extends readonly string[]>(x:unknown,values:T):x is Item<T>=>typeof x==='string'&&values.includes(x);
const integer=(x:unknown,min:number,max:number):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=min&&x<=max;
const sensitivity=['UNKNOWN','LOW','MEDIUM','HIGH','RESTRICTED'] as const;
const scopes=['TENANT','SUBJECT','RESOURCE'] as const;
const metrics=['COUNT','QUANTITY'] as const;
const cleanText=(x:unknown,max:number)=>typeof x==='string'&&x.trim().length>0&&x.length<=max;
const limits={events:2000,alerts:1000,rules:200,audit:5000};
const empty=(tenantId:string):SecurityState=>({tenantId,version:0,rules:[],events:[],alerts:[],reviews:[],audit:[]});
const digestState=(s:SecurityState)=>{const {audit,...rest}=s;return securityDigest(rest)};
export function verifySecurityState(s:SecurityState):boolean{
 try{
  if(!securityUuid(s.tenantId)||!integer(s.version,0,limits.audit)||s.audit.length!==s.version||s.rules.length>limits.rules||s.events.length>limits.events||s.alerts.length>limits.alerts||s.reviews.length>s.alerts.length)return false;
  if(!s.audit.every((a,n)=>{const {hash,...body}=a;return a.sequence===n+1&&a.previousHash===(s.audit[n-1]?.hash??'GENESIS')&&hash===securityDigest(body)}))return false;
  return s.version===0?s.rules.length+s.events.length+s.alerts.length+s.reviews.length===0:s.audit.at(-1)?.stateDigest===digestState(s);
 }catch{return false}
}
export class MemorySecurityRepository implements SecurityRepository {
 private state=new Map<string,SecurityState>();
 async load(t:string){const res=this.state.get(t);return res&&structuredClone(res)}
 async save(s:SecurityState,v:number){if(!verifySecurityState(s)||s.version!==v+1)fail('INTEGRITY','Invalid security state');const old=this.state.get(s.tenantId);if((old?.version??0)!==v)return false;if(old&&JSON.stringify(old.audit)!==JSON.stringify(s.audit.slice(0,v)))fail('INTEGRITY','Audit history changed');this.state.set(s.tenantId,structuredClone(s));return true}
}
export function normalizeSecurityEvent(raw:unknown,tenantId:string,now:string):SecurityEvent|null{
 if(!exact(raw,['tenantId','connectorId','eventId','source','kind','observedAt','subjectId','resourceId','quantity','sensitivity']))return null;
 const r=raw as unknown as SecurityEvent;
 if(r.tenantId!==tenantId||![r.tenantId,r.connectorId,r.eventId].every(securityUuid)||!member(r.source,securitySources)||!member(r.kind,securityKinds)||!member(r.sensitivity,sensitivity)||![r.subjectId,r.resourceId].every(v=>v===null||securityUuid(v))||(r.quantity!==null&&!integer(r.quantity,0,1_000_000_000))||typeof r.observedAt!=='string'||!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(r.observedAt)||!Number.isFinite(Date.parse(r.observedAt)))return null;
 const observedAt=new Date(r.observedAt).toISOString();if(observedAt>now)return null;
 return {tenantId:r.tenantId,connectorId:r.connectorId,eventId:r.eventId,source:r.source,kind:r.kind,observedAt,subjectId:r.subjectId,resourceId:r.resourceId,quantity:r.quantity,sensitivity:r.sensitivity};
}
export function validateSecurityRule(input:unknown):SecurityRule {
 requireValid(exact(input,['name','kind','sources','minimumSensitivity','scope','condition','severity','correlation','privacySignal']),'Invalid rule fields');
 const r=input as unknown as SecurityRule,c=r.condition,g=r.correlation;
 requireValid(cleanText(r.name,120)&&member(r.kind,securityKinds)&&Array.isArray(r.sources)&&r.sources.length>0&&r.sources.every(x=>member(x,securitySources))&&new Set(r.sources).size===r.sources.length&&member(r.minimumSensitivity,sensitivity)&&member(r.scope,scopes)&&member(r.severity,securitySeverities)&&(r.privacySignal===null||member(r.privacySignal,privacySignals)),'Invalid rule classification');
 requireValid(exact(g,['key','scope','windowMinutes'])&&typeof g.key==='string'&&/^[a-z0-9][a-z0-9_-]{0,63}$/.test(g.key)&&member(g.scope,scopes)&&integer(g.windowMinutes,1,1440),'Invalid correlation policy');
 requireValid(c&&typeof c==='object','Invalid condition');
 if(c.mode==='MATCH')requireValid(exact(c,['mode']),'Invalid match condition');
 else if(c.mode==='THRESHOLD')requireValid(exact(c,['mode','metric','minimum','windowMinutes'])&&member(c.metric,metrics)&&integer(c.minimum,1,1_000_000_000)&&integer(c.windowMinutes,1,1440),'Invalid threshold condition');
 else if(c.mode==='BASELINE')requireValid(exact(c,['mode','metric','windowMinutes','historyWindows','ratio','minimum'])&&member(c.metric,metrics)&&integer(c.windowMinutes,1,1440)&&integer(c.historyWindows,3,30)&&integer(c.ratio,2,100)&&integer(c.minimum,1,1_000_000_000),'Invalid baseline condition');
 else fail('INVALID','Invalid rule mode');
 // Explicit projection and bounded data; no arbitrary expressions or scripts.
 return {name:r.name.trim(),kind:r.kind,sources:[...r.sources].sort(),minimumSensitivity:r.minimumSensitivity,scope:r.scope,condition:structuredClone(c),severity:r.severity,correlation:{key:g.key,scope:g.scope,windowMinutes:g.windowMinutes},privacySignal:r.privacySignal};
}
function scopeKey(e:SecurityEvent,scope:RuleScope){return scope==='TENANT'?e.tenantId:scope==='SUBJECT'?e.subjectId:e.resourceId}
function matches(e:SecurityEvent,r:SecurityRule){return e.kind===r.kind&&r.sources.includes(e.source)&&sensitivity.indexOf(e.sensitivity)>=sensitivity.indexOf(r.minimumSensitivity)}
const bucket=(at:string,minutes:number)=>Math.floor(Date.parse(at)/(minutes*60_000));
function evaluate(revision:RuleRevision,current:StoredEvent,history:StoredEvent[]):SecurityAlert|null{
 const r=revision.definition,e=current.event,key=scopeKey(e,r.scope),corr=scopeKey(e,r.correlation.scope);
 if(!key||!corr||!matches(e,r))return null;
 const c=r.condition;let metricValue:number|null=null,baseline:number|null=null,dedup:string;
 if(c.mode==='MATCH')dedup=securityDigest([revision.id,revision.version,current.digest]);
 else {
  const b=bucket(current.receivedAt,c.windowMinutes);
  const matching=history.filter(x=>matches(x.event,r)&&scopeKey(x.event,r.scope)===key);
  const metric=(rows:StoredEvent[])=>c.metric==='COUNT'?rows.length:rows.some(x=>x.event.quantity===null)?null:rows.reduce((sum,x)=>sum+x.event.quantity!,0);
  metricValue=metric(matching.filter(x=>bucket(x.receivedAt,c.windowMinutes)===b));
  if(metricValue===null||metricValue<c.minimum)return null;
  if(c.mode==='BASELINE'){
   // Require an observed sample in each prior completed bucket. Missing
   // telemetry is unknown rather than zero and never invents a baseline.
   const samples:number[]=[];
   for(let k=1;k<=c.historyWindows;k++){
    const rows=matching.filter(x=>bucket(x.receivedAt,c.windowMinutes)===b-k);if(!rows.length)return null;
    const value=metric(rows);if(value===null)return null;samples.push(value);
   }
   baseline=samples.reduce((sum,x)=>sum+x,0)/samples.length;
   if(baseline<=0||metricValue<baseline*c.ratio)return null;
  }
  dedup=securityDigest([revision.id,revision.version,key,b]);
 }
 const groupId=uuidFrom(['ruby-security-correlation-v1',e.tenantId,r.correlation.key,r.correlation.scope,corr,r.correlation.windowMinutes,bucket(current.receivedAt,r.correlation.windowMinutes)]);
 return {id:uuidFrom(['ruby-security-alert-v1',e.tenantId,dedup]),tenantId:e.tenantId,ruleId:revision.id,ruleVersion:revision.version,eventDigest:current.digest,createdAt:current.receivedAt,severity:r.severity,kind:e.kind,source:e.source,scopeKey:securityDigest([e.tenantId,r.scope,key]),groupId,dedupKey:dedup,metricValue,baseline,privacySignal:r.privacySignal};
}
function activeRules(s:SecurityState){const byId=new Map<string,RuleRevision>();for(const r of s.rules)if(r.approvedAt&&(!byId.has(r.id)||byId.get(r.id)!.version<r.version))byId.set(r.id,r);return [...byId.values()].filter(r=>!r.retiredAt)}
export class SecurityDetectionEngine {
 constructor(private repo:SecurityRepository,private auth:SecurityAuthorization,private sources:SecuritySourcePort,private clock:()=>Date=()=>new Date()){}
 private async permit(a:SecurityActor,action:SecurityAction,resource:{alertId?:string;ruleId?:string;connectorId?:string}={}){if(!securityUuid(a.tenantId)||!securityUuid(a.identityId)||await this.auth.allowed(a,action,{tenantId:a.tenantId,...resource})!==true)fail('FORBIDDEN','Access denied')}
 private async load(t:string){const s=await this.repo.load(t)??empty(t);if(s.tenantId!==t||!verifySecurityState(s))fail('INTEGRITY','Security state integrity failure');return s}
 private async change<T>(a:SecurityActor,action:SecurityAction,resource:{alertId?:string;ruleId?:string;connectorId?:string},type:string,apply:(s:SecurityState,now:string)=>{value:T;reference:string;unchanged?:boolean}):Promise<T>{
  for(let attempt=0;attempt<5;attempt++){
   await this.permit(a,action,resource);const s=await this.load(a.tenantId),v=s.version;
   const now=this.clock().toISOString();if(s.audit.at(-1)&&s.audit.at(-1)!.at>now)fail('UNAVAILABLE','Security clock regressed');
   const result=apply(s,now);if(result.unchanged)return result.value;
   if(s.rules.length>limits.rules||s.events.length>limits.events||s.alerts.length>limits.alerts||s.audit.length>=limits.audit)fail('UNAVAILABLE','Security state capacity reached; governed archival required');
   s.version++;const item={sequence:s.version,at:now,actorId:a.identityId,type,reference:result.reference,stateDigest:digestState(s),previousHash:s.audit.at(-1)?.hash??'GENESIS'};
   s.audit.push({...item,hash:securityDigest(item)});await this.permit(a,action,resource);
   if(await this.repo.save(s,v))return result.value;
  }
  return fail('CONFLICT','Security state changed; retry');
 }
 async draft(a:SecurityActor,input:unknown,ruleId?:string){
  const definition=validateSecurityRule(input),id=ruleId??randomUUID();requireValid(securityUuid(id),'Invalid rule ID');
  return this.change(a,'rule-draft',{ruleId:id},'RULE_DRAFTED',(s,now)=>{
   const versions=s.rules.filter(r=>r.id===id);if(ruleId&&!versions.length)fail('NOT_FOUND','Rule not found');
   const revision:RuleRevision={id,version:Math.max(0,...versions.map(r=>r.version))+1,definition,createdBy:a.identityId,createdAt:now};s.rules.push(revision);return {value:structuredClone(revision),reference:id+':'+revision.version};
  });
 }
 async approve(a:SecurityActor,id:string,version:number){
  requireValid(securityUuid(id)&&integer(version,1,limits.rules),'Invalid revision');
  return this.change(a,'rule-approve',{ruleId:id},'RULE_APPROVED',(s,now)=>{
   const r=s.rules.find(r=>r.id===id&&r.version===version);if(!r) return fail('NOT_FOUND','Rule revision not found');
   if(r.createdBy===a.identityId)fail('FORBIDDEN','Independent rule approver required');
   requireValid(!r.approvedAt&&version===Math.max(...s.rules.filter(x=>x.id===id).map(x=>x.version)),'Latest unapproved rule revision required');
   r.approvedAt=now;r.approvedBy=a.identityId;return {value:structuredClone(r),reference:id+':'+version};
  });
 }
 async retire(a:SecurityActor,id:string,reason:string){
  requireValid(securityUuid(id)&&cleanText(reason,1000),'Rule retirement rationale required');
  return this.change(a,'rule-retire',{ruleId:id},'RULE_RETIRED',(s,now)=>{
   const r=activeRules(s).find(x=>x.id===id);if(!r)return fail('NOT_FOUND','Active rule not found');r.retiredAt=now;r.retiredBy=a.identityId;r.retirementReason=reason.trim();return {value:structuredClone(r),reference:id+':'+r.version};
  });
 }
 async ingest(a:SecurityActor,ref:string){const {outcome,alertCount}=await this.ingestWithReceipt(a,ref);return {outcome,alertCount}}
 /** Internal connector worker: alert IDs are not returned by the public legacy endpoint. */
 async ingestWithReceipt(a:SecurityActor,ref:string,expectedConnectorId?:string){
  await this.permit(a,'ingest');requireValid(securityUuid(ref),'Invalid source reference');
  const raw=await this.sources.resolve(a,ref);if(!raw)fail('NOT_FOUND','Verified source event unavailable');
  const event=normalizeSecurityEvent(raw,a.tenantId,this.clock().toISOString());if(!event)return fail('UNAVAILABLE','Invalid verified source event');if(expectedConnectorId!==undefined&&event.connectorId!==expectedConnectorId)return fail('FORBIDDEN','Connector binding mismatch');
  const digest=securityDigest(event);
  return this.change(a,'ingest',{},'EVENT_PROCESSED',(s,now)=>{
   const previous=s.events.find(x=>x.event.connectorId===event.connectorId&&x.event.eventId===event.eventId);
   if(previous){if(previous.digest!==digest)fail('CONFLICT','Source event content changed');return {value:{outcome:'DUPLICATE' as 'ACCEPTED'|'DUPLICATE',alertCount:previous.alertIds.length,alertIds:[...previous.alertIds]},reference:digest,unchanged:true}}
   if(Date.parse(now)-Date.parse(event.observedAt)>24*3600_000)fail('INVALID','Source event older than permitted intake window');
   const stored:StoredEvent={event,digest,receivedAt:now,actorId:a.identityId,alertIds:[]};s.events.push(stored);
   const existing=new Set(s.alerts.map(x=>x.dedupKey));
   for(const r of activeRules(s)){
    const alert=evaluate(r,stored,s.events);if(alert&&!existing.has(alert.dedupKey)){s.alerts.push(alert);stored.alertIds.push(alert.id);existing.add(alert.dedupKey)}
   }
   return {value:{outcome:'ACCEPTED' as 'ACCEPTED'|'DUPLICATE',alertCount:stored.alertIds.length,alertIds:[...stored.alertIds]},reference:digest};
  });
 }
 async simulate(a:SecurityActor,input:unknown,events:unknown[]){
  await this.permit(a,'simulate');const definition=validateSecurityRule(input);requireValid(Array.isArray(events)&&events.length<=200,'Simulation event limit');
  const now=this.clock().toISOString(),history:StoredEvent[]=[],alerts:SecurityAlert[]=[],ids=new Set<string>(),seen=new Set<string>();const revision:RuleRevision={id:uuidFrom(['simulation',a.tenantId,definition]),version:1,definition,createdBy:a.identityId,createdAt:now};
  for(const raw of events){const event=normalizeSecurityEvent(raw,a.tenantId,now);if(!event)return fail('INVALID','Invalid synthetic event');
   requireValid(!history.length||history.at(-1)!.receivedAt<=event.observedAt,'Simulation must be ordered by observed time');
   const key=event.connectorId+':'+event.eventId;requireValid(!seen.has(key),'Duplicate synthetic event');seen.add(key);
   const row:StoredEvent={event,digest:securityDigest(event),receivedAt:event.observedAt,actorId:a.identityId,alertIds:[]};history.push(row);
   const alert=evaluate(revision,row,history);if(alert&&!ids.has(alert.id)){alerts.push(alert);ids.add(alert.id)}
  }
  return {simulated:true as const,processed:history.length,alerts};
 }
 async rules(a:SecurityActor,offset=0,limit=50){await this.permit(a,'rule-read');requireValid(integer(offset,0,limits.rules)&&integer(limit,1,100),'Invalid page');const s=await this.load(a.tenantId),items=[];for(const r of [...s.rules].reverse())if(await this.auth.allowed(a,'rule-read',{tenantId:a.tenantId,ruleId:r.id})===true)items.push(r);return {total:items.length,items:items.slice(offset,offset+limit),nextOffset:offset+limit<items.length?offset+limit:null}}
 async alerts(a:SecurityActor,offset=0,limit=50){await this.permit(a,'alert-read');requireValid(integer(offset,0,limits.alerts)&&integer(limit,1,100),'Invalid page');
  const s=await this.load(a.tenantId),visible=[];for(const alert of [...s.alerts].reverse())if(await this.auth.allowed(a,'alert-read',{tenantId:a.tenantId,alertId:alert.id})===true)visible.push({alert,review:s.reviews.find(r=>r.alertId===alert.id)??null});return {total:visible.length,items:visible.slice(offset,offset+limit),nextOffset:offset+limit<visible.length?offset+limit:null}}
 async review(a:SecurityActor,id:string,decision:AlertReview['decision'],reason:string){
  requireValid(securityUuid(id)&&['ACKNOWLEDGED','FALSE_POSITIVE'].includes(decision)&&cleanText(reason,1000),'Invalid alert review');
  return this.change(a,'alert-review',{alertId:id},'ALERT_REVIEWED',(s,now)=>{
   const alert=s.alerts.find(x=>x.id===id);if(!alert)return fail('NOT_FOUND','Alert not found');
   if(s.events.find(x=>x.digest===alert.eventDigest)?.actorId===a.identityId)fail('FORBIDDEN','Independent human review required');
   requireValid(!s.reviews.some(x=>x.alertId===id),'Alert already reviewed');
   const review={alertId:id,by:a.identityId,at:now,decision,reason:reason.trim()};s.reviews.push(review);return {value:structuredClone(review),reference:id};
  });
 }
 async privacyAlert(a:SecurityActor,id:string){
  requireValid(securityUuid(id),'Invalid alert ID');await this.permit(a,'privacy-forward',{alertId:id});const s=await this.load(a.tenantId);
  const alert=s.alerts.find(x=>x.id===id);if(!alert||!alert.privacySignal||s.reviews.some(x=>x.alertId===id&&x.decision==='FALSE_POSITIVE'))return null;
  return structuredClone(alert);
 }
 async audit(a:SecurityActor,offset=0,limit=50){await this.permit(a,'audit-read');requireValid(integer(offset,0,limits.audit)&&integer(limit,1,100),'Invalid page');const s=await this.load(a.tenantId);return {version:s.version,items:s.audit.slice(offset,offset+limit),nextOffset:offset+limit<s.audit.length?offset+limit:null}}
}
