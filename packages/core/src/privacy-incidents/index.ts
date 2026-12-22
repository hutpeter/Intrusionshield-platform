import { createHash, randomUUID } from 'node:crypto';

export type Category = 'SECURITY'|'PRIVACY'|'COMPLIANCE'|'DATA'|'THIRD_PARTY';
export type Stage = 'REPORTED'|'TRIAGE'|'CONTAINMENT'|'INVESTIGATION'|'ASSESSMENT'|'DECISION'|'REMEDIATION'|'LESSONS'|'CLOSED';
export type Actor = Readonly<{tenantId:string; identityId:string}>;
export type Action = 'create'|'read'|'list'|'update'|'assess'|'approve'|'notify'|'close'|'assign'|'reassess'|'reopen'|'regulatory-context'|'regulatory-evaluate'|'deadline-escalate'|'notice-draft'|'notice-approve'|'notice-handoff'|'notice-receipt';
export interface AuthorizationPort { allowed(actor:Actor, action:Action, resource:{tenantId:string;incidentId?:string}):Promise<boolean> }
export type AssignmentRole='OWNER'|'INVESTIGATOR';
export interface AssignmentPort {
 eligible(actor:Actor,incidentId:string,candidateId:string,role:AssignmentRole):Promise<boolean>;
}
export type AssignmentChange={id:string;at:string;by:string;reason:string;previousOwnerId:string;previousInvestigatorIds:string[];ownerId:string;investigatorIds:string[]};
export type ReviewChange={id:string;cycle:number;at:string;by:string;reason:string;kind:'REASSESS'|'REOPEN';previousStage:Stage;previousAssessmentId:string|null;priorFindings?:{rootCause?:string;lessons?:string;closureReason?:string};priorImpact:{breach:Incident['breach'];persons:number|null;dataCategories:string[];systems:string[];severity:string}};
export type ClosureRecord={id:string;cycle:number;at:string;by:string;rootCause:string;lessons:string;reason:string};
export type RiskFactors = { sensitivity:number; misuse:number; harm:number; containment:number; rationale:string };
export type RiskPolicy = {version:string; evaluate(factors:RiskFactors):{score:number; rating:string}};
export const defaultRiskPolicy:RiskPolicy = {version:'operational-v1',evaluate(f){const score=f.sensitivity+f.misuse+f.harm+(6-f.containment);return {score,rating:score>=17?'CRITICAL':score>=13?'HIGH':score>=9?'MEDIUM':'LOW'}}};
export type Assessment = RiskFactors & {policyVersion:string;cycle?:number;id:string; assessorId:string; at:string; score:number; rating:string; decision?:{by:string; at:string; rationale:string; rrosh:'YES'|'NO'|'UNDETERMINED'}};
export type Evidence = {id:string; documentId:string; sha256:string; description:string; addedBy:string; at:string};
export type RegulatoryClock='DISCOVERY'|'AWARENESS'|'OCCURRENCE'|'REPORTED'|'NO_FIXED';
export type ClockStatus='KNOWN'|'MISSING'|'NO_FIXED';
export type RegulatoryContext={id:string;cycle:number;by:string;at:string;reason:string;awarenessAt:string|null;occurrenceAt:string|null;jurisdictions:string[];organizationRole:string};
export type RuleMetadata={key:string;jurisdiction:string;source:string;clock:RegulatoryClock;clockStatus:ClockStatus;clockAt:string|null;elapsedMinutes:number|null;warningMinutes:number;policyDigest:string;fulfillment?:'NOTICE'|'RECORD'};
export type DeadlineChange={at:string;previousDeadline:string|null;deadline:string|null;previousClockStatus:ClockStatus;clockStatus:ClockStatus;rule:RuleMetadata};
export type DeadlineState='OPEN'|'DUE_SOON'|'OVERDUE'|'MISSING_CLOCK'|'NO_FIXED_DEADLINE'|'NOT_REQUIRED'|'RESOLVED_ON_TIME'|'RESOLVED_LATE'|'RESOLVED_UNKNOWN';
export type DeadlineEscalation={id:string;obligationId:string;state:'DUE_SOON'|'OVERDUE'|'MISSING_CLOCK'|'NO_FIXED_DEADLINE';deadline:string|null;at:string;by:string;key:string};
export type Obligation = {id:string;assessmentId?:string;cycle?:number;rule?:RuleMetadata;deadlineHistory?:DeadlineChange[]; framework:string; ruleVersion:string; recipient:string; deadline:string|null; basis:string; status:'PENDING'|'APPROVED'|'DONE'|'NOT_REQUIRED'; approvedBy?:string;approvedAt?:string;completedBy?:string;completedAt?:string; receipt?:string; rationale?:string};
export type NoticeChannel='EMAIL'|'LETTER'|'PORTAL'|'REGULATOR_PORTAL'|'OTHER';
export type NoticeDraftInput={obligationId:string;documentId:string;audienceId:string;templateId:string;templateVersion:string;language:string;channel:NoticeChannel;reason:string};
/** Only immutable references and digests are stored in the incident. Content, recipient
 * identities and proof artifacts stay in authorized DMS/notification services. */
