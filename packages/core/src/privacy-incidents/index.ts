import {detectionDigest,detectionUuid,detectionCaseId,normalizeDetection,detectionPending,verifyDetectionHistory,type DetectionPort,type DetectionReceipt,type DetectionReview} from './detection.ts';
import {aiFacts,aiDigest,validateAiReceipt,verifyAiHistory,INCIDENT_AI_FEATURE,INCIDENT_AI_SCHEMA,type IncidentAiPort,type IncidentAiInput,type IncidentAiRecommendation,type IncidentAiReview} from './assistant.ts';
import { createHash, randomUUID } from 'node:crypto';

export type Category = 'SECURITY'|'PRIVACY'|'COMPLIANCE'|'DATA'|'THIRD_PARTY';
export type Stage = 'REPORTED'|'TRIAGE'|'CONTAINMENT'|'INVESTIGATION'|'ASSESSMENT'|'DECISION'|'REMEDIATION'|'LESSONS'|'CLOSED';
export type RootCauseCategory='HUMAN_ERROR'|'PROCESS_FAILURE'|'TECHNICAL_FAILURE'|'THIRD_PARTY'|'MALICIOUS_ACTIVITY'|'PHYSICAL_LOSS'|'OTHER'|'UNKNOWN';
export type RootCauseClassification={id:string;cycle:number;category:RootCauseCategory;reason:string;by:string;at:string};
export type IncidentReportFilter={from?:string;to?:string;category?:Category;severity?:'LOW'|'MEDIUM'|'HIGH'|'CRITICAL';stage?:Stage;mine?:boolean};
export type IncidentWorkReason='OVERDUE'|'DUE_SOON'|'MISSING_CLOCK'|'QUALITATIVE_TIMING'|'PENDING_DETERMINATION'|'PENDING_NOTICE'|'OPEN_TASKS'|'HIGH_SEVERITY'|'TRIAGE_REQUIRED'|'ACTIVE_INVESTIGATION'|'DETECTION_REVIEW';
export type Actor = Readonly<{tenantId:string; identityId:string}>;
export type Action = 'create'|'read'|'list'|'update'|'assess'|'approve'|'notify'|'close'|'assign'|'reassess'|'reopen'|'regulatory-context'|'regulatory-evaluate'|'deadline-escalate'|'notice-draft'|'notice-approve'|'notice-handoff'|'notice-receipt'|'evidence-register'|'evidence-read'|'evidence-verify'|'evidence-transfer'|'evidence-hold'|'evidence-release'|'evidence-attest'|'evidence-export'|'analytics'|'work-queue'|'breach-register'|'root-cause'|'ai-request'|'ai-read'|'ai-review'|'detection-ingest'|'detection-read'|'detection-review';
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
export type EvidenceKind='EMAIL'|'LOG'|'DOCUMENT'|'IMAGE'|'SYSTEM_EXPORT'|'INTERVIEW'|'OTHER';
export type EvidenceMaterial={tenantId:string;incidentId:string;documentId:string;sha256:string;sizeBytes:number;scanStatus:'CLEAN'|'QUARANTINED';retentionPolicyId:string;retentionPolicyVersion:string;retainUntil:string|null};
export type EvidenceHold={id:string;status:'REQUESTED'|'ACTIVE'|'RELEASE_REQUESTED'|'RELEASE_AUTHORIZED'|'RELEASED';requestedBy:string;requestedAt:string;reason:string;releaseRequestedBy?:string;releaseReason?:string;releaseApprovedBy?:string;activationProofId?:string;releaseProofId?:string};
export type EvidenceCustodyEvent={sequence:number;at:string;by:string;kind:string;reason:string;custodianId:string;pendingTransferTo:string|null;integrity:GovernedEvidence['integrity'];observedSha256:string;stateDigest:string;previousHash:string;hash:string};
export type GovernedEvidence={id:string;material:EvidenceMaterial;kind:EvidenceKind;description:string;custodianId:string;registeredBy:string;registeredAt:string;integrity:'VERIFIED'|'MISMATCH';lastVerifiedAt:string;observedSha256:string;pendingTransfer?:{to:string;by:string;at:string};holds:EvidenceHold[];history:EvidenceCustodyEvent[]};
export type EvidenceHoldProof={tenantId:string;incidentId:string;documentId:string;holdId:string;proofId:string;status:'ACTIVE'|'RELEASED';sha256:string};
export interface GovernedEvidencePort {
 /** Authorize the specific actor, action, case and immutable DMS version. Compute/verify actual bytes; never accept caller hashes.
  * Registration includes a reviewed retention policy; subsequent calls report actual current integrity. */
 inspect(actor:Actor,incidentId:string,documentId:string,action:Action):Promise<EvidenceMaterial|null>;
 eligibleCustodian(actor:Actor,incidentId:string,documentId:string,identityId:string):Promise<boolean>;
 /** Attest actual storage hold enforcement or release; no mutation from the incident transaction. */
 verifyHold(actor:Actor,incidentId:string,documentId:string,holdId:string,proofId:string):Promise<EvidenceHoldProof|null>;
}
export type EvidenceManifest={id:string;tenantId:string;incidentId:string;caseVersion:number;createdBy:string;createdAt:string;purpose:string;entries:{evidenceId:string;documentId:string;sha256:string;sizeBytes:number;scanStatus:EvidenceMaterial['scanStatus'];custodyHead:string;retentionPolicyId:string;retentionPolicyVersion:string;retainUntil:string|null;activeHoldIds:string[]}[];digest:string};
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
export type Incident = {id:string; tenantId:string; version:number; title:string; description:string; category:Category; breach:'SUSPECTED'|'CONFIRMED'|'NOT_A_BREACH'|'NOT_APPLICABLE'; discoveryAt:string; reportedAt:string; reporterId:string; ownerId:string; investigatorIds?:string[];assignmentHistory?:AssignmentChange[];reviewCycle?:number;reviewHistory?:ReviewChange[];closureHistory?:ClosureRecord[];regulatoryContextHistory?:RegulatoryContext[];deadlineEscalations?:DeadlineEscalation[];notices?:IncidentNotice[];stage:Stage; severity:string; persons:number|null; dataCategories:string[]; systems:string[]; timeline:TimelineEvent[]; assessments:Assessment[]; evidence:Evidence[];governedEvidence?:GovernedEvidence[];evidenceManifests?:EvidenceManifest[]; obligations:Obligation[]; tasks:{id:string; title:string; done:boolean}[]; comments:{by:string; at:string; text:string}[]; rootCause?:string;rootCauseClassifications?:RootCauseClassification[]; lessons?:string; closureReason?:string;aiRecommendations?:IncidentAiRecommendation[];aiReviews?:IncidentAiReview[];detections?:DetectionReceipt[];detectionReviews?:DetectionReview[];};
export interface IncidentRepository { find(tenantId:string,id:string):Promise<Incident|undefined>; list(tenantId:string):Promise<Incident[]>; page(tenantId:string,after:string|null,limit:number):Promise<Incident[]>; insert(incident:Incident):Promise<void>; replace(incident:Incident, expectedVersion:number):Promise<void>; detectionIncident?(tenantId:string,connectorId:string,eventId:string):Promise<string|undefined> }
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
const sha=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const isHash=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
function evidenceState(e:GovernedEvidence){const {history,...state}=e;return sha(state)}
function custody(e:GovernedEvidence,a:Actor,at:string,kind:string,reason:string){
 const data={sequence:e.history.length+1,at,by:a.identityId,kind,reason,custodianId:e.custodianId,pendingTransferTo:e.pendingTransfer?.to??null,integrity:e.integrity,observedSha256:e.observedSha256,stateDigest:evidenceState(e),previousHash:e.history.at(-1)?.hash??'GENESIS'};
 const event={...data,hash:sha(data)};e.history.push(event);return e.id+':'+event.hash;
}
export function verifyGovernedEvidence(i:Incident):boolean {
 try{
  const anchors=new Map<string,string>();for(const t of i.timeline)if(t.type.startsWith('GOV_EVIDENCE_')&&t.type!=='GOV_EVIDENCE_INDEX'){if(anchors.has(t.reference))return false;anchors.set(t.reference,t.type)}
  for(const e of i.governedEvidence??[]){
   if(!e.history.length||e.material.tenantId!==i.tenantId||e.material.incidentId!==i.id||e.history.at(-1)?.stateDigest!==evidenceState(e))return false;
   for(const [idx,h] of e.history.entries()){const {hash,...data}=h,ref=e.id+':'+hash;if(h.sequence!==idx+1||h.previousHash!==(e.history[idx-1]?.hash??'GENESIS')||sha(data)!==hash||anchors.get(ref)!=='GOV_EVIDENCE_'+h.kind)return false;anchors.delete(ref)}
  }
  for(const m of i.evidenceManifests??[]){const {digest,...data}=m,ref=m.id+':'+digest;if(m.tenantId!==i.tenantId||m.incidentId!==i.id||sha(data)!==digest||anchors.get(ref)!=='GOV_EVIDENCE_MANIFEST')return false;anchors.delete(ref)}
  return anchors.size===0;
 }catch{return false}
}
export class MemoryIncidentRepository implements IncidentRepository {
 private records=new Map<string,Incident>();
 private detectionIndex=new Map<string,string>();
 async detectionIncident(t:string,c:string,e:string){return this.detectionIndex.get(JSON.stringify([t,c,e]))}
 private recordDetection(i:Incident){if(!['DETECTION_REPORTED','DETECTION_CORRELATED'].includes(i.timeline.at(-1)?.type??''))return;const r=i.detections?.at(-1);if(!r||!verifyDetectionHistory(i))throw new IncidentError('INTEGRITY','Invalid detection history');const k=JSON.stringify([i.tenantId,r.event.connectorId,r.event.eventId]);if(this.detectionIndex.has(k))throw new IncidentError('CONFLICT','Detection already recorded');this.detectionIndex.set(k,i.id)}
 private key(t:string,id:string){return JSON.stringify([t,id])}
 async find(t:string,id:string){const record=this.records.get(this.key(t,id));return record&&structuredClone(record)}
 async list(t:string){return [...this.records.values()].filter(x=>x.tenantId===t).map(x=>structuredClone(x))}
 async page(t:string,after:string|null,limit:number){return (await this.list(t)).filter(x=>after===null||x.id>after).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0).slice(0,limit)}
 async insert(i:Incident){const k=this.key(i.tenantId,i.id);if(this.records.has(k))throw new IncidentError('CONFLICT','Duplicate incident');this.recordDetection(i);this.records.set(k,structuredClone(i))}
 async replace(i:Incident,v:number){const key=this.key(i.tenantId,i.id), old=this.records.get(key);if(!old||old.version!==v||i.version!==v+1)throw new IncidentError('CONFLICT','Incident changed; reload');this.recordDetection(i);this.records.set(key,structuredClone(i))}
}
const categoryValues:Category[]=['SECURITY','PRIVACY','COMPLIANCE','DATA','THIRD_PARTY'];
const severityValues=['LOW','MEDIUM','HIGH','CRITICAL'] as const;
const rootCauseValues:RootCauseCategory[]=['HUMAN_ERROR','PROCESS_FAILURE','TECHNICAL_FAILURE','THIRD_PARTY','MALICIOUS_ACTIVITY','PHYSICAL_LOSS','OTHER','UNKNOWN'];
const counts=<T extends string>(keys:readonly T[])=>Object.fromEntries(keys.map(key=>[key,0])) as Record<T,number>;
const decisionValue=(i:Incident)=>currentAssessment(i)?.decision?.rrosh??'UNDETERMINED';
const currentRootCause=(i:Incident)=>i.rootCauseClassifications?.filter(x=>x.cycle===activeCycle(i)).at(-1)?.category??'UNKNOWN';
const activeObligation=(o:Obligation)=>o.status==='PENDING'||o.status==='APPROVED';
function reportRow(i:Incident,now:Date){
 const states=i.obligations.map(o=>deadlineState(o,now)),open=i.obligations.filter(activeObligation);
 const actionable=new Set<IncidentWorkReason>();
 if(states.includes('OVERDUE'))actionable.add('OVERDUE');if(states.includes('DUE_SOON'))actionable.add('DUE_SOON');if(states.includes('MISSING_CLOCK'))actionable.add('MISSING_CLOCK');if(states.includes('NO_FIXED_DEADLINE'))actionable.add('QUALITATIVE_TIMING');
 if(i.stage!=='CLOSED'){
  if(detectionPending(i).length)actionable.add('DETECTION_REVIEW');
  if(i.stage==='REPORTED'||i.stage==='TRIAGE')actionable.add('TRIAGE_REQUIRED');
  if(i.stage==='DECISION'&&decisionValue(i)==='UNDETERMINED'||open.some(o=>o.status==='PENDING'))actionable.add('PENDING_DETERMINATION');
  if(open.some(o=>o.status==='APPROVED'&&(o.rule?.fulfillment==='NOTICE'||i.notices?.some(n=>n.obligationId===o.id))))actionable.add('PENDING_NOTICE');
  if(i.tasks.some(t=>!t.done))actionable.add('OPEN_TASKS');
  if(i.severity==='HIGH'||i.severity==='CRITICAL')actionable.add('HIGH_SEVERITY');
  if(!actionable.size)actionable.add('ACTIVE_INVESTIGATION');
 }
 const deadlines=open.flatMap(o=>o.deadline?[o.deadline]:[]).sort();
 const isNotice=(o:Obligation)=>o.rule?.fulfillment==='NOTICE'||!!i.notices?.some(n=>n.obligationId===o.id);
 const notificationObligations=i.obligations.filter(isNotice);
 const notices=notificationObligations.map(o=>({status:o.status,state:deadlineState(o,now)}));
 const notificationDecision: 'REQUIRED'|'NOT_REQUIRED'|'PENDING'|'NOT_EVALUATED'=!notices.length?'NOT_EVALUATED':notices.some(n=>n.status==='APPROVED'||n.status==='DONE')?'REQUIRED':notices.some(n=>n.status==='PENDING')?'PENDING':'NOT_REQUIRED';
 const review=activeCycle(i),assessment=currentAssessment(i);
 const firstTriage=i.timeline.find(t=>t.type==='STAGE_CHANGED'&&t.reference==='TRIAGE')?.at;
 const firstContainment=i.timeline.find(t=>t.type==='STAGE_CHANGED'&&t.reference==='CONTAINMENT')?.at;
 const latestClosure=i.stage==='CLOSED'?[...i.timeline].reverse().find(t=>t.type==='STAGE_CHANGED'&&t.reference==='CLOSED')?.at:undefined;
 const elapsed=(at:string|undefined)=>{if(!at)return null;const delta=Date.parse(at)-Date.parse(i.reportedAt);return Number.isFinite(delta)&&delta>=0?delta/3600000:null};
 return {id:i.id,version:i.version,title:i.title,category:i.category,breach:i.breach,severity:i.severity,stage:i.stage,reportedAt:i.reportedAt,persons:i.persons,decision:decisionValue(i),notificationDecision,risk:assessment?.rating??'UNASSESSED',reviewCycle:review,rootCauseCategory:currentRootCause(i),openObligations:open.length,overdueObligations:states.filter(s=>s==='OVERDUE').length,nextDeadline:deadlines[0]??null,openTasks:i.tasks.filter(t=>!t.done).length,causes:[...actionable],obligationStates:states,obligationStatuses:i.obligations.map(o=>o.status),notices,taskCount:i.tasks.length,triageHours:elapsed(firstTriage),containmentStartHours:elapsed(firstContainment),closureHours:elapsed(latestClosure)};
}
function publicReportRow(r:ReturnType<typeof reportRow>){const {obligationStates,obligationStatuses,notices,taskCount,triageHours,containmentStartHours,closureHours,...row}=r;return row}
const workOrder:IncidentWorkReason[]=['OVERDUE','DUE_SOON','MISSING_CLOCK','QUALITATIVE_TIMING','DETECTION_REVIEW','PENDING_DETERMINATION','PENDING_NOTICE','HIGH_SEVERITY','TRIAGE_REQUIRED','OPEN_TASKS','ACTIVE_INVESTIGATION'];
export class IncidentService {
 constructor(private repo:IncidentRepository,private auth:AuthorizationPort,private compliance:CompliancePort,private clock:()=>Date=()=>new Date(),private riskPolicy:RiskPolicy=defaultRiskPolicy,private assignments?:AssignmentPort,private noticePort?:IncidentNoticePort,private governedEvidencePort?:GovernedEvidencePort,private aiPort?:IncidentAiPort,private detectionPort?:DetectionPort){}
 private async permit(a:Actor,action:Action,id?:string){if(!a?.tenantId||!a?.identityId||!await this.auth.allowed(a,action,{tenantId:a.tenantId,incidentId:id}))throw new IncidentError('FORBIDDEN','Access denied')}
 private now(){return this.clock().toISOString()}
 async create(a:Actor,input:{title:string;description:string;category:Category;discoveryAt:string;severity:string}) {await this.permit(a,'create');check(['SECURITY','PRIVACY','COMPLIANCE','DATA','THIRD_PARTY'].includes(input.category),'Invalid category');check(['LOW','MEDIUM','HIGH','CRITICAL'].includes(input.severity),'Invalid severity');const now=this.now(), discoveryAt=date(input.discoveryAt);check(discoveryAt<=now,'Discovery cannot be in future');const i:Incident={id:randomUUID(),tenantId:a.tenantId,version:1,title:requireText(input.title,'Title',200),description:requireText(input.description,'Description'),category:input.category,breach:input.category==='PRIVACY'?'SUSPECTED':'NOT_APPLICABLE',discoveryAt,reportedAt:now,reporterId:a.identityId,ownerId:a.identityId,investigatorIds:[],assignmentHistory:[],reviewCycle:1,reviewHistory:[],closureHistory:[],regulatoryContextHistory:[],deadlineEscalations:[],notices:[],stage:'REPORTED',severity:input.severity,persons:null,dataCategories:[],systems:[],timeline:[],assessments:[],evidence:[],obligations:[],tasks:[],comments:[]};append(i,a,'REPORTED',i.id,now);await this.repo.insert(i);return structuredClone(i)}
 private caseView(i:Incident):Incident {const view=structuredClone(i);delete view.governedEvidence;delete view.evidenceManifests;delete view.aiRecommendations;delete view.aiReviews;delete view.detections;delete view.detectionReviews;if(this.governedEvidencePort)view.evidence=[];return view}
 private async load(a:Actor,id:string){await this.permit(a,'read',id);const i=await this.repo.find(a.tenantId,id);if(!i||i.tenantId!==a.tenantId)throw new IncidentError('NOT_FOUND','Incident not found');if(!verifyTimeline(i.timeline)||(!verifyGovernedEvidence(i)||!verifyAiHistory(i)||!verifyDetectionHistory(i)))throw new IncidentError('INTEGRITY','Evidence history integrity failure');return i}
 async get(a:Actor,id:string){return this.caseView(await this.load(a,id))}
 async list(a:Actor){await this.permit(a,'list');const records=await this.repo.list(a.tenantId);const visible=[];for(const i of records)if(i.tenantId===a.tenantId&&await this.auth.allowed(a,'read',{tenantId:a.tenantId,incidentId:i.id})){if((!verifyGovernedEvidence(i)||!verifyAiHistory(i)||!verifyDetectionHistory(i)))throw new IncidentError('INTEGRITY','Evidence history integrity failure');visible.push(this.caseView(i))}return visible}
 async registerPage(a:Actor,after:string|null,limit:number){
  await this.permit(a,'list');check(Number.isInteger(limit)&&limit>=1&&limit<=100,'Page size must be 1–100');
  const records=await this.repo.page(a.tenantId,after,limit);
  const items=[];for(const i of records)if(i.tenantId===a.tenantId&&await this.auth.allowed(a,'read',{tenantId:a.tenantId,incidentId:i.id})){
   items.push({id:i.id,version:i.version,title:i.title,category:i.category,breach:i.breach,severity:i.severity,stage:i.stage,reportedAt:i.reportedAt,persons:i.persons,decision:currentAssessment(i)?.decision?.rrosh??null,reviewCycle:activeCycle(i),openObligations:i.obligations.filter(o=>o.status==='APPROVED'||o.status==='PENDING').length,overdueObligations:i.obligations.filter(o=>deadlineState(o,this.clock())==='OVERDUE').length});
  }
  return {items,nextCursor:records.length===limit?records.at(-1)!.id:null};
 }
 private async reportRows(a:Actor,action:'analytics'|'work-queue'|'breach-register',filter:IncidentReportFilter){
  await this.permit(a,'list');await this.permit(a,action);
  check(filter&&typeof filter==='object'&&!Array.isArray(filter)&&Object.keys(filter).every(k=>['from','to','category','severity','stage','mine'].includes(k)),'Invalid report filters');
  const from=filter.from===undefined?null:date(filter.from),to=filter.to===undefined?null:date(filter.to);
  check(!from||!to||from<to,'Invalid reporting period');
  check(filter.category===undefined||categoryValues.includes(filter.category),'Invalid report category');check(filter.severity===undefined||severityValues.includes(filter.severity),'Invalid report severity');check(filter.stage===undefined||stages.includes(filter.stage),'Invalid report stage');check(filter.mine===undefined||typeof filter.mine==='boolean','Invalid work scope');
  const now=this.clock(),rows:ReturnType<typeof reportRow>[]=[];let after:string|null=null,scanned=0;const seen=new Set<string>();
  // Complete bounded scan, never silently publish a partial denominator. Each
  // page uses the store's native cursor order, not JS string ordering.
  do{
   const page=await this.repo.page(a.tenantId,after,100);
   if(!Array.isArray(page)||page.length>100)throw new IncidentError('INTEGRITY','Invalid report page');
   for(const i of page){
    if(i.tenantId!==a.tenantId||seen.has(i.id))throw new IncidentError('INTEGRITY','Invalid report scope');
    seen.add(i.id);if(++scanned>5000)throw new IncidentError('UNAVAILABLE','Reporting scan limit exceeded');
    if(!await this.auth.allowed(a,'read',{tenantId:a.tenantId,incidentId:i.id})||!await this.auth.allowed(a,action,{tenantId:a.tenantId,incidentId:i.id}))continue;
    if(!verifyTimeline(i.timeline)||(!verifyGovernedEvidence(i)||!verifyAiHistory(i)||!verifyDetectionHistory(i)))throw new IncidentError('INTEGRITY','Report record integrity failure');
    if((from&&i.reportedAt<from)||(to&&i.reportedAt>=to)||(filter.category&&i.category!==filter.category)||(filter.severity&&i.severity!==filter.severity)||(filter.stage&&i.stage!==filter.stage)||(filter.mine&&i.ownerId!==a.identityId&&!(i.investigatorIds??[]).includes(a.identityId)))continue;
    rows.push(reportRow(i,now));
   }
   after=page.length===100?page.at(-1)!.id:null;
  }while(after!==null);
  return {asOf:now.toISOString(),rows};
 }
 async analytics(a:Actor,filter:IncidentReportFilter={}){
  const {asOf,rows}=await this.reportRows(a,'analytics',filter);
  const byCategory=counts(categoryValues),bySeverity=counts(severityValues),byStage=counts(stages),byRisk=counts(['LOW','MEDIUM','HIGH','CRITICAL','UNASSESSED'] as const),byDecision=counts(['YES','NO','UNDETERMINED'] as const),byRootCause=counts(rootCauseValues),byBreach=counts(['SUSPECTED','CONFIRMED','NOT_A_BREACH','NOT_APPLICABLE'] as const);
  const byDeadline=counts(['OPEN','DUE_SOON','OVERDUE','MISSING_CLOCK','NO_FIXED_DEADLINE','NOT_REQUIRED','RESOLVED_ON_TIME','RESOLVED_LATE','RESOLVED_UNKNOWN'] as const);
  const obligationStatus=counts(['PENDING','APPROVED','DONE','NOT_REQUIRED'] as const),workReasons=counts(workOrder);
  const monthly=new Map<string,{reported:number;confirmed:number}>(),notification={pendingDecision:0,approvedOpen:0,notRequired:0,completedOnTime:0,completedLate:0,completedUnknownTiming:0};
  let knownAffectedSum=0,knownAffectedCases=0,unknownAffectedCases=0,tasks=0,openTasks=0;
  for(const r of rows){
   byCategory[r.category]++;bySeverity[r.severity as typeof severityValues[number]]++;byStage[r.stage]++;if(Object.hasOwn(byRisk,r.risk))byRisk[r.risk as keyof typeof byRisk]++;else byRisk.UNASSESSED++;
   byDecision[r.decision]++;byRootCause[r.rootCauseCategory]++;byBreach[r.breach]++;
   for(const state of r.obligationStates)byDeadline[state]++;for(const state of r.obligationStatuses)obligationStatus[state]++;for(const reason of r.causes)workReasons[reason]++;
   if(r.breach==='CONFIRMED'){if(r.persons===null)unknownAffectedCases++;else {knownAffectedCases++;knownAffectedSum+=r.persons;if(!Number.isSafeInteger(knownAffectedSum))throw new IncidentError('UNAVAILABLE','Affected count exceeds exact report range')}}
   const month=r.reportedAt.slice(0,7),m=monthly.get(month)??{reported:0,confirmed:0};m.reported++;if(r.breach==='CONFIRMED')m.confirmed++;monthly.set(month,m);
   tasks+=r.taskCount;openTasks+=r.openTasks;
   for(const n of r.notices){if(n.status==='PENDING')notification.pendingDecision++;else if(n.status==='APPROVED')notification.approvedOpen++;else if(n.status==='NOT_REQUIRED')notification.notRequired++;else if(n.state==='RESOLVED_ON_TIME')notification.completedOnTime++;else if(n.state==='RESOLVED_LATE')notification.completedLate++;else notification.completedUnknownTiming++}
  }
  const measured=(key:'triageHours'|'containmentStartHours'|'closureHours')=>{const values=rows.flatMap(r=>r[key]===null?[]:[r[key]!]);return {samples:values.length,meanHours:values.length?Math.round(values.reduce((n,v)=>n+v,0)/values.length*100)/100:null}};
  const closed=byStage.CLOSED;
  return {asOf,cohort:'REPORTED_AT' as const,filter:{...filter},totals:{incidents:rows.length,open:rows.length-closed,closed,confirmedBreaches:byBreach.CONFIRMED,openHighCritical:rows.filter(r=>r.stage!=='CLOSED'&&['HIGH','CRITICAL'].includes(r.severity)).length,reopenedOrReassessed:rows.filter(r=>r.reviewCycle>1).length,knownAffectedSum,knownAffectedCases,unknownAffectedCases},byCategory,bySeverity,byStage,byRisk,byDecision,byRootCause,byBreach,byDeadline,obligationStatus,workReasons,notification,correctiveTasks:{total:tasks,open:openTasks,completed:tasks-openTasks},response:{firstTriage:measured('triageHours'),firstContainmentStart:measured('containmentStartHours'),latestClosure:measured('closureHours')},monthly:[...monthly].sort(([a],[b])=>a.localeCompare(b)).map(([month,v])=>({month,...v}))};
 }
 async workQueue(a:Actor,filter:IncidentReportFilter={},offset=0,limit=50){
  check(Number.isInteger(offset)&&offset>=0&&offset<=5000&&Number.isInteger(limit)&&limit>=1&&limit<=100,'Invalid report page');
  const {asOf,rows}=await this.reportRows(a,'work-queue',filter);
  const rank=(r:ReturnType<typeof reportRow>)=>Math.min(...r.causes.map(c=>workOrder.indexOf(c)));
  const eligible=rows.filter(r=>r.causes.length>0).sort((a,b)=>rank(a)-rank(b)||(a.nextDeadline??'9999').localeCompare(b.nextDeadline??'9999')||severityValues.indexOf(b.severity as typeof severityValues[number])-severityValues.indexOf(a.severity as typeof severityValues[number])||a.reportedAt.localeCompare(b.reportedAt)||a.id.localeCompare(b.id));
  return {asOf,total:eligible.length,items:eligible.slice(offset,offset+limit).map(publicReportRow),nextOffset:offset+limit<eligible.length?offset+limit:null};
 }
 async breachRegister(a:Actor,filter:IncidentReportFilter={},offset=0,limit=50){
  check(Number.isInteger(offset)&&offset>=0&&offset<=5000&&Number.isInteger(limit)&&limit>=1&&limit<=100,'Invalid report page');
  const {asOf,rows}=await this.reportRows(a,'breach-register',filter);
  const confirmed=rows.filter(r=>r.breach==='CONFIRMED').sort((a,b)=>b.reportedAt.localeCompare(a.reportedAt)||a.id.localeCompare(b.id));
  return {asOf,total:confirmed.length,items:confirmed.slice(offset,offset+limit).map(publicReportRow),nextOffset:offset+limit<confirmed.length?offset+limit:null};
 }
 async categorizeRootCause(a:Actor,id:string,v:number,category:RootCauseCategory,reason:string){
  return this.mutate(a,id,v,'root-cause','ROOT_CAUSE_CATEGORIZED',i=>{
   check(['INVESTIGATION','ASSESSMENT','DECISION','REMEDIATION','LESSONS'].includes(i.stage)&&rootCauseValues.includes(category),'Root cause classification unavailable');
   const item:RootCauseClassification={id:randomUUID(),cycle:activeCycle(i),category,reason:requireText(reason,'Root cause rationale'),by:a.identityId,at:this.now()};(i.rootCauseClassifications??=[]).push(item);return item.id;
  });
 }
 private async mutate(a:Actor,id:string,version:number,action:Action,type:string,change:(i:Incident)=>string|Promise<string>,allowClosed=false){await this.permit(a,action,id);const i=await this.load(a,id);if(i.version!==version)throw new IncidentError('CONFLICT','Incident changed; reload');check(i.stage!=='CLOSED'||allowClosed,'Closed incidents cannot be edited');const ref=await change(i);append(i,a,type,ref,this.now());i.version++;await this.repo.replace(i,version);return this.caseView(i)}
 /** Idempotent receipt only; this integration command never returns case data. */
 async ingestDetection(a:Actor,eventRef:string){
  await this.permit(a,'detection-ingest');check(detectionUuid(eventRef),'Invalid event reference');
  if(!this.detectionPort||!this.repo.detectionIncident)throw new IncidentError('UNAVAILABLE','Detection integration unavailable');
  const raw=await this.detectionPort.resolve(a,eventRef);if(!raw)throw new IncidentError('NOT_FOUND','Detection unavailable');
  const now=this.now(),normalized=normalizeDetection(raw,a.tenantId,now);
  if(!normalized||normalized.ownerId===a.identityId)throw new IncidentError('UNAVAILABLE','Invalid detection verification or routing');
  const {ownerId,policyVersion,...event}=normalized;
  const eventDigest=detectionDigest(event),id=detectionCaseId(a.tenantId,event.groupId);
  await this.permit(a,'detection-ingest',id);
  for(let attempt=0;attempt<5;attempt++){
   const indexed=await this.repo.detectionIncident(a.tenantId,event.connectorId,event.eventId);
   if(indexed&&indexed!==id)throw new IncidentError('CONFLICT','Detection correlation changed');
   const i=await this.repo.find(a.tenantId,id);
   if(i&&(i.tenantId!==a.tenantId||i.id!==id||!verifyTimeline(i.timeline)||!verifyDetectionHistory(i)||!verifyGovernedEvidence(i)||!verifyAiHistory(i)))throw new IncidentError('INTEGRITY','Detection history integrity failure');
   if(indexed){
    const prior=i?.detections?.find(x=>x.event.connectorId===event.connectorId&&x.event.eventId===event.eventId);
    if(!prior)throw new IncidentError('INTEGRITY','Detection index mismatch');
    if(prior.eventDigest!==eventDigest)throw new IncidentError('CONFLICT','Detection event changed');
    return {incidentId:id,outcome:'DUPLICATE' as const};
   }
   const receipt:DetectionReceipt={event,eventDigest,receivedAt:now,receivedBy:a.identityId,policyVersion,initialOwnerId:ownerId};
   try{
    if(!i){
     await this.permit(a,'create');
     if(!this.assignments||!await this.assignments.eligible(a,id,ownerId,'OWNER'))throw new IncidentError('UNAVAILABLE','No eligible incident owner');
     const candidate:Incident={id,tenantId:a.tenantId,version:1,title:'Potential privacy incident — automated detection',description:'A verified security signal requires human triage. Consult the restricted detection history.',category:'PRIVACY',breach:'SUSPECTED',discoveryAt:now,reportedAt:now,reporterId:a.identityId,ownerId,investigatorIds:[],reviewCycle:1,stage:'REPORTED',severity:event.severity,persons:null,dataCategories:[],systems:[],timeline:[],assessments:[],evidence:[],obligations:[],tasks:[],comments:[],detections:[receipt],detectionReviews:[]};
     append(candidate,a,'DETECTION_REPORTED',detectionDigest(receipt),now);
     await this.permit(a,'detection-ingest',id);await this.repo.insert(candidate);
     return {incidentId:id,outcome:'CREATED' as const};
    }
    // Never attach to a manually created case or silently reopen closed cases.
    check(i.detections?.length&&i.detections.length<250,'Detection group unavailable or full');
    if(i.stage==='CLOSED')throw new IncidentError('CONFLICT','Closed correlation group requires human routing');
    if(i.detections.some(x=>x.event.connectorId===event.connectorId&&x.event.eventId===event.eventId)){
     // Another writer may have committed between the index and case reads.
     continue;
    }
    const version=i.version;i.detections.push(receipt);append(i,a,'DETECTION_CORRELATED',detectionDigest(receipt),now);i.version++;
    await this.permit(a,'detection-ingest',id);await this.repo.replace(i,version);
    return {incidentId:id,outcome:'CORRELATED' as const};
   }catch(e){if(!(e instanceof IncidentError)||e.code!=='CONFLICT'||i?.stage==='CLOSED')throw e;}
  }
  throw new IncidentError('CONFLICT','Detection intake contention; retry');
 }
 async detectionHistory(a:Actor,id:string){await this.permit(a,'detection-read',id);const i=await this.load(a,id);return {version:i.version,items:(i.detections??[]).map(r=>({receipt:r,review:i.detectionReviews?.find(x=>x.eventDigest===r.eventDigest)??null}))}}
 async reviewDetection(a:Actor,id:string,v:number,eventDigest:string,decision:'RELEVANT'|'DISMISSED',reason:string){
  await this.permit(a,'detection-read',id);
  return this.mutate(a,id,v,'detection-review','DETECTION_REVIEWED',i=>{
   const receipt=detectionPending(i).find(x=>x.eventDigest===eventDigest);
   check(receipt&&['RELEVANT','DISMISSED'].includes(decision),'Pending detection and valid disposition required');
   if(receipt.receivedBy===a.identityId)throw new IncidentError('FORBIDDEN','Independent human reviewer required');
   check(decision==='DISMISSED'||!currentAssessment(i),'Begin a new risk review before accepting a material detection');
   const review:DetectionReview={id:randomUUID(),eventDigest,by:a.identityId,at:this.now(),decision,reason:requireText(reason,'Detection review rationale')};
   (i.detectionReviews??=[]).push(review);return detectionDigest(review);
  });
 }
 async requestAi(a:Actor,id:string,v:number,input:IncidentAiInput){
  return this.mutate(a,id,v,'ai-request','AI_RECOMMENDED',async i=>{
   if(!this.aiPort)throw new IncidentError('UNAVAILABLE','AI Hub integration unavailable');
   check((i.aiRecommendations?.length??0)<100,'Recommendation limit reached');
   const facts=aiFacts(i,input);check(facts,'Invalid AI request facts');
   const requestId=randomUUID(),inputDigest=aiDigest(facts);
   let receipt:unknown;
   try{receipt=await this.aiPort.recommend({actor:{...a},incidentId:id,requestId,feature:INCIDENT_AI_FEATURE,schemaVersion:INCIDENT_AI_SCHEMA,inputDigest,facts:structuredClone(facts)})}
   catch{throw new IncidentError('UNAVAILABLE','Governed AI request unavailable')}
   const verified=validateAiReceipt(receipt,{requestId,tenantId:a.tenantId,incidentId:id,inputDigest});
   if(!verified||(i.aiRecommendations??[]).some(r=>r.usageId===verified.usageId))throw new IncidentError('UNAVAILABLE','Invalid AI Hub receipt');
   // Recheck permission following the external operation. Optimistic write
   // prevents a recommendation from being recorded against changed case facts.
   await this.permit(a,'ai-request',id);await this.permit(a,'read',id);
   const r:IncidentAiRecommendation={id:requestId,cycle:activeCycle(i),sourceVersion:v,requestedBy:a.identityId,createdAt:this.now(),facts,inputDigest,schemaVersion:INCIDENT_AI_SCHEMA,...verified};
   (i.aiRecommendations??=[]).push(r);return r.id+':'+aiDigest(r);
  });
 }
 async aiHistory(a:Actor,id:string){
  await this.permit(a,'ai-read',id);const i=await this.load(a,id);
  return {version:i.version,items:(i.aiRecommendations??[]).map(r=>({recommendation:r,review:i.aiReviews?.find(x=>x.recommendationId===r.id)??null,stale:r.cycle!==activeCycle(i)||r.sourceVersion+1!==i.version||i.stage==='CLOSED'}))};
 }
 async reviewAi(a:Actor,id:string,v:number,recommendationId:string,decision:'ACCEPTED'|'REJECTED',reason:string){
  await this.permit(a,'ai-read',id);
  return this.mutate(a,id,v,'ai-review','AI_REVIEWED',i=>{
   const r=i.aiRecommendations?.find(x=>x.id===recommendationId);
   check(r&&!i.aiReviews?.some(x=>x.recommendationId===recommendationId),'Recommendation unavailable or already reviewed');
   if(r.requestedBy===a.identityId)throw new IncidentError('FORBIDDEN','Independent reviewer required');
   check(decision==='ACCEPTED'||decision==='REJECTED','Invalid AI review decision');
   check(decision==='REJECTED'||(r.cycle===activeCycle(i)&&r.sourceVersion+1===v&&i.stage!=='CLOSED'),'Recommendation is stale; generate a new recommendation');
   const review:IncidentAiReview={id:randomUUID(),recommendationId,reviewedBy:a.identityId,at:this.now(),decision,reason:requireText(reason,'AI review rationale'),cycle:activeCycle(i),sourceVersion:v};
   (i.aiReviews??=[]).push(review);return review.id+':'+aiDigest(review);
  },true);
 }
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
   const drafts=await this.compliance.preview(this.caseView(i));this.applyDrafts(i,drafts,currentAssessment(i)?.decision?currentAssessment(i)?.id:undefined);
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
 private noticeFacts(i:Incident,o:Obligation){return createHash('sha256').update(JSON.stringify([activeCycle(i),i.title,i.description,i.breach,i.persons,i.dataCategories,i.systems,i.severity,i.evidence,i.assessments,i.regulatoryContextHistory??[],o.framework,o.ruleVersion,o.recipient,o.basis,o.deadline,o.rule??null,...(i.detections?.length?[i.detections.map(x=>x.eventDigest)]:[]),...(i.governedEvidence?.length?[i.governedEvidence.map(e=>[e.id,e.material.sha256,e.integrity])]:[])])).digest('hex')}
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
 private evidencePortRequired(){if(!this.governedEvidencePort)throw new IncidentError('UNAVAILABLE','Governed evidence integration unavailable');return this.governedEvidencePort}
 private async inspectEvidence(a:Actor,i:Incident,documentId:string,action:Action){
  const m=await this.evidencePortRequired().inspect(a,i.id,documentId,action);
  if(!m)throw new IncidentError('NOT_FOUND','Evidence unavailable');
  if(m.tenantId!==i.tenantId||m.incidentId!==i.id||m.documentId!==documentId||!isHash(m.sha256)||!Number.isSafeInteger(m.sizeBytes)||m.sizeBytes<0||!['CLEAN','QUARANTINED'].includes(m.scanStatus))throw new IncidentError('UNAVAILABLE','Invalid evidence verification');
  return {tenantId:m.tenantId,incidentId:m.incidentId,documentId:m.documentId,sha256:m.sha256,sizeBytes:m.sizeBytes,scanStatus:m.scanStatus,retentionPolicyId:requireText(m.retentionPolicyId,'Retention policy',200),retentionPolicyVersion:requireText(m.retentionPolicyVersion,'Retention policy version',100),retainUntil:m.retainUntil===null?null:date(m.retainUntil)};
 }
 private evidenceItem(i:Incident,evidenceId:string){const e=i.governedEvidence?.find(x=>x.id===evidenceId);if(!e)throw new IncidentError('NOT_FOUND','Evidence unavailable');return e}
 private matchesEvidence(e:GovernedEvidence,m:EvidenceMaterial){return e.material.sha256===m.sha256&&e.material.sizeBytes===m.sizeBytes}
 private async evidenceChange(a:Actor,id:string,v:number,action:Action,kind:string,evidenceId:string,reason:string,change:(e:GovernedEvidence,i:Incident,m:EvidenceMaterial)=>void|Promise<void>){
  let output:GovernedEvidence|undefined;
  const result=await this.mutate(a,id,v,action,'GOV_EVIDENCE_'+kind,async i=>{
   const e=this.evidenceItem(i,evidenceId),why=requireText(reason,'Evidence rationale'),m=await this.inspectEvidence(a,i,e.material.documentId,action);
   await change(e,i,m);
   const anchor=custody(e,a,this.now(),kind,why);output=structuredClone(e);return anchor;
  },true);return {incidentId:id,version:result.version,evidence:output!};
 }
 async registerEvidence(a:Actor,id:string,v:number,input:{documentId:string;kind:EvidenceKind;description:string;reason:string}){
  let output:GovernedEvidence|undefined;
  const result=await this.mutate(a,id,v,'evidence-register','GOV_EVIDENCE_REGISTERED',async i=>{
   const doc=requireText(input.documentId,'Immutable document version',200),kind=input.kind;
   check(['EMAIL','LOG','DOCUMENT','IMAGE','SYSTEM_EXPORT','INTERVIEW','OTHER'].includes(kind),'Invalid evidence category');
   check((i.governedEvidence?.length??0)<250&&!(i.governedEvidence??[]).some(e=>e.material.documentId===doc),'Duplicate or excessive evidence');
   const material=await this.inspectEvidence(a,i,doc,'evidence-register');
   const now=this.now(),e:GovernedEvidence={id:randomUUID(),material,kind,description:requireText(input.description,'Evidence description'),custodianId:a.identityId,registeredBy:a.identityId,registeredAt:now,integrity:'VERIFIED',lastVerifiedAt:now,observedSha256:material.sha256,holds:[],history:[]};
   check(await this.evidencePortRequired().eligibleCustodian(a,id,doc,a.identityId),'Custodian not eligible');
   const anchor=custody(e,a,now,'REGISTERED',requireText(input.reason,'Registration rationale'));(i.governedEvidence??=[]).push(e);output=structuredClone(e);return anchor;
  });return {incidentId:id,version:result.version,evidence:output!};
 }
 async evidenceIndex(a:Actor,id:string){await this.permit(a,'evidence-read',id);const i=await this.load(a,id),items=[];
  for(const e of i.governedEvidence??[]){try{await this.inspectEvidence(a,i,e.material.documentId,'evidence-read');items.push({id:e.id,kind:e.kind})}catch(err){if(!(err instanceof IncidentError)||err.code!=='NOT_FOUND')throw err}}
  return {incidentId:id,version:i.version,items};
 }
 async accessEvidence(a:Actor,id:string,v:number,evidenceId:string,reason:string){return this.evidenceChange(a,id,v,'evidence-read','ACCESSED',evidenceId,reason,(e,i,m)=>{check(e.integrity==='VERIFIED'&&this.matchesEvidence(e,m),'Evidence integrity verification required')})}
 async verifyEvidence(a:Actor,id:string,v:number,evidenceId:string,reason:string){return this.evidenceChange(a,id,v,'evidence-verify','VERIFIED',evidenceId,reason,(e,i,m)=>{e.integrity=this.matchesEvidence(e,m)?'VERIFIED':'MISMATCH';e.observedSha256=m.sha256;e.lastVerifiedAt=this.now()})}
 async requestCustody(a:Actor,id:string,v:number,evidenceId:string,to:string,reason:string){return this.evidenceChange(a,id,v,'evidence-transfer','TRANSFER_REQUESTED',evidenceId,reason,async(e,i,m)=>{
  check(e.custodianId===a.identityId&&!e.pendingTransfer&&to!==a.identityId,'Current custodian and new recipient required');
  check(await this.evidencePortRequired().eligibleCustodian(a,id,e.material.documentId,requireText(to,'New custodian',200)),'Custodian not eligible');
  e.pendingTransfer={to,by:a.identityId,at:this.now()};
 })}
 async acceptCustody(a:Actor,id:string,v:number,evidenceId:string,reason:string){return this.evidenceChange(a,id,v,'evidence-transfer','TRANSFER_ACCEPTED',evidenceId,reason,async(e,i,m)=>{
  check(e.pendingTransfer?.to===a.identityId,'Intended custodian must accept');check(await this.evidencePortRequired().eligibleCustodian(a,id,e.material.documentId,a.identityId),'Custodian not eligible');e.custodianId=a.identityId;delete e.pendingTransfer;
 })}
 async cancelCustody(a:Actor,id:string,v:number,evidenceId:string,reason:string){return this.evidenceChange(a,id,v,'evidence-transfer','TRANSFER_CANCELLED',evidenceId,reason,e=>{check(e.pendingTransfer&&e.custodianId===a.identityId,'Current custodian must cancel');delete e.pendingTransfer})}
 async requestEvidenceHold(a:Actor,id:string,v:number,evidenceId:string,reason:string){return this.evidenceChange(a,id,v,'evidence-hold','HOLD_REQUESTED',evidenceId,reason,e=>{
  check(e.holds.length<100,'Evidence hold limit reached');e.holds.push({id:randomUUID(),status:'REQUESTED',requestedBy:a.identityId,requestedAt:this.now(),reason:requireText(reason,'Hold rationale')});
 })}
 async requestHoldRelease(a:Actor,id:string,v:number,evidenceId:string,holdId:string,reason:string){return this.evidenceChange(a,id,v,'evidence-hold','RELEASE_REQUESTED',evidenceId,reason,e=>{
  const h=e.holds.find(x=>x.id===holdId);check(h?.status==='ACTIVE','Confirmed active hold required');h.status='RELEASE_REQUESTED';h.releaseRequestedBy=a.identityId;h.releaseReason=requireText(reason,'Release rationale');
 })}
 async approveHoldRelease(a:Actor,id:string,v:number,evidenceId:string,holdId:string,reason:string){return this.evidenceChange(a,id,v,'evidence-release','RELEASE_AUTHORIZED',evidenceId,reason,e=>{
  const h=e.holds.find(x=>x.id===holdId);check(h?.status==='RELEASE_REQUESTED'&&h.releaseRequestedBy!==a.identityId,'Independent release approver required');h.status='RELEASE_AUTHORIZED';h.releaseApprovedBy=a.identityId;
 })}
 async attestEvidenceHold(a:Actor,id:string,v:number,evidenceId:string,holdId:string,proofId:string,reason:string){return this.evidenceChange(a,id,v,'evidence-attest','HOLD_ATTESTED',evidenceId,reason,async(e,i,m)=>{
  const h=e.holds.find(x=>x.id===holdId);check(h&&(h.status==='REQUESTED'||h.status==='RELEASE_AUTHORIZED'),'Pending hold confirmation required');
  const pid=requireText(proofId,'Attestation reference',200),expected=h.status==='REQUESTED'?'ACTIVE':'RELEASED';
  const proof=await this.evidencePortRequired().verifyHold(a,id,e.material.documentId,holdId,pid);
  if(!proof||proof.tenantId!==i.tenantId||proof.incidentId!==id||proof.documentId!==e.material.documentId||proof.holdId!==holdId||proof.proofId!==pid||proof.status!==expected||proof.sha256!==e.material.sha256)throw new IncidentError('UNAVAILABLE','Storage hold attestation unavailable');
  check(!(i.governedEvidence??[]).some(x=>x.holds.some(h=>h.activationProofId===pid||h.releaseProofId===pid)),'Hold proof already recorded');
  h.status=expected;if(expected==='ACTIVE')h.activationProofId=pid;else h.releaseProofId=pid;
 })}
 async createEvidenceManifest(a:Actor,id:string,v:number,evidenceIds:string[],purpose:string){
  let output:EvidenceManifest|undefined;
  const result=await this.mutate(a,id,v,'evidence-export','GOV_EVIDENCE_MANIFEST',async i=>{
   check(Array.isArray(evidenceIds)&&evidenceIds.length>0&&evidenceIds.length<=100&&new Set(evidenceIds).size===evidenceIds.length&&(i.evidenceManifests?.length??0)<100,'Invalid evidence selection or manifest limit');
   const entries:EvidenceManifest['entries']=[];
   for(const eid of evidenceIds){const e=this.evidenceItem(i,eid),m=await this.inspectEvidence(a,i,e.material.documentId,'evidence-export');check(e.integrity==='VERIFIED'&&this.matchesEvidence(e,m),'Evidence integrity verification required');entries.push({evidenceId:e.id,documentId:e.material.documentId,sha256:e.material.sha256,sizeBytes:e.material.sizeBytes,scanStatus:m.scanStatus,custodyHead:e.history.at(-1)!.hash,retentionPolicyId:e.material.retentionPolicyId,retentionPolicyVersion:e.material.retentionPolicyVersion,retainUntil:e.material.retainUntil,activeHoldIds:e.holds.filter(h=>h.status!=='RELEASED').map(h=>h.id)})}
   const data={id:randomUUID(),tenantId:i.tenantId,incidentId:id,caseVersion:i.version,createdBy:a.identityId,createdAt:this.now(),purpose:requireText(purpose,'Export purpose'),entries};
   const manifest:EvidenceManifest={...data,digest:sha(data)};(i.evidenceManifests??=[]).push(manifest);output=structuredClone(manifest);return manifest.id+':'+manifest.digest;
  },true);return {incidentId:id,version:result.version,manifest:output!};
 }
 async addEvidence(a:Actor,id:string,v:number,e:{documentId:string;sha256:string;description:string}){return this.mutate(a,id,v,'update','EVIDENCE_LINKED',i=>{check(!this.governedEvidencePort,'Use governed evidence registration');check(/^[a-f0-9]{64}$/.test(e.sha256),'Invalid SHA-256');const item={id:randomUUID(),documentId:requireText(e.documentId,'Document ID',200),sha256:e.sha256,description:requireText(e.description,'Description'),addedBy:a.identityId,at:this.now()};i.evidence.push(item);return item.id})}
 async addTask(a:Actor,id:string,v:number,title:string){return this.mutate(a,id,v,'update','TASK_CREATED',i=>{const task={id:randomUUID(),title:requireText(title,'Task',300),done:false};i.tasks.push(task);return task.id})}
 async completeTask(a:Actor,id:string,v:number,taskId:string){return this.mutate(a,id,v,'update','TASK_COMPLETED',i=>{const t=i.tasks.find(x=>x.id===taskId);check(t&&!t.done,'Task unavailable');t.done=true;return taskId})}
 async assess(a:Actor,id:string,v:number,f:RiskFactors){return this.mutate(a,id,v,'assess','RISK_ASSESSED',i=>{check(i.stage==='ASSESSMENT','Assessment stage required');check(!detectionPending(i).length,'Review pending detection signals before assessment');for(const value of [f.sensitivity,f.misuse,f.harm,f.containment])check(Number.isInteger(value)&&value>=1&&value<=5,'Risk factors must be integers 1–5');const {score,rating}=this.riskPolicy.evaluate(structuredClone(f));check(Number.isFinite(score)&&['LOW','MEDIUM','HIGH','CRITICAL'].includes(rating),'Invalid risk policy result');const assessment:Assessment={policyVersion:this.riskPolicy.version,cycle:activeCycle(i),id:randomUUID(),assessorId:a.identityId,at:this.now(),sensitivity:f.sensitivity,misuse:f.misuse,harm:f.harm,containment:f.containment,rationale:requireText(f.rationale,'Risk rationale'),score,rating};i.assessments.push(assessment);return assessment.id})}
 async decide(a:Actor,id:string,v:number,rrosh:'YES'|'NO'|'UNDETERMINED',rationale:string){return this.mutate(a,id,v,'approve','DECISION_APPROVED',async i=>{check(i.stage==='DECISION','Decision stage required');check(!detectionPending(i).length,'Review pending detection signals before determination');const assessment=currentAssessment(i);check(assessment&&!assessment.decision,'Pending assessment required');check(assessment.assessorId!==a.identityId,'Independent approver required');check(['YES','NO'].includes(rrosh),'A final determination is required; keep unresolved cases in decision review');assessment.decision={by:a.identityId,at:this.now(),rationale:requireText(rationale,'Decision rationale'),rrosh};const drafts=await this.compliance.evaluate(this.caseView(i));this.applyDrafts(i,drafts,assessment.id);return assessment.id})}
 async obligation(a:Actor,id:string,v:number,obligationId:string,kind:'APPROVE'|'NOT_REQUIRED'|'DONE',detail:string){return this.mutate(a,id,v,kind==='DONE'?'notify':'approve','OBLIGATION_'+kind,i=>{check(['APPROVE','NOT_REQUIRED','DONE'].includes(kind),'Invalid obligation action');const o=i.obligations.find(x=>x.id===obligationId);check(o,'Obligation not found');const note=requireText(detail,'Evidence or rationale');if(kind==='DONE'){check(o.status==='APPROVED','Approve before recording delivery');check(o.rule?.fulfillment!=='NOTICE'&&!(i.notices??[]).some(n=>n.obligationId===o.id),'Verified notification receipt required');o.status='DONE';o.receipt=note;o.completedBy=a.identityId;o.completedAt=this.now()}else{check(o.status==='PENDING','Pending obligation required');o.status=kind==='APPROVE'?'APPROVED':'NOT_REQUIRED';o.approvedBy=a.identityId;o.approvedAt=this.now();o.rationale=note;if(kind==='NOT_REQUIRED'){const rev=i.notices?.find(n=>n.obligationId===o.id)?.revisions.at(-1);if(rev)rev.status='CANCELLED'}}return o.id})}
 async transition(a:Actor,id:string,v:number,next:Stage,reason:string){return this.mutate(a,id,v,next==='CLOSED'?'close':'update','STAGE_CHANGED',i=>{const why=requireText(reason,'Transition rationale');check(stages.indexOf(next)===stages.indexOf(i.stage)+1,'Illegal lifecycle transition');if(next==='ASSESSMENT')check(i.breach!=='SUSPECTED','Resolve breach classification first');if(next==='DECISION')check(currentAssessment(i)&&!currentAssessment(i)?.decision,'Pending risk assessment required for current review');if(next==='REMEDIATION')check(currentAssessment(i)?.decision?.rrosh!=='UNDETERMINED'&&currentAssessment(i)?.decision&&i.obligations.some(o=>o.assessmentId===currentAssessment(i)?.id||(!o.assessmentId&&activeCycle(i)===1)),'Approved determination and obligations required for current review');if(next==='LESSONS'){check(i.tasks.every(t=>t.done),'Complete corrective tasks');i.rootCause=why}if(next==='CLOSED'){check(i.obligations.every(o=>o.status==='DONE'||o.status==='NOT_REQUIRED'),'Resolve obligations before closing');check(i.obligations.every(o=>o.status==='NOT_REQUIRED'||o.rule?.clockStatus!=='MISSING'),'Resolve missing regulatory clock before closing');check(i.tasks.every(t=>t.done),'Open tasks remain');check(!detectionPending(i).length,'Review pending detection signals before closure');check(i.rootCause,'Root cause required');check((i.governedEvidence??[]).every(e=>e.integrity==='VERIFIED'&&!e.pendingTransfer&&e.holds.every(h=>h.status!=='REQUESTED')),'Resolve evidence integrity, pending transfer and unconfirmed hold requests before closing');i.lessons=why;i.closureReason=why;(i.closureHistory??=[]).push({id:randomUUID(),cycle:activeCycle(i),at:this.now(),by:a.identityId,rootCause:i.rootCause,lessons:why,reason:why})}i.stage=next;i.comments.push({by:a.identityId,at:this.now(),text:why});return next})}
}
