import { createHash, randomUUID } from 'node:crypto';

export type Category = 'SECURITY'|'PRIVACY'|'COMPLIANCE'|'DATA'|'THIRD_PARTY';
export type Stage = 'REPORTED'|'TRIAGE'|'CONTAINMENT'|'INVESTIGATION'|'ASSESSMENT'|'DECISION'|'REMEDIATION'|'LESSONS'|'CLOSED';
export type Actor = Readonly<{tenantId:string; identityId:string}>;
export type Action = 'create'|'read'|'list'|'update'|'assess'|'approve'|'notify'|'close'|'assign'|'reassess'|'reopen';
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
export type Obligation = {id:string;assessmentId?:string;cycle?:number; framework:string; ruleVersion:string; recipient:string; deadline:string|null; basis:string; status:'PENDING'|'APPROVED'|'DONE'|'NOT_REQUIRED'; approvedBy?:string;approvedAt?:string;completedBy?:string;completedAt?:string; receipt?:string; rationale?:string};
export type TimelineEvent = {sequence:number; at:string; actorId:string; type:string; reference:string; previousHash:string; hash:string};
export type Incident = {id:string; tenantId:string; version:number; title:string; description:string; category:Category; breach:'SUSPECTED'|'CONFIRMED'|'NOT_A_BREACH'|'NOT_APPLICABLE'; discoveryAt:string; reportedAt:string; reporterId:string; ownerId:string; investigatorIds?:string[];assignmentHistory?:AssignmentChange[];reviewCycle?:number;reviewHistory?:ReviewChange[];closureHistory?:ClosureRecord[];stage:Stage; severity:string; persons:number|null; dataCategories:string[]; systems:string[]; timeline:TimelineEvent[]; assessments:Assessment[]; evidence:Evidence[]; obligations:Obligation[]; tasks:{id:string; title:string; done:boolean}[]; comments:{by:string; at:string; text:string}[]; rootCause?:string; lessons?:string; closureReason?:string;};
export interface IncidentRepository { find(tenantId:string,id:string):Promise<Incident|undefined>; list(tenantId:string):Promise<Incident[]>; page(tenantId:string,after:string|null,limit:number):Promise<Incident[]>; insert(incident:Incident):Promise<void>; replace(incident:Incident, expectedVersion:number):Promise<void> }
export interface CompliancePort { evaluate(input:Readonly<Incident>):Promise<Omit<Obligation,'id'|'status'|'assessmentId'|'cycle'|'approvedBy'|'approvedAt'|'completedBy'|'completedAt'|'receipt'|'rationale'>[]> }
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
 constructor(private repo:IncidentRepository,private auth:AuthorizationPort,private compliance:CompliancePort,private clock:()=>Date=()=>new Date(),private riskPolicy:RiskPolicy=defaultRiskPolicy,private assignments?:AssignmentPort){}
 private async permit(a:Actor,action:Action,id?:string){if(!a?.tenantId||!a?.identityId||!await this.auth.allowed(a,action,{tenantId:a.tenantId,incidentId:id}))throw new IncidentError('FORBIDDEN','Access denied')}
 private now(){return this.clock().toISOString()}
 async create(a:Actor,input:{title:string;description:string;category:Category;discoveryAt:string;severity:string}) {await this.permit(a,'create');check(['SECURITY','PRIVACY','COMPLIANCE','DATA','THIRD_PARTY'].includes(input.category),'Invalid category');check(['LOW','MEDIUM','HIGH','CRITICAL'].includes(input.severity),'Invalid severity');const now=this.now(), discoveryAt=date(input.discoveryAt);check(discoveryAt<=now,'Discovery cannot be in future');const i:Incident={id:randomUUID(),tenantId:a.tenantId,version:1,title:requireText(input.title,'Title',200),description:requireText(input.description,'Description'),category:input.category,breach:input.category==='PRIVACY'?'SUSPECTED':'NOT_APPLICABLE',discoveryAt,reportedAt:now,reporterId:a.identityId,ownerId:a.identityId,investigatorIds:[],assignmentHistory:[],reviewCycle:1,reviewHistory:[],closureHistory:[],stage:'REPORTED',severity:input.severity,persons:null,dataCategories:[],systems:[],timeline:[],assessments:[],evidence:[],obligations:[],tasks:[],comments:[]};append(i,a,'REPORTED',i.id,now);await this.repo.insert(i);return structuredClone(i)}
 async get(a:Actor,id:string){await this.permit(a,'read',id);const i=await this.repo.find(a.tenantId,id);if(!i||i.tenantId!==a.tenantId)throw new IncidentError('NOT_FOUND','Incident not found');return i}
 async list(a:Actor){await this.permit(a,'list');const records=await this.repo.list(a.tenantId);const visible=[];for(const i of records)if(i.tenantId===a.tenantId&&await this.auth.allowed(a,'read',{tenantId:a.tenantId,incidentId:i.id}))visible.push(i);return visible}
 async registerPage(a:Actor,after:string|null,limit:number){
  await this.permit(a,'list');check(Number.isInteger(limit)&&limit>=1&&limit<=100,'Page size must be 1–100');
  const records=await this.repo.page(a.tenantId,after,limit);
  const items=[];for(const i of records)if(i.tenantId===a.tenantId&&await this.auth.allowed(a,'read',{tenantId:a.tenantId,incidentId:i.id})){
   items.push({id:i.id,version:i.version,title:i.title,category:i.category,breach:i.breach,severity:i.severity,stage:i.stage,reportedAt:i.reportedAt,persons:i.persons,decision:currentAssessment(i)?.decision?.rrosh??null,reviewCycle:activeCycle(i),openObligations:i.obligations.filter(o=>o.status==='APPROVED'||o.status==='PENDING').length});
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
   check(['ASSESSMENT','DECISION','REMEDIATION','LESSONS'].includes(i.stage),'Reassessment requires active assessment or later stage');
   return this.beginReview(i,a,'REASSESS',reason);
  });
 }
 async reopen(a:Actor,id:string,v:number,reason:string){
  return this.mutate(a,id,v,'reopen','INCIDENT_REOPENED',i=>{
   check(i.stage==='CLOSED','Only closed incidents can be reopened');
   return this.beginReview(i,a,'REOPEN',reason);
  },true);
 }
 async classify(a:Actor,id:string,v:number,input:{breach:Incident['breach'];persons:number|null;dataCategories:string[];systems:string[]}){return this.mutate(a,id,v,'update','CLASSIFIED',i=>{check(i.stage==='TRIAGE'||i.stage==='CONTAINMENT'||i.stage==='INVESTIGATION','Classification only during triage/investigation');check(['SUSPECTED','CONFIRMED','NOT_A_BREACH','NOT_APPLICABLE'].includes(input.breach),'Invalid breach state');check(i.category!=='PRIVACY'||input.breach!=='NOT_APPLICABLE','Privacy incidents require classification');check(input.persons===null||Number.isSafeInteger(input.persons)&&input.persons>=0,'Invalid affected count');check(Array.isArray(input.dataCategories)&&Array.isArray(input.systems)&&input.dataCategories.length<=100&&input.systems.length<=100,'Invalid categories or systems');i.breach=input.breach;i.persons=input.persons;i.dataCategories=input.dataCategories.map(x=>requireText(x,'Data category',120));i.systems=input.systems.map(x=>requireText(x,'System',120));return id})}
 async comment(a:Actor,id:string,v:number,text:string){return this.mutate(a,id,v,'update','COMMENT_ADDED',i=>{i.comments.push({by:a.identityId,at:this.now(),text:requireText(text,'Comment')});return String(i.comments.length)})}
 async addEvidence(a:Actor,id:string,v:number,e:{documentId:string;sha256:string;description:string}){return this.mutate(a,id,v,'update','EVIDENCE_LINKED',i=>{check(/^[a-f0-9]{64}$/.test(e.sha256),'Invalid SHA-256');const item={id:randomUUID(),documentId:requireText(e.documentId,'Document ID',200),sha256:e.sha256,description:requireText(e.description,'Description'),addedBy:a.identityId,at:this.now()};i.evidence.push(item);return item.id})}
 async addTask(a:Actor,id:string,v:number,title:string){return this.mutate(a,id,v,'update','TASK_CREATED',i=>{const task={id:randomUUID(),title:requireText(title,'Task',300),done:false};i.tasks.push(task);return task.id})}
 async completeTask(a:Actor,id:string,v:number,taskId:string){return this.mutate(a,id,v,'update','TASK_COMPLETED',i=>{const t=i.tasks.find(x=>x.id===taskId);check(t&&!t.done,'Task unavailable');t.done=true;return taskId})}
 async assess(a:Actor,id:string,v:number,f:RiskFactors){return this.mutate(a,id,v,'assess','RISK_ASSESSED',i=>{check(i.stage==='ASSESSMENT','Assessment stage required');for(const value of [f.sensitivity,f.misuse,f.harm,f.containment])check(Number.isInteger(value)&&value>=1&&value<=5,'Risk factors must be integers 1–5');const {score,rating}=this.riskPolicy.evaluate(structuredClone(f));check(Number.isFinite(score)&&['LOW','MEDIUM','HIGH','CRITICAL'].includes(rating),'Invalid risk policy result');const assessment:Assessment={policyVersion:this.riskPolicy.version,cycle:activeCycle(i),id:randomUUID(),assessorId:a.identityId,at:this.now(),sensitivity:f.sensitivity,misuse:f.misuse,harm:f.harm,containment:f.containment,rationale:requireText(f.rationale,'Risk rationale'),score,rating};i.assessments.push(assessment);return assessment.id})}
 async decide(a:Actor,id:string,v:number,rrosh:'YES'|'NO'|'UNDETERMINED',rationale:string){return this.mutate(a,id,v,'approve','DECISION_APPROVED',async i=>{check(i.stage==='DECISION','Decision stage required');const assessment=currentAssessment(i);check(assessment&&!assessment.decision,'Pending assessment required');check(assessment.assessorId!==a.identityId,'Independent approver required');check(['YES','NO'].includes(rrosh),'A final determination is required; keep unresolved cases in decision review');assessment.decision={by:a.identityId,at:this.now(),rationale:requireText(rationale,'Decision rationale'),rrosh};const drafts=await this.compliance.evaluate(structuredClone(i));check(Array.isArray(drafts)&&drafts.length>0,'Compliance assessment required');i.obligations.push(...drafts.map(d=>({id:randomUUID(),assessmentId:assessment.id,cycle:activeCycle(i),framework:requireText(d.framework,'Framework',100),ruleVersion:requireText(d.ruleVersion,'Rule version',100),recipient:requireText(d.recipient,'Recipient',300),deadline:d.deadline===null?null:date(d.deadline),basis:requireText(d.basis,'Basis'),status:'PENDING' as const})));return assessment.id})}
 async obligation(a:Actor,id:string,v:number,obligationId:string,kind:'APPROVE'|'NOT_REQUIRED'|'DONE',detail:string){return this.mutate(a,id,v,kind==='DONE'?'notify':'approve','OBLIGATION_'+kind,i=>{check(['APPROVE','NOT_REQUIRED','DONE'].includes(kind),'Invalid obligation action');const o=i.obligations.find(x=>x.id===obligationId);check(o,'Obligation not found');const note=requireText(detail,'Evidence or rationale');if(kind==='DONE'){check(o.status==='APPROVED','Approve before recording delivery');o.status='DONE';o.receipt=note;o.completedBy=a.identityId;o.completedAt=this.now()}else{check(o.status==='PENDING','Pending obligation required');o.status=kind==='APPROVE'?'APPROVED':'NOT_REQUIRED';o.approvedBy=a.identityId;o.approvedAt=this.now();o.rationale=note}return o.id})}
 async transition(a:Actor,id:string,v:number,next:Stage,reason:string){return this.mutate(a,id,v,next==='CLOSED'?'close':'update','STAGE_CHANGED',i=>{const why=requireText(reason,'Transition rationale');check(stages.indexOf(next)===stages.indexOf(i.stage)+1,'Illegal lifecycle transition');if(next==='ASSESSMENT')check(i.breach!=='SUSPECTED','Resolve breach classification first');if(next==='DECISION')check(currentAssessment(i)&&!currentAssessment(i)?.decision,'Pending risk assessment required for current review');if(next==='REMEDIATION')check(currentAssessment(i)?.decision?.rrosh!=='UNDETERMINED'&&currentAssessment(i)?.decision&&i.obligations.some(o=>o.assessmentId===currentAssessment(i)?.id||(!o.assessmentId&&activeCycle(i)===1)),'Approved determination and obligations required for current review');if(next==='LESSONS'){check(i.tasks.every(t=>t.done),'Complete corrective tasks');i.rootCause=why}if(next==='CLOSED'){check(i.obligations.every(o=>o.status==='DONE'||o.status==='NOT_REQUIRED'),'Resolve obligations before closing');check(i.tasks.every(t=>t.done),'Open tasks remain');check(i.rootCause,'Root cause required');i.lessons=why;i.closureReason=why;(i.closureHistory??=[]).push({id:randomUUID(),cycle:activeCycle(i),at:this.now(),by:a.identityId,rootCause:i.rootCause,lessons:why,reason:why})}i.stage=next;i.comments.push({by:a.identityId,at:this.now(),text:why});return next})}
}