export type NoticeMaterial={tenantId:string;incidentId:string;obligationId:string;documentId:string;documentSha256:string;audienceId:string;audienceSha256:string;templateId:string;templateVersion:string;templateSha256:string;language:string;channel:NoticeChannel};
export type NoticeProof={tenantId:string;incidentId:string;obligationId:string;noticeVersionId:string;handoffId:string;receiptId:string;receiptSha256:string;documentSha256:string;audienceSha256:string;outcome:'FAILED'|'PARTIAL'|'COMPLETE';occurredAt:string};
export interface IncidentNoticePort {
 /** Resolve immutable, authorized, scanned artifact and audience manifest; confirm approved
  * template version, exact language/channel, and recipient fit to this obligation. No sends. */
 resolve(actor:Actor,incidentId:string,input:Readonly<NoticeDraftInput>):Promise<NoticeMaterial|null>;
 /** Verify authentic delivery evidence for the authorized material and handoff.
  * COMPLETE means confirmed cumulative coverage of the entire approved audience. */
 verifyReceipt(actor:Actor,incidentId:string,version:Readonly<NoticeRevision>,receiptId:string):Promise<NoticeProof|null>;
}
export type NoticeRevision={id:string;revision:number;reviewCycle:number;createdBy:string;createdAt:string;reason:string;factsDigest:string;material:NoticeMaterial;status:'DRAFT'|'APPROVED'|'SUPERSEDED'|'HANDED_OFF'|'COMPLETE'|'CANCELLED';approval?:{by:string;at:string;reason:string};handoff?:{id:string;by:string;at:string;reason:string};receipts:{proof:NoticeProof;recordedBy:string;recordedAt:string}[]};
export type IncidentNotice={id:string;obligationId:string;revisions:NoticeRevision[]};
export type TimelineEvent = {sequence:number; at:string; actorId:string; type:string; reference:string; previousHash:string; hash:string};
export type Incident = {id:string; tenantId:string; version:number; title:string; description:string; category:Category; breach:'SUSPECTED'|'CONFIRMED'|'NOT_A_BREACH'|'NOT_APPLICABLE'; discoveryAt:string; reportedAt:string; reporterId:string; ownerId:string; investigatorIds?:string[];assignmentHistory?:AssignmentChange[];reviewCycle?:number;reviewHistory?:ReviewChange[];closureHistory?:ClosureRecord[];regulatoryContextHistory?:RegulatoryContext[];deadlineEscalations?:DeadlineEscalation[];notices?:IncidentNotice[];stage:Stage; severity:string; persons:number|null; dataCategories:string[]; systems:string[]; timeline:TimelineEvent[]; assessments:Assessment[]; evidence:Evidence[]; obligations:Obligation[]; tasks:{id:string; title:string; done:boolean}[]; comments:{by:string; at:string; text:string}[]; rootCause?:string; lessons?:string; closureReason?:string;};
export interface IncidentRepository { find(tenantId:string,id:string):Promise<Incident|undefined>; list(tenantId:string):Promise<Incident[]>; page(tenantId:string,after:string|null,limit:number):Promise<Incident[]>; insert(incident:Incident):Promise<void>; replace(incident:Incident, expectedVersion:number):Promise<void> }
export type ObligationDraft=Omit<Obligation,'id'|'status'|'assessmentId'|'cycle'|'approvedBy'|'approvedAt'|'completedBy'|'completedAt'|'receipt'|'rationale'|'deadlineHistory'>;
export interface CompliancePort {
 evaluate(input:Readonly<Incident>):Promise<ObligationDraft[]>;
 preview?(input:Readonly<Incident>):Promise<ObligationDraft[]>;
}
export function deadlineState(o:Obligation,now:Date):DeadlineState {
 if(o.status==='NOT_REQUIRED')return 'NOT_REQUIRED';
 if(o.status==='DONE'){
  if(!o.deadline||!o.completedAt)return 'RESOLVED_UNKNOWN';
  return Date.parse(o.completedAt)<=Date.parse(o.deadline)?'RESOLVED_ON_TIME':'RESOLVED_LATE';
 }
 if(o.rule?.clockStatus==='MISSING')return 'MISSING_CLOCK';
 if(!o.deadline)return 'NO_FIXED_DEADLINE';
 const remaining=Date.parse(o.deadline)-now.getTime();
 if(remaining<=0)return 'OVERDUE';
 return remaining<=(o.rule?.warningMinutes??1440)*60000?'DUE_SOON':'OPEN';
}
export class IncidentError extends Error { constructor(public readonly code:string,message:string){super(message)} }
function requireText(v:unknown,name:string,max=4000):string {if(typeof v!=='string'||!v.trim()||v.length>max)throw new IncidentError('INVALID',name+' is required');return v.trim()}
function date(v:string){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(v)||!Number.isFinite(Date.parse(v)))throw new IncidentError('INVALID','Timestamp with timezone required');return new Date(v).toISOString()}
function check(v:unknown, message:string):asserts v {if(!v)throw new IncidentError('INVALID',message)}
const activeCycle=(i:Incident)=>i.reviewCycle??1;
const currentAssessment=(i:Incident)=>i.assessments.filter(a=>(a.cycle??1)===activeCycle(i)).at(-1);
const stages:Stage[]=['REPORTED','TRIAGE','CONTAINMENT','INVESTIGATION','ASSESSMENT','DECISION','REMEDIATION','LESSONS','CLOSED'];
function digest(event:Omit<TimelineEvent,'hash'>){const {sequence,at,actorId,type,reference,previousHash}=event;return createHash('sha256').update(JSON.stringify({sequence,at,actorId,type,reference,previousHash})).digest('hex')}
function append(i:Incident,a:Actor,type:string,reference:string,at:string){const event={sequence:i.timeline.length+1,at,actorId:a.identityId,type,reference,previousHash:i.timeline.at(-1)?.hash??'GENESIS'};i.timeline.push({...event,hash:digest(event)})}
export function verifyTimeline(events:TimelineEvent[]):boolean {return Array.isArray(events)&&events.every((e,n)=>{if(!e||typeof e!=='object')return false;const {hash,...data}=e;return typeof e.at==='string'&&typeof e.actorId==='string'&&typeof e.type==='string'&&typeof e.reference==='string'&&e.sequence===n+1&&e.previousHash===(events[n-1]?.hash??'GENESIS')&&digest(data)===hash})}
export class MemoryIncidentRepository implements IncidentRepository {
 private records=new Map<string,Incident>();
 private key(t:string,id:string){return JSON.stringify([t,id])}
 async find(t:string,id:string){const record=this.records.get(this.key(t,id));return record&&structuredClone(record)}
 async list(t:string){return [...this.records.values()].filter(x=>x.tenantId===t).map(x=>structuredClone(x))}
 async page(t:string,after:string|null,limit:number){return (await this.list(t)).filter(x=>after===null||x.id>after).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0).slice(0,limit)}
 async insert(i:Incident){const k=this.key(i.tenantId,i.id);if(this.records.has(k))throw new IncidentError('CONFLICT','Duplicate incident');this.records.set(k,structuredClone(i))}
 async replace(i:Incident,v:number){const key=this.key(i.tenantId,i.id), old=this.records.get(key);if(!old||old.version!==v||i.version!==v+1)throw new IncidentError('CONFLICT','Incident changed; reload');this.records.set(key,structuredClone(i))}
}
export class IncidentService {
 constructor(private repo:IncidentRepository,private auth:AuthorizationPort,private compliance:CompliancePort,private clock:()=>Date=()=>new Date(),private riskPolicy:RiskPolicy=defaultRiskPolicy,private assignments?:AssignmentPort,private noticePort?:IncidentNoticePort){}
 private async permit(a:Actor,action:Action,id?:string){if(!a?.tenantId||!a?.identityId||!await this.auth.allowed(a,action,{tenantId:a.tenantId,incidentId:id}))throw new IncidentError('FORBIDDEN','Access denied')}
 private now(){return this.clock().toISOString()}
 async create(a:Actor,input:{title:string;description:string;category:Category;discoveryAt:string;severity:string}) {await this.permit(a,'create');check(['SECURITY','PRIVACY','COMPLIANCE','DATA','THIRD_PARTY'].includes(input.category),'Invalid category');check(['LOW','MEDIUM','HIGH','CRITICAL'].includes(input.severity),'Invalid severity');const now=this.now(), discoveryAt=date(input.discoveryAt);check(discoveryAt<=now,'Discovery cannot be in future');const i:Incident={id:randomUUID(),tenantId:a.tenantId,version:1,title:requireText(input.title,'Title',200),description:requireText(input.description,'Description'),category:input.category,breach:input.category==='PRIVACY'?'SUSPECTED':'NOT_APPLICABLE',discoveryAt,reportedAt:now,reporterId:a.identityId,ownerId:a.identityId,investigatorIds:[],assignmentHistory:[],reviewCycle:1,reviewHistory:[],closureHistory:[],regulatoryContextHistory:[],deadlineEscalations:[],notices:[],stage:'REPORTED',severity:input.severity,persons:null,dataCategories:[],systems:[],timeline:[],assessments:[],evidence:[],obligations:[],tasks:[],comments:[]};append(i,a,'REPORTED',i.id,now);await this.repo.insert(i);return structuredClone(i)}
 async get(a:Actor,id:string){await this.permit(a,'read',id);const i=await this.repo.find(a.tenantId,id);if(!i||i.tenantId!==a.tenantId)throw new IncidentError('NOT_FOUND','Incident not found');return i}
 async list(a:Actor){await this.permit(a,'list');const records=await this.repo.list(a.tenantId);const visible=[];for(const i of records)if(i.tenantId===a.tenantId&&await this.auth.allowed(a,'read',{tenantId:a.tenantId,incidentId:i.id}))visible.push(i);return visible}
 async registerPage(a:Actor,after:string|null,limit:number){
  await this.permit(a,'list');check(Number.isInteger(limit)&&limit>=1&&limit<=100,'Page size must be 1–100');
  const records=await this.repo.page(a.tenantId,after,limit);
  const items=[];for(const i of records)if(i.tenantId===a.tenantId&&await this.auth.allowed(a,'read',{tenantId:a.tenantId,incidentId:i.id})){
   items.push({id:i.id,version:i.version,title:i.title,category:i.category,breach:i.breach,severity:i.severity,stage:i.stage,reportedAt:i.reportedAt,persons:i.persons,decision:currentAssessment(i)?.decision?.rrosh??null,reviewCycle:activeCycle(i),openObligations:i.obligations.filter(o=>o.status==='APPROVED'||o.status==='PENDING').length,overdueObligations:i.obligations.filter(o=>deadlineState(o,this.clock())==='OVERDUE').length});
  }
  return {items,nextCursor:records.length===limit?records.at(-1)!.id:null};
 }
 private async mutate(a:Actor,id:string,version:number,action:Action,type:string,change:(i:Incident)=>string|Promise<string>,allowClosed=false){await this.permit(a,action,id);const i=await this.get(a,id);if(i.version!==version)throw new IncidentError('CONFLICT','Incident changed; reload');check(i.stage!=='CLOSED'||allowClosed,'Closed incidents cannot be edited');const ref=await change(i);append(i,a,type,ref,this.now());i.version++;await this.repo.replace(i,version);return i}
 async assign(a:Actor,id:string,v:number,input:{ownerId:string;investigatorIds:string[];reason:string}){
  return this.mutate(a,id,v,'assign','ASSIGNMENT_CHANGED',async i=>{
   if(!this.assignments)throw new IncidentError('UNAVAILABLE','Assignment directory unavailable');
   const owner=requireText(input.ownerId,'Owner',200),reason=requireText(input.reason,'Assignment rationale');
   check(Array.isArray(input.investigatorIds)&&input.investigatorIds.length<=50,'Invalid investigator list');
   const investigators=input.investigatorIds.map(value=>requireText(value,'Investigator',200));
   check(new Set(investigators).size===investigators.length,'Duplicate investigator');
   if(!await this.assignments.eligible(a,id,owner,'OWNER'))throw new IncidentError('FORBIDDEN','Assignment not permitted');
   for(const candidate of investigators)if(!await this.assignments.eligible(a,id,candidate,'INVESTIGATOR'))throw new IncidentError('FORBIDDEN','Assignment not permitted');
   const change:AssignmentChange={id:randomUUID(),at:this.now(),by:a.identityId,reason,previousOwnerId:i.ownerId,previousInvestigatorIds:[...(i.investigatorIds??[])],ownerId:owner,investigatorIds:investigators};
   (i.assignmentHistory??=[]).push(change);i.ownerId=owner;i.investigatorIds=investigators;return change.id;
  });
 }
 private beginReview(i:Incident,a:Actor,kind:'REASSESS'|'REOPEN',reason:string){
  const why=requireText(reason,'Review rationale'),previousCycle=activeCycle(i);
  // Preserve old snapshot closure data if reopening a pre-checkpoint record.
  if(kind==='REOPEN'&&!(i.closureHistory??[]).some(c=>c.cycle===previousCycle)){
   const closeEvent=[...i.timeline].reverse().find(e=>e.type==='STAGE_CHANGED'&&e.reference==='CLOSED');
   check(closeEvent&&i.rootCause&&i.lessons&&i.closureReason,'Historical closure record incomplete');
   (i.closureHistory??=[]).push({id:randomUUID(),cycle:previousCycle,at:closeEvent.at,by:closeEvent.actorId,rootCause:i.rootCause,lessons:i.lessons,reason:i.closureReason});
  }
  const change:ReviewChange={id:randomUUID(),cycle:previousCycle+1,at:this.now(),by:a.identityId,reason:why,kind,previousStage:i.stage,
   previousAssessmentId:currentAssessment(i)?.id??null,priorFindings:{rootCause:i.rootCause,lessons:i.lessons,closureReason:i.closureReason},priorImpact:{breach:i.breach,persons:i.persons,dataCategories:[...i.dataCategories],systems:[...i.systems],severity:i.severity}};
  (i.reviewHistory??=[]).push(change);i.reviewCycle=change.cycle;i.stage='INVESTIGATION';
  // Prior approved assessments, tasks, obligations and receipts are never deleted.
  delete i.rootCause;delete i.lessons;delete i.closureReason;
  return change.id;
 }
 async reassess(a:Actor,id:string,v:number,reason:string){
  return this.mutate(a,id,v,'reassess','REASSESSMENT_REQUESTED',i=>{
   check(['ASSESSMENT','DECISION','REMEDIATION','LESSONS'].includes(i.stage)||i.obligations.some(o=>o.cycle===activeCycle(i)&&o.status==='NOT_REQUIRED'),'Reassessment requires active assessment or an earlier regulatory determination');
   return this.beginReview(i,a,'REASSESS',reason);
  });
 }
 async reopen(a:Actor,id:string,v:number,reason:string){
  return this.mutate(a,id,v,'reopen','INCIDENT_REOPENED',i=>{
   check(i.stage==='CLOSED','Only closed incidents can be reopened');
   return this.beginReview(i,a,'REOPEN',reason);
  },true);
 }
 async regulatoryContext(a:Actor,id:string,v:number,input:{awarenessAt:string|null;occurrenceAt:string|null;jurisdictions:string[];organizationRole:string;reason:string}){
  return this.mutate(a,id,v,'regulatory-context','REGULATORY_CONTEXT_RECORDED',i=>{
   check(['REPORTED','TRIAGE','CONTAINMENT','INVESTIGATION','ASSESSMENT','DECISION'].includes(i.stage)&&!currentAssessment(i)?.decision,'Begin a new review before changing approved regulatory facts');
   check(!i.obligations.some(o=>o.cycle===activeCycle(i)&&o.status==='NOT_REQUIRED'),'Begin a new review before changing facts underlying a not-required decision');
   const now=this.now(),awarenessAt=input.awarenessAt===null?null:date(input.awarenessAt),occurrenceAt=input.occurrenceAt===null?null:date(input.occurrenceAt);
   check((!awarenessAt||awarenessAt<=now)&&(!occurrenceAt||occurrenceAt<=now),'Regulatory timestamp cannot be in the future');
   check(Array.isArray(input.jurisdictions)&&input.jurisdictions.length<=50,'Invalid jurisdictions');
   const jurisdictions=input.jurisdictions.map(j=>requireText(j,'Jurisdiction',100));
   check(new Set(jurisdictions).size===jurisdictions.length,'Duplicate jurisdiction');
   const record:RegulatoryContext={id:randomUUID(),cycle:activeCycle(i),by:a.identityId,at:now,reason:requireText(input.reason,'Regulatory context rationale'),awarenessAt,occurrenceAt,jurisdictions,organizationRole:requireText(input.organizationRole,'Organization role',100)};
   (i.regulatoryContextHistory??=[]).push(record);
   // A newly known or earlier clock tightens every affected historical rule
   // without relying on the rule still being in the current catalog.
   for(const o of i.obligations){
    if(!o.rule||o.rule.elapsedMinutes===null||!Number.isSafeInteger(o.rule.elapsedMinutes))continue;
    const candidate=o.rule.clock==='AWARENESS'?awarenessAt:o.rule.clock==='OCCURRENCE'?occurrenceAt:null;
    if(candidate===null)continue;
    const deadline=new Date(Date.parse(candidate)+o.rule.elapsedMinutes*60000).toISOString();
    if(o.deadline===null||deadline<o.deadline){
     const revised:RuleMetadata={...o.rule,clockAt:candidate,clockStatus:'KNOWN'};
     (o.deadlineHistory??=[]).push({at:now,previousDeadline:o.deadline,deadline,previousClockStatus:o.rule.clockStatus,clockStatus:'KNOWN',rule:structuredClone(revised)});
     o.deadline=deadline;o.rule=revised;
    }
   }
   return record.id;
  });
 }
 private applyDrafts(i:Incident,drafts:ObligationDraft[],assessmentId?:string){
  check(Array.isArray(drafts)&&drafts.length>0&&drafts.length<=250,'Compliance assessment required');
  const cycle=activeCycle(i),keys=new Set<string>();
  for(const d of drafts){
   const framework=requireText(d.framework,'Framework',100),ruleVersion=requireText(d.ruleVersion,'Rule version',100),recipient=requireText(d.recipient,'Recipient',300),basis=requireText(d.basis,'Basis'),deadline=d.deadline===null?null:date(d.deadline);
   let rule:RuleMetadata|undefined;
   if(d.rule){
    const r=d.rule;check(['DISCOVERY','AWARENESS','OCCURRENCE','REPORTED','NO_FIXED'].includes(r.clock)&&['KNOWN','MISSING','NO_FIXED'].includes(r.clockStatus),'Invalid regulatory clock');
    check(Number.isSafeInteger(r.warningMinutes)&&r.warningMinutes>=0&&r.warningMinutes<=525600,'Invalid warning interval');
    check(r.clock==='NO_FIXED'?r.elapsedMinutes===null:Number.isSafeInteger(r.elapsedMinutes)&&r.elapsedMinutes!>=0&&r.elapsedMinutes!<=525600,'Invalid rule interval');
    check(/^[a-f0-9]{64}$/.test(r.policyDigest),'Invalid policy digest');
    check(r.fulfillment===undefined||['NOTICE','RECORD'].includes(r.fulfillment),'Invalid fulfillment mode');
    const clockAt=r.clockAt===null?null:date(r.clockAt);
    check(r.clockStatus==='KNOWN'?deadline!==null&&clockAt!==null&&deadline>=clockAt&&r.clock!=='NO_FIXED':deadline===null&&clockAt===null&&(r.clockStatus==='NO_FIXED')===(r.clock==='NO_FIXED'),'Inconsistent clock');
    rule={key:requireText(r.key,'Rule key',300),jurisdiction:requireText(r.jurisdiction,'Jurisdiction',100),source:requireText(r.source,'Rule source',1000),clock:r.clock,clockStatus:r.clockStatus,clockAt,elapsedMinutes:r.elapsedMinutes,warningMinutes:r.warningMinutes,policyDigest:r.policyDigest,...(r.fulfillment===undefined?{}:{fulfillment:r.fulfillment})};
    check(!keys.has(rule.key),'Duplicate rule in evaluation');keys.add(rule.key);
   }
   const existing=rule?i.obligations.find(o=>o.cycle===cycle&&o.rule?.key===rule!.key):undefined;
   if(existing&&rule){
    check(existing.rule!.policyDigest===rule.policyDigest&&existing.rule!.fulfillment===rule.fulfillment,'Rule changed without a new version');
    // Never delete or postpone an earlier deadline. Missing clock can be filled.
    // New earlier information tightens a deadline even after delivery; old values retained.
    if(deadline!==null&&(existing.deadline===null||deadline<existing.deadline)){
     (existing.deadlineHistory??=[]).push({at:this.now(),previousDeadline:existing.deadline,deadline,previousClockStatus:existing.rule!.clockStatus,clockStatus:rule.clockStatus,rule:structuredClone(rule)});
     existing.deadline=deadline;existing.rule=rule;
    }
    if(assessmentId&&!existing.assessmentId)existing.assessmentId=assessmentId;
   }else i.obligations.push({id:randomUUID(),assessmentId,cycle,framework,ruleVersion,recipient,deadline,basis,rule,status:'PENDING'});
  }
 }
 async prepareRegulatory(a:Actor,id:string,v:number){
  return this.mutate(a,id,v,'regulatory-evaluate','REGULATORY_EVALUATED',async i=>{
   if(!this.compliance.preview)throw new IncidentError('UNAVAILABLE','Early regulatory evaluation unavailable');
   const drafts=await this.compliance.preview(structuredClone(i));this.applyDrafts(i,drafts,currentAssessment(i)?.decision?currentAssessment(i)?.id:undefined);
   return String(activeCycle(i));
  });
 }
 async deadlines(a:Actor,id:string){const i=await this.get(a,id);const now=this.clock();return {incidentId:i.id,version:i.version,asOf:now.toISOString(),items:i.obligations.map(o=>({obligationId:o.id,framework:o.framework,recipient:o.recipient,cycle:o.cycle??1,deadline:o.deadline,clockStatus:o.rule?.clockStatus??null,state:deadlineState(o,now),status:o.status}))}}
 async escalateDeadlines(a:Actor,id:string,v:number){
  await this.permit(a,'deadline-escalate',id);
  const snapshot=await this.get(a,id);if(snapshot.version!==v)throw new IncidentError('CONFLICT','Incident changed; reload');
  const now=this.clock(),existing=new Set((snapshot.deadlineEscalations??[]).map(e=>e.key));
  const alerts=snapshot.obligations.flatMap(o=>{const state=deadlineState(o,now);if(state!=='DUE_SOON'&&state!=='OVERDUE'&&state!=='MISSING_CLOCK'&&!(state==='NO_FIXED_DEADLINE'&&o.rule?.clockStatus==='NO_FIXED'))return [];const key=JSON.stringify([o.id,state,o.deadline]);if(existing.has(key))return [];return [{id:randomUUID(),obligationId:o.id,state,deadline:o.deadline,at:now.toISOString(),by:a.identityId,key}] as DeadlineEscalation[]});
  if(!alerts.length)return snapshot;
  return this.mutate(a,id,v,'deadline-escalate','DEADLINE_ESCALATED',i=>{(i.deadlineEscalations??=[]).push(...alerts);return alerts[0].id});
 }
 private noticeFacts(i:Incident,o:Obligation){return createHash('sha256').update(JSON.stringify([activeCycle(i),i.title,i.description,i.breach,i.persons,i.dataCategories,i.systems,i.severity,i.evidence,i.assessments,i.regulatoryContextHistory??[],o.framework,o.ruleVersion,o.recipient,o.basis,o.deadline,o.rule??null])).digest('hex')}
 private noticeObligation(i:Incident,obligationId:string){const o=i.obligations.find(x=>x.id===obligationId);check(o,'Obligation not found');return o}
 private noticeRevision(i:Incident,noticeId:string,revisionId:string){const n=i.notices?.find(x=>x.id===noticeId),r=n?.revisions.at(-1);check(n&&r&&r.id===revisionId,'Current notification revision required');return {n,r,o:this.noticeObligation(i,n.obligationId)}}
 private async verifyNoticeMaterial(a:Actor,i:Incident,input:NoticeDraftInput){
  if(!this.noticePort)throw new IncidentError('UNAVAILABLE','Notification integration unavailable');
  const m=await this.noticePort.resolve(a,i.id,structuredClone(input));
  if(!m||m.tenantId!==a.tenantId||m.incidentId!==i.id||m.obligationId!==input.obligationId||m.documentId!==input.documentId||m.audienceId!==input.audienceId||m.templateId!==input.templateId||m.templateVersion!==input.templateVersion||m.language!==input.language||m.channel!==input.channel||
   ![m.documentSha256,m.audienceSha256,m.templateSha256].every(x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)))throw new IncidentError('UNAVAILABLE','Notification material not verified');
  // Explicit projection prevents provider extras (e.g. actual contact records) entering the snapshot.
  return {tenantId:m.tenantId,incidentId:m.incidentId,obligationId:m.obligationId,documentId:m.documentId,documentSha256:m.documentSha256,audienceId:m.audienceId,audienceSha256:m.audienceSha256,templateId:m.templateId,templateVersion:m.templateVersion,templateSha256:m.templateSha256,language:m.language,channel:m.channel};
 }
 private async reverifyNotice(a:Actor,i:Incident,o:Obligation,r:NoticeRevision){
  check(r.reviewCycle===activeCycle(i)&&r.factsDigest===this.noticeFacts(i,o),'Incident facts changed; revise notification');
  const m=r.material;
  const verified=await this.verifyNoticeMaterial(a,i,{obligationId:m.obligationId,documentId:m.documentId,audienceId:m.audienceId,templateId:m.templateId,templateVersion:m.templateVersion,language:m.language,channel:m.channel,reason:r.reason});
  check(JSON.stringify(verified)===JSON.stringify(m),'Notification material changed; revise notification');
 }
 async draftNotice(a:Actor,id:string,v:number,input:NoticeDraftInput){
  return this.mutate(a,id,v,'notice-draft','NOTICE_DRAFTED',async i=>{
   const o=this.noticeObligation(i,input.obligationId);
   check((o.status==='PENDING'||o.status==='APPROVED')&&o.rule?.fulfillment!=='RECORD','Unresolved notification obligation required');
   const n=i.notices?.find(x=>x.obligationId===o.id),prior=n?.revisions.at(-1);
   check(!prior||prior.status==='DRAFT'||prior.status==='APPROVED','Notification already handed off or resolved');
   check((n?.revisions.length??0)<100,'Notification revision limit reached');
   const sanitized:NoticeDraftInput={obligationId:o.id,documentId:requireText(input.documentId,'Document version ID',200),audienceId:requireText(input.audienceId,'Audience version ID',200),templateId:requireText(input.templateId,'Template ID',200),templateVersion:requireText(input.templateVersion,'Template version',100),language:requireText(input.language,'Language',35),channel:input.channel,reason:requireText(input.reason,'Draft rationale')};
   check(['EMAIL','LETTER','PORTAL','REGULATOR_PORTAL','OTHER'].includes(sanitized.channel)&&/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(sanitized.language),'Invalid channel or language');
   const material=await this.verifyNoticeMaterial(a,i,sanitized);
   const revision:NoticeRevision={id:randomUUID(),revision:(prior?.revision??0)+1,reviewCycle:activeCycle(i),createdBy:a.identityId,createdAt:this.now(),reason:sanitized.reason,factsDigest:this.noticeFacts(i,o),material,status:'DRAFT',receipts:[]};
   if(n&&prior){prior.status='SUPERSEDED';n.revisions.push(revision)}else (i.notices??=[]).push({id:randomUUID(),obligationId:o.id,revisions:[revision]});
   return revision.id;
  });
 }
 async approveNotice(a:Actor,id:string,v:number,noticeId:string,revisionId:string,reason:string){
  return this.mutate(a,id,v,'notice-approve','NOTICE_APPROVED',async i=>{
   const {r,o}=this.noticeRevision(i,noticeId,revisionId);
   check(o.status==='APPROVED'&&r.status==='DRAFT','Approved obligation and draft required');
   check(r.createdBy!==a.identityId,'Independent notification approver required');
   const why=requireText(reason,'Approval rationale');await this.reverifyNotice(a,i,o,r);
   r.approval={by:a.identityId,at:this.now(),reason:why};r.status='APPROVED';return r.id;
  });
 }
 async handoffNotice(a:Actor,id:string,v:number,noticeId:string,revisionId:string,reason:string){
  return this.mutate(a,id,v,'notice-handoff','NOTICE_HANDOFF_AUTHORIZED',async i=>{
   const {r,o}=this.noticeRevision(i,noticeId,revisionId);
   check(o.status==='APPROVED'&&r.status==='APPROVED'&&r.approval,'Independently approved notification required');
   const why=requireText(reason,'Handoff rationale');await this.reverifyNotice(a,i,o,r);
   r.handoff={id:randomUUID(),by:a.identityId,at:this.now(),reason:why};r.status='HANDED_OFF';return r.id;
  });
 }
 async recordNoticeReceipt(a:Actor,id:string,v:number,noticeId:string,revisionId:string,receiptId:string){
  return this.mutate(a,id,v,'notice-receipt','NOTICE_RECEIPT_RECORDED',async i=>{
   const {r,o}=this.noticeRevision(i,noticeId,revisionId);
   check(o.status==='APPROVED'&&r.status==='HANDED_OFF'&&r.handoff,'Authorized handoff required');
   const receipt=requireText(receiptId,'Receipt version ID',200);
   check(r.receipts.length<250,'Receipt limit reached');
   check(!(i.notices??[]).some(n=>n.revisions.some(v=>v.receipts.some(x=>x.proof.receiptId===receipt))),'Receipt already recorded');
   if(!this.noticePort)throw new IncidentError('UNAVAILABLE','Notification integration unavailable');
   const proof=await this.noticePort.verifyReceipt(a,id,structuredClone(r),receipt);
   if(!proof||proof.tenantId!==a.tenantId||proof.incidentId!==id||proof.obligationId!==o.id||proof.noticeVersionId!==r.id||proof.handoffId!==r.handoff.id||proof.receiptId!==receipt||proof.documentSha256!==r.material.documentSha256||proof.audienceSha256!==r.material.audienceSha256||typeof proof.receiptSha256!=='string'||!/^[a-f0-9]{64}$/.test(proof.receiptSha256)||!['FAILED','PARTIAL','COMPLETE'].includes(proof.outcome))throw new IncidentError('UNAVAILABLE','Delivery evidence not verified');
   const occurredAt=date(proof.occurredAt),now=this.now();
   check(occurredAt>=r.handoff.at&&occurredAt<=now,'Invalid delivery timestamp');
   check(!r.receipts.some(x=>x.proof.receiptSha256===proof.receiptSha256),'Duplicate proof digest');
   // Verified actual delivery time, not the later time at which a receipt was entered.
   const verified:NoticeProof={tenantId:proof.tenantId,incidentId:proof.incidentId,obligationId:proof.obligationId,noticeVersionId:proof.noticeVersionId,handoffId:proof.handoffId,receiptId:proof.receiptId,receiptSha256:proof.receiptSha256,documentSha256:proof.documentSha256,audienceSha256:proof.audienceSha256,outcome:proof.outcome,occurredAt};
   r.receipts.push({proof:verified,recordedBy:a.identityId,recordedAt:now});
   if(verified.outcome==='COMPLETE'){r.status='COMPLETE';o.status='DONE';o.receipt=receipt;o.completedBy=a.identityId;o.completedAt=occurredAt}
   return r.id;
  });
 }
 async notificationHistory(a:Actor,id:string){const i=await this.get(a,id);return {incidentId:id,version:i.version,notices:i.notices??[]}}
 async classify(a:Actor,id:string,v:number,input:{breach:Incident['breach'];persons:number|null;dataCategories:string[];systems:string[]}){return this.mutate(a,id,v,'update','CLASSIFIED',i=>{check(i.stage==='TRIAGE'||i.stage==='CONTAINMENT'||i.stage==='INVESTIGATION','Classification only during triage/investigation');check(['SUSPECTED','CONFIRMED','NOT_A_BREACH','NOT_APPLICABLE'].includes(input.breach),'Invalid breach state');check(i.category!=='PRIVACY'||input.breach!=='NOT_APPLICABLE','Privacy incidents require classification');check(input.persons===null||Number.isSafeInteger(input.persons)&&input.persons>=0,'Invalid affected count');check(Array.isArray(input.dataCategories)&&Array.isArray(input.systems)&&input.dataCategories.length<=100&&input.systems.length<=100,'Invalid categories or systems');i.breach=input.breach;i.persons=input.persons;i.dataCategories=input.dataCategories.map(x=>requireText(x,'Data category',120));i.systems=input.systems.map(x=>requireText(x,'System',120));return id})}
 async comment(a:Actor,id:string,v:number,text:string){return this.mutate(a,id,v,'update','COMMENT_ADDED',i=>{i.comments.push({by:a.identityId,at:this.now(),text:requireText(text,'Comment')});return String(i.comments.length)})}
 async addEvidence(a:Actor,id:string,v:number,e:{documentId:string;sha256:string;description:string}){return this.mutate(a,id,v,'update','EVIDENCE_LINKED',i=>{check(/^[a-f0-9]{64}$/.test(e.sha256),'Invalid SHA-256');const item={id:randomUUID(),documentId:requireText(e.documentId,'Document ID',200),sha256:e.sha256,description:requireText(e.description,'Description'),addedBy:a.identityId,at:this.now()};i.evidence.push(item);return item.id})}
 async addTask(a:Actor,id:string,v:number,title:string){return this.mutate(a,id,v,'update','TASK_CREATED',i=>{const task={id:randomUUID(),title:requireText(title,'Task',300),done:false};i.tasks.push(task);return task.id})}
 async completeTask(a:Actor,id:string,v:number,taskId:string){return this.mutate(a,id,v,'update','TASK_COMPLETED',i=>{const t=i.tasks.find(x=>x.id===taskId);check(t&&!t.done,'Task unavailable');t.done=true;return taskId})}
 async assess(a:Actor,id:string,v:number,f:RiskFactors){return this.mutate(a,id,v,'assess','RISK_ASSESSED',i=>{check(i.stage==='ASSESSMENT','Assessment stage required');for(const value of [f.sensitivity,f.misuse,f.harm,f.containment])check(Number.isInteger(value)&&value>=1&&value<=5,'Risk factors must be integers 1–5');const {score,rating}=this.riskPolicy.evaluate(structuredClone(f));check(Number.isFinite(score)&&['LOW','MEDIUM','HIGH','CRITICAL'].includes(rating),'Invalid risk policy result');const assessment:Assessment={policyVersion:this.riskPolicy.version,cycle:activeCycle(i),id:randomUUID(),assessorId:a.identityId,at:this.now(),sensitivity:f.sensitivity,misuse:f.misuse,harm:f.harm,containment:f.containment,rationale:requireText(f.rationale,'Risk rationale'),score,rating};i.assessments.push(assessment);return assessment.id})}
 async decide(a:Actor,id:string,v:number,rrosh:'YES'|'NO'|'UNDETERMINED',rationale:string){return this.mutate(a,id,v,'approve','DECISION_APPROVED',async i=>{check(i.stage==='DECISION','Decision stage required');const assessment=currentAssessment(i);check(assessment&&!assessment.decision,'Pending assessment required');check(assessment.assessorId!==a.identityId,'Independent approver required');check(['YES','NO'].includes(rrosh),'A final determination is required; keep unresolved cases in decision review');assessment.decision={by:a.identityId,at:this.now(),rationale:requireText(rationale,'Decision rationale'),rrosh};const drafts=await this.compliance.evaluate(structuredClone(i));this.applyDrafts(i,drafts,assessment.id);return assessment.id})}
 async obligation(a:Actor,id:string,v:number,obligationId:string,kind:'APPROVE'|'NOT_REQUIRED'|'DONE',detail:string){return this.mutate(a,id,v,kind==='DONE'?'notify':'approve','OBLIGATION_'+kind,i=>{check(['APPROVE','NOT_REQUIRED','DONE'].includes(kind),'Invalid obligation action');const o=i.obligations.find(x=>x.id===obligationId);check(o,'Obligation not found');const note=requireText(detail,'Evidence or rationale');if(kind==='DONE'){check(o.status==='APPROVED','Approve before recording delivery');check(o.rule?.fulfillment!=='NOTICE'&&!(i.notices??[]).some(n=>n.obligationId===o.id),'Verified notification receipt required');o.status='DONE';o.receipt=note;o.completedBy=a.identityId;o.completedAt=this.now()}else{check(o.status==='PENDING','Pending obligation required');o.status=kind==='APPROVE'?'APPROVED':'NOT_REQUIRED';o.approvedBy=a.identityId;o.approvedAt=this.now();o.rationale=note;if(kind==='NOT_REQUIRED'){const rev=i.notices?.find(n=>n.obligationId===o.id)?.revisions.at(-1);if(rev)rev.status='CANCELLED'}}return o.id})}
 async transition(a:Actor,id:string,v:number,next:Stage,reason:string){return this.mutate(a,id,v,next==='CLOSED'?'close':'update','STAGE_CHANGED',i=>{const why=requireText(reason,'Transition rationale');check(stages.indexOf(next)===stages.indexOf(i.stage)+1,'Illegal lifecycle transition');if(next==='ASSESSMENT')check(i.breach!=='SUSPECTED','Resolve breach classification first');if(next==='DECISION')check(currentAssessment(i)&&!currentAssessment(i)?.decision,'Pending risk assessment required for current review');if(next==='REMEDIATION')check(currentAssessment(i)?.decision?.rrosh!=='UNDETERMINED'&&currentAssessment(i)?.decision&&i.obligations.some(o=>o.assessmentId===currentAssessment(i)?.id||(!o.assessmentId&&activeCycle(i)===1)),'Approved determination and obligations required for current review');if(next==='LESSONS'){check(i.tasks.every(t=>t.done),'Complete corrective tasks');i.rootCause=why}if(next==='CLOSED'){check(i.obligations.every(o=>o.status==='DONE'||o.status==='NOT_REQUIRED'),'Resolve obligations before closing');check(i.obligations.every(o=>o.status==='NOT_REQUIRED'||o.rule?.clockStatus!=='MISSING'),'Resolve missing regulatory clock before closing');check(i.tasks.every(t=>t.done),'Open tasks remain');check(i.rootCause,'Root cause required');i.lessons=why;i.closureReason=why;(i.closureHistory??=[]).push({id:randomUUID(),cycle:activeCycle(i),at:this.now(),by:a.identityId,rootCause:i.rootCause,lessons:why,reason:why})}i.stage=next;i.comments.push({by:a.identityId,at:this.now(),text:why});return next})}
}
