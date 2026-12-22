import {createHash} from 'node:crypto';
import type {Actor,Incident,Category,Stage} from './index.js';

export const INCIDENT_AI_FEATURE='privacy.incident.assistant';
export const INCIDENT_AI_SCHEMA='privacy-assistant-v1';
export const eventTypes=['MISDIRECTED_DISCLOSURE','UNAUTHORIZED_ACCESS','LOST_DEVICE','THIRD_PARTY_EVENT','OTHER','UNKNOWN'] as const;
export const dataTypes=['CONTACT','IDENTIFIERS','FINANCIAL','HEALTH','CREDENTIALS','OTHER','UNKNOWN'] as const;
export const purposes=['INTAKE','INVESTIGATION','RISK_SUPPORT','NOTICE_OUTLINE','EXECUTIVE_SUMMARY'] as const;
export const suggestions=['VERIFY_RECIPIENT','REQUEST_SECURE_DELETION','RESTRICT_ACCESS','PRESERVE_EVIDENCE','CONFIRM_ACCESS','CONFIRM_AFFECTED_SCOPE','VERIFY_ENCRYPTION','REVIEW_SENSITIVITY','REVIEW_MISUSE','REVIEW_POTENTIAL_HARM','REVIEW_CONTAINMENT','CONSULT_PRIVACY_OFFICER','CHECK_APPLICABLE_FRAMEWORKS','REVIEW_NOTICE_FACTS','REVIEW_REMEDIATION','REVIEW_ROOT_CAUSE'] as const;
export const missingFacts=['AFFECTED_COUNT','DATA_CATEGORIES','ACCESS_CONFIRMED','EXPOSURE_DURATION','ENCRYPTION','CONTAINMENT','JURISDICTION','AWARENESS_TIME','RECIPIENT_SCOPE'] as const;
export const outlineSections=['KNOWN_FACTS','UNCONFIRMED_FACTS','AFFECTED_SCOPE','CONTAINMENT','POTENTIAL_IMPACT','HUMAN_DECISION_PENDING','CONTACT_APPROVED_OFFICE','FOLLOW_UP'] as const;
type Member<T extends readonly string[]>=T[number];
export type IncidentAiInput={purpose:Member<typeof purposes>;eventType:Member<typeof eventTypes>;dataTypes:Member<typeof dataTypes>[]};
export type IncidentAiFacts=IncidentAiInput&{category:Category;stage:Stage;severity:'LOW'|'MEDIUM'|'HIGH'|'CRITICAL';affectedBand:'UNKNOWN'|'ZERO'|'1_TO_99'|'100_TO_999'|'1000_PLUS';hasAssessment:boolean;hasOpenTasks:boolean};
export type IncidentAiOutput={suggestedCategory:Category; suggestedSeverity:IncidentAiFacts['severity'];actions:Member<typeof suggestions>[];missingFacts:Member<typeof missingFacts>[];outline:Member<typeof outlineSections>[]};
export type IncidentAiReceipt={requestId:string;tenantId:string;incidentId:string;inputDigest:string;schemaVersion:string;providerId:string;modelId:string;policyVersion:string;usageId:string;output:unknown};
/** Trusted, deployed AI Hub adapter. Enforce current tenant feature opt-in,
 * provider/model policy, residency, retention, spend limits and usage logging
 * BEFORE invoking a model; log every attempt including rejected results.
 * Never insert case identifiers or actor data into the model prompt. No direct
 * model credentials or provider fallback are allowed in the incident service. */
