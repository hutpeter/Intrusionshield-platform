import { createHash } from 'node:crypto';
import { IncidentError } from './index.js';
import type { CompliancePort, Incident, ObligationDraft, RegulatoryClock, RuleMetadata } from './index.js';

export type RegulatoryRuleDefinition=Readonly<{
 id:string;recipient:string;basis:string;source:string;clock:RegulatoryClock;
 elapsedMinutes:number|null;warningMinutes:number;fulfillment?:'NOTICE'|'RECORD';
}>;
export type RegulatoryPack=Readonly<{
 tenantId:string;framework:string;jurisdiction:string;version:string;status:'DRAFT'|'APPROVED'|'RETIRED';
 effectiveFrom:string;effectiveUntil:string|null;reviewedBy:string|null;reviewedAt:string|null;
 rules:readonly RegulatoryRuleDefinition[];
}>;
/** Trusted compliance configuration. Host selects applicable candidate packs
 * after human/legal scope review, not from caller-supplied jurisdiction strings.
 * Every returned rule remains a proposed obligation pending human determination. */
export interface RegulatoryCatalogPort { candidates(tenantId:string,incident:Readonly<Incident>):Promise<readonly RegulatoryPack[]> }
const fail=(m:string):never=>{throw new IncidentError('UNAVAILABLE',m)};
function validText(v:unknown,max:number){return typeof v==='string'&&v.trim().length>0&&v.length<=max}
function iso(v:unknown):v is string{return typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v)&&Number.isFinite(Date.parse(v))}
function validate(pack:RegulatoryPack,tenant:string,at:Date){
 if(!pack||pack.tenantId!==tenant||pack.status!=='APPROVED'||!validText(pack.framework,100)||!validText(pack.jurisdiction,100)||!validText(pack.version,100)||
 !validText(pack.reviewedBy,200)||!iso(pack.reviewedAt)||Date.parse(pack.reviewedAt)>at.getTime()||!iso(pack.effectiveFrom)||Date.parse(pack.effectiveFrom)>at.getTime()||
 (pack.effectiveUntil!==null&&(!iso(pack.effectiveUntil)||Date.parse(pack.effectiveUntil)<=at.getTime()))||!Array.isArray(pack.rules)||!pack.rules.length||pack.rules.length>100)fail('No currently approved regulatory pack');
 const seen=new Set<string>();
 for(const r of pack.rules){
  if(!r||!validText(r.id,100)||!validText(r.recipient,300)||!validText(r.basis,4000)||!validText(r.source,1000)||seen.has(r.id)||
   (r.fulfillment!==undefined&&!['NOTICE','RECORD'].includes(r.fulfillment))||!['DISCOVERY','AWARENESS','OCCURRENCE','REPORTED','NO_FIXED'].includes(r.clock)||!Number.isInteger(r.warningMinutes)||r.warningMinutes<0||r.warningMinutes>525600||
   (r.clock==='NO_FIXED'?r.elapsedMinutes!==null:!Number.isSafeInteger(r.elapsedMinutes)||r.elapsedMinutes!<0||r.elapsedMinutes!>525600))fail('Invalid regulatory rule');
  seen.add(r.id);
 }
}
export class VersionedRegulatoryEngine implements CompliancePort {
 constructor(private readonly catalog:RegulatoryCatalogPort,private readonly clock:()=>Date=()=>new Date()){}
 async preview(incident:Readonly<Incident>):Promise<ObligationDraft[]> {
  const packs=await this.catalog.candidates(incident.tenantId,structuredClone(incident)),now=this.clock();
  if(!Array.isArray(packs)||!packs.length||packs.length>50)fail('Approved regulatory scope not configured');
  const result:ObligationDraft[]=[],keys=new Set<string>();
  // Earlier known awareness/occurrence must never be silently reset by a new review.
  // Unknown is deliberately not substituted with intake date.
  const earliest=(values:(string|null|undefined)[])=>values.filter((x):x is string=>!!x).sort((a,b)=>Date.parse(a)-Date.parse(b))[0]??null;
  const values={DISCOVERY:incident.discoveryAt,REPORTED:incident.reportedAt,AWARENESS:earliest((incident.regulatoryContextHistory??[]).map(c=>c.awarenessAt)),OCCURRENCE:earliest((incident.regulatoryContextHistory??[]).map(c=>c.occurrenceAt)),NO_FIXED:null};
  for(const pack of packs as readonly RegulatoryPack[]){
   validate(pack,incident.tenantId,now);
   for(const r of pack.rules){
    const key=JSON.stringify([pack.framework,pack.jurisdiction,pack.version,r.id]);
    if(key.length>300||keys.has(key))fail('Duplicate or invalid regulatory rule key');keys.add(key);
    const clockAt=values[r.clock];if(clockAt!==null&&(!iso(clockAt)||Date.parse(clockAt)>now.getTime()))fail('Invalid regulatory timestamp');
    const deadline=r.clock==='NO_FIXED'||clockAt===null?null:new Date(Date.parse(clockAt)+r.elapsedMinutes!*60000).toISOString();
    const policyDigest=createHash('sha256').update(JSON.stringify([pack.framework,pack.jurisdiction,pack.version,r.id,r.recipient,r.basis,r.source,r.clock,r.elapsedMinutes,r.warningMinutes,...(r.fulfillment===undefined?[]:[r.fulfillment])])).digest('hex');
    const rule:RuleMetadata={key,jurisdiction:pack.jurisdiction,source:r.source,clock:r.clock,clockStatus:r.clock==='NO_FIXED'?'NO_FIXED':clockAt===null?'MISSING':'KNOWN',clockAt,elapsedMinutes:r.elapsedMinutes,warningMinutes:r.warningMinutes,policyDigest,...(r.fulfillment===undefined?{}:{fulfillment:r.fulfillment})};
    result.push({framework:pack.framework,ruleVersion:pack.version,recipient:r.recipient,deadline,basis:r.basis,rule});
   }
  }
  if(result.length>250)fail('Regulatory scope too large');
  return result;
 }
 async evaluate(incident:Readonly<Incident>){return this.preview(incident)}
}
