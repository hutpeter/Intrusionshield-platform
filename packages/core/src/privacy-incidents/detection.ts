import {createHash} from 'node:crypto';
import type {Actor,Incident} from './index.js';

export const detectionSources=['EMAIL_SECURITY','DLP','DATA_CLASSIFICATION','SECURITY_ANALYTICS','THIRD_PARTY'] as const;
export const detectionSignals=['POTENTIAL_DISCLOSURE','POTENTIAL_UNAUTHORIZED_ACCESS','POTENTIAL_DATA_LOSS','SENSITIVE_DATA_EXPOSURE','OTHER'] as const;
const levels=['LOW','MEDIUM','HIGH','CRITICAL'] as const;
export type DetectionEvent={tenantId:string;connectorId:string;eventId:string;groupId:string;source:typeof detectionSources[number];signal:typeof detectionSignals[number];severity:typeof levels[number];observedAt:string};
export type DetectionEnvelope=DetectionEvent&{ownerId:string;policyVersion:string};
/** Trusted host integration: resolve only authenticated, entitled, enabled
 * service principals and verified source events. Correlation groups are
 * assigned by a tenant-controlled policy, never by a webhook caller.
 * Validate owner routing against current tenant membership/permissions.
 * Retain raw alerts in the source system, not in this module. */
export interface DetectionPort{resolve(actor:Actor,eventRef:string):Promise<DetectionEnvelope|null>}
export type DetectionReceipt={event:DetectionEvent;eventDigest:string;receivedAt:string;receivedBy:string;policyVersion:string;initialOwnerId:string};
export type DetectionReview={id:string;eventDigest:string;by:string;at:string;decision:'RELEVANT'|'DISMISSED';reason:string};
export const detectionDigest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export const detectionUuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
export function detectionCaseId(tenantId:string,groupId:string){
 const h=detectionDigest(['ruby-privacy-detection-v1',tenantId,groupId]);
 return h.slice(0,8)+'-'+h.slice(8,12)+'-8'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20,32);
}
export function normalizeDetection(raw:unknown,tenantId:string,now:string):DetectionEnvelope|null{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
 const r=raw as DetectionEnvelope;
 const keys=['tenantId','connectorId','eventId','groupId','source','signal','severity','observedAt','ownerId','policyVersion'];
 if(Object.keys(r).length!==keys.length||!keys.every(k=>Object.hasOwn(r,k))||r.tenantId!==tenantId||![r.tenantId,r.connectorId,r.eventId,r.groupId,r.ownerId].every(detectionUuid)||!detectionSources.includes(r.source)||!detectionSignals.includes(r.signal)||!levels.includes(r.severity)||typeof r.policyVersion!=='string'||!/^[a-zA-Z0-9._:-]{1,100}$/.test(r.policyVersion)||typeof r.observedAt!=='string'||!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(r.observedAt)||!Number.isFinite(Date.parse(r.observedAt)))return null;
 const observedAt=new Date(r.observedAt).toISOString();if(observedAt>now)return null;
 return {tenantId:r.tenantId,connectorId:r.connectorId,eventId:r.eventId,groupId:r.groupId,source:r.source,signal:r.signal,severity:r.severity,observedAt,ownerId:r.ownerId,policyVersion:r.policyVersion};
}
export const detectionPending=(i:Incident)=>(i.detections??[]).filter(r=>!i.detectionReviews?.some(x=>x.eventDigest===r.eventDigest));
export function verifyDetectionHistory(i:Incident):boolean{
 try{
  const anchors=new Map<string,string>();for(const t of i.timeline)if(['DETECTION_REPORTED','DETECTION_CORRELATED','DETECTION_REVIEWED'].includes(t.type)){if(anchors.has(t.reference))return false;anchors.set(t.reference,t.type)}
  const eventIds=new Set<string>(),digests=new Set<string>(),reviewed=new Set<string>();
  for(const [n,r] of (i.detections??[]).entries()){
   const key=r.event.connectorId+':'+r.event.eventId,ref=detectionDigest(r);
   if(r.event.tenantId!==i.tenantId||detectionCaseId(r.event.tenantId,r.event.groupId)!==i.id||eventIds.has(key)||digests.has(r.eventDigest)||detectionDigest(r.event)!==r.eventDigest||anchors.get(ref)!==(n===0?'DETECTION_REPORTED':'DETECTION_CORRELATED'))return false;
   eventIds.add(key);digests.add(r.eventDigest);anchors.delete(ref);
  }
  for(const r of i.detectionReviews??[]){const ref=detectionDigest(r);const event=i.detections?.find(x=>x.eventDigest===r.eventDigest);if(!event||event.receivedBy===r.by||reviewed.has(r.eventDigest)||anchors.get(ref)!=='DETECTION_REVIEWED')return false;reviewed.add(r.eventDigest);anchors.delete(ref)}
  return anchors.size===0;
 }catch{return false}
}
