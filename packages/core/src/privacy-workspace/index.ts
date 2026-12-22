import type {SecurityConnectors} from '../security-detection/connectors.js';
import {RubyIncidentAccess, PRIVACY_CAPABILITY, PRIVACY_RESOURCE, type RubyPrivacyTokenVerifier,type RubyPrivacyMembershipDirectory,type RubyPrivacyEntitlements,type RubyPrivacyRbac,type RubyPrivacyCasePolicy} from '../privacy-incidents/ruby-access.js';
import {RubySecurityDetectionAccess,SECURITY_DETECTION_RESOURCE,type SecurityCasePolicy} from '../security-detection/ruby-access.js';
import {SECURITY_DETECTION_CAPABILITY,securityUuid,type SecurityDetectionEngine} from '../security-detection/engine.js';
import {createIncidentHttpHandler,type IncidentEvidencePort} from '../privacy-incidents/http-api.js';
import {createSecurityDetectionHttpHandler} from '../security-detection/http-api.js';
import type {IncidentService} from '../privacy-incidents/index.js';

const privacyActions=['create','read','list','update','assess','approve','notify','close','assign','reassess','reopen','regulatory-context','regulatory-evaluate','deadline-escalate','notice-draft','notice-approve','notice-handoff','notice-receipt','evidence-register','evidence-read','evidence-verify','evidence-transfer','evidence-hold','evidence-release','evidence-attest','evidence-export','analytics','work-queue','breach-register','root-cause','ai-request','ai-read','ai-review','detection-read','detection-review'] as const;
const securityActions=['rule-draft','rule-approve','rule-retire','rule-read','simulate','alert-read','alert-review','audit-read','connector-read','connector-register','connector-approve','connector-suspend'] as const;
export const PRIVACY_WORKSPACE_SESSION='/api/v1/privacy/workspace/session';
export type PrivacyWorkspacePorts={tokens:RubyPrivacyTokenVerifier;directory:RubyPrivacyMembershipDirectory;entitlements:RubyPrivacyEntitlements;rbac:RubyPrivacyRbac;privacyPolicy:RubyPrivacyCasePolicy;securityPolicy:SecurityCasePolicy};
function json(status:number,value:unknown){return new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})}
const label=(value:unknown,fallback:string)=>typeof value==='string'&&value.trim()&&value.length<=160?value:fallback;
/** Composition root: create services using the returned access adapters, then mount
 * their combined handler. Workspace grants are navigation hints, never case grants. */
export function createPrivacyWorkspace(ports:PrivacyWorkspacePorts){
 const {tokens,directory,entitlements,rbac,privacyPolicy,securityPolicy}=ports;
 const privacyAccess=new RubyIncidentAccess(tokens,directory,entitlements,rbac,privacyPolicy);
 const securityAccess=new RubySecurityDetectionAccess(tokens,directory,entitlements,rbac,securityPolicy);
 async function session(req:Request){
  if(req.method!=='GET')return json(405,{error:'METHOD_NOT_ALLOWED'});
  if(new URL(req.url).search)return json(422,{error:'INVALID'});
  const h=req.headers.get('authorization');if(!h||!/^Bearer [A-Za-z0-9._~+\/-]{1,8192}={0,2}$/i.test(h))return json(401,{error:'UNAUTHENTICATED'});
  const actor=await tokens.verify(h.slice(7));if(!actor||!securityUuid(actor.identityId)||!securityUuid(actor.tenantId))return json(401,{error:'UNAUTHENTICATED'});
  const m=await directory.membership(actor.tenantId,actor.identityId);
  if(!m||m.active!==true||m.tenantId!==actor.tenantId||m.identityId!==actor.identityId||!Array.isArray(m.roles)||!m.attributes||typeof m.attributes!=='object')return json(401,{error:'UNAUTHENTICATED'});
  const context={tenantId:m.tenantId,identityId:m.identityId,roles:m.roles,attributes:m.attributes};
  const permissions:string[]=[];
  for(const [capability,resource,prefix,actions] of [[PRIVACY_CAPABILITY,PRIVACY_RESOURCE,'privacy',privacyActions],[SECURITY_DETECTION_CAPABILITY,SECURITY_DETECTION_RESOURCE,'security',securityActions]] as const){
   if(await entitlements.entitled(actor.tenantId,capability)!==true)continue;
   const grants=await Promise.all(actions.map(async action=>({action,allowed:(await rbac.authorize({resource,action,context}))?.allowed===true})));
   for(const g of grants)if(g.allowed)permissions.push(prefix+':'+g.action);
  }
  if(!permissions.length)return json(403,{error:'WORKSPACE_NOT_ENTITLED'});
  return json(200,{tenantId:actor.tenantId,identityId:actor.identityId,tenantLabel:label(m.attributes.tenantLabel,'Ruby tenant'),identityLabel:label(m.attributes.displayName,'Ruby user'),permissions});
 }
 function handler(incident:IncidentService,security:SecurityDetectionEngine,evidence?:IncidentEvidencePort,connectors?:SecurityConnectors){
  const privacy=createIncidentHttpHandler(incident,privacyAccess,evidence),detection=createSecurityDetectionHttpHandler(security,securityAccess,connectors?{registry:connectors,incidents:incident}:undefined);
  return async(req:Request)=>{try{const p=new URL(req.url).pathname;if(p===PRIVACY_WORKSPACE_SESSION)return await session(req);if(p==='/api/v1/privacy/incidents'||p.startsWith('/api/v1/privacy/incidents/'))return await privacy(req);if(p.startsWith('/api/v1/security/detection/'))return await detection(req);return json(404,{error:'NOT_FOUND'})}catch{return json(503,{error:'SERVICE_UNAVAILABLE'})}};
 }
 return {privacyAccess,securityAccess,handler};
}