export interface IncidentAiPort {
 recommend(request:{actor:Actor;incidentId:string;requestId:string;feature:typeof INCIDENT_AI_FEATURE;schemaVersion:typeof INCIDENT_AI_SCHEMA;inputDigest:string;facts:IncidentAiFacts}):Promise<IncidentAiReceipt>;
}
export type IncidentAiRecommendation={id:string;cycle:number;sourceVersion:number;requestedBy:string;createdAt:string;facts:IncidentAiFacts;inputDigest:string;schemaVersion:string;providerId:string;modelId:string;policyVersion:string;usageId:string;output:IncidentAiOutput};
export type IncidentAiReview={id:string;recommendationId:string;reviewedBy:string;at:string;decision:'ACCEPTED'|'REJECTED';reason:string;cycle:number;sourceVersion:number};
export const aiDigest=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const record=(v:unknown,keys:readonly string[]):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const member=<T extends readonly string[]>(v:unknown,values:T):v is Member<T>=>typeof v==='string'&&values.includes(v);
const members=<T extends readonly string[]>(v:unknown,values:T,max:number):v is Member<T>[]=>Array.isArray(v)&&v.length<=max&&v.every(x=>member(x,values))&&new Set(v).size===v.length;
const token=(x:unknown):x is string=>typeof x==='string'&&/^[a-zA-Z0-9._:-]{1,160}$/.test(x);
const categories=['SECURITY','PRIVACY','COMPLIANCE','DATA','THIRD_PARTY'] as const;
const severities=['LOW','MEDIUM','HIGH','CRITICAL'] as const;
export function aiFacts(i:Incident,input:unknown):IncidentAiFacts|null{
 if(!record(input,['purpose','eventType','dataTypes'])||!member(input.purpose,purposes)||!member(input.eventType,eventTypes)||!members(input.dataTypes,dataTypes,7)||!member(i.category,categories)||!member(i.severity,severities))return null;
 const n=i.persons;
 return {purpose:input.purpose,eventType:input.eventType,dataTypes:[...input.dataTypes],category:i.category,stage:i.stage,severity:i.severity,affectedBand:n===null?'UNKNOWN':n===0?'ZERO':n<100?'1_TO_99':n<1000?'100_TO_999':'1000_PLUS',hasAssessment:i.assessments.some(a=>(a.cycle??1)===(i.reviewCycle??1)),hasOpenTasks:i.tasks.some(t=>!t.done)};
}
export function validateAiOutput(v:unknown):IncidentAiOutput|null{
 if(!record(v,['suggestedCategory','suggestedSeverity','actions','missingFacts','outline'])||!member(v.suggestedCategory,categories)||!member(v.suggestedSeverity,severities)||!members(v.actions,suggestions,12)||!members(v.missingFacts,missingFacts,9)||!members(v.outline,outlineSections,8)||!v.actions.length)return null;
 return {suggestedCategory:v.suggestedCategory,suggestedSeverity:v.suggestedSeverity,actions:[...v.actions],missingFacts:[...v.missingFacts],outline:[...v.outline]};
}
export function validateAiReceipt(r:unknown,expected:{requestId:string;tenantId:string;incidentId:string;inputDigest:string}){
 if(!record(r,['requestId','tenantId','incidentId','inputDigest','schemaVersion','providerId','modelId','policyVersion','usageId','output'])||r.requestId!==expected.requestId||r.tenantId!==expected.tenantId||r.incidentId!==expected.incidentId||r.inputDigest!==expected.inputDigest||r.schemaVersion!==INCIDENT_AI_SCHEMA||!token(r.providerId)||!token(r.modelId)||!token(r.policyVersion)||!token(r.usageId))return null;
 const output=validateAiOutput(r.output);return output?{providerId:r.providerId,modelId:r.modelId,policyVersion:r.policyVersion,usageId:r.usageId,output}:null;
}
/** An immutable recommendation and a subsequent independent review each have
 * separate timeline anchors. Detect removal, substitution and duplicate IDs. */
export function verifyAiHistory(i:Incident):boolean{
 try{
  const anchors=new Map<string,string>();for(const t of i.timeline)if(['AI_RECOMMENDED','AI_REVIEWED'].includes(t.type)){if(anchors.has(t.reference))return false;anchors.set(t.reference,t.type)}
  const ids=new Set<string>(),usage=new Set<string>(),reviewed=new Set<string>();
  for(const r of i.aiRecommendations??[]){
   const ref=r.id+':'+aiDigest(r);if(ids.has(r.id)||usage.has(r.usageId)||anchors.get(ref)!=='AI_RECOMMENDED'||!validateAiOutput(r.output)||r.inputDigest!==aiDigest(r.facts))return false;
   ids.add(r.id);usage.add(r.usageId);anchors.delete(ref);
  }
  for(const r of i.aiReviews??[]){
   const ref=r.id+':'+aiDigest(r);const recommendation=i.aiRecommendations?.find(x=>x.id===r.recommendationId);
   if(!recommendation||ids.has(r.id)||reviewed.has(r.recommendationId)||r.reviewedBy===recommendation.requestedBy||anchors.get(ref)!=='AI_REVIEWED')return false;
   ids.add(r.id);reviewed.add(r.recommendationId);anchors.delete(ref);
  }
  return anchors.size===0;
 }catch{return false}
}
