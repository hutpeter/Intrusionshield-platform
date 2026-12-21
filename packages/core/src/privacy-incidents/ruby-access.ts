import type {Actor,Action,AuthorizationPort,AssignmentPort,AssignmentRole} from './index.js';
import type {IncidentIdentityPort} from './http-api.js';

export const PRIVACY_CAPABILITY='core.privacy-incidents';
export const PRIVACY_RESOURCE='privacy.incident';
export type ActiveMembership=Readonly<{tenantId:string;identityId:string;active:boolean;roles:readonly string[];attributes:Readonly<Record<string,unknown>>}>;

/** These are adapter contracts for existing platform services. A production
 * composition must supply actual verified tokens, membership, licensing,
 * RBAC and case policy implementations; there is deliberately no fallback. */
export interface RubyPrivacyTokenVerifier {verify(token:string):Promise<Actor|null>}
export interface RubyPrivacyMembershipDirectory {membership(tenantId:string,identityId:string):Promise<ActiveMembership|null>}
export interface RubyPrivacyEntitlements {entitled(tenantId:string,capabilityId:string):Promise<boolean>}
export interface RubyPrivacyRbac {
 authorize(request:{resource:string;action:string;context:{tenantId:string;identityId:string;roles:readonly string[];attributes:Readonly<Record<string,unknown>>}}):Promise<{allowed:boolean}>
}
export interface RubyPrivacyCasePolicy {
 allowed(input:{subject:ActiveMembership;action:Action;resource:{tenantId:string;incidentId?:string}}):Promise<boolean>;
 assignmentAllowed(input:{assigner:ActiveMembership;candidate:ActiveMembership;incidentId:string;role:AssignmentRole}):Promise<boolean>;
}
const canonical=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';

export class RubyIncidentAccess implements AuthorizationPort,IncidentIdentityPort,AssignmentPort {
 constructor(private tokens:RubyPrivacyTokenVerifier,private directory:RubyPrivacyMembershipDirectory,private entitlements:RubyPrivacyEntitlements,private rbac:RubyPrivacyRbac,private policy:RubyPrivacyCasePolicy){}
 private async current(a:Actor):Promise<ActiveMembership|null>{
  if(!canonical(a.tenantId)||!canonical(a.identityId))return null;
  const m=await this.directory.membership(a.tenantId,a.identityId);
  return m&&m.active===true&&m.tenantId===a.tenantId&&m.identityId===a.identityId&&Array.isArray(m.roles)&&m.attributes&&typeof m.attributes==='object'?m:null;
 }
 private async permission(m:ActiveMembership,action:string){
  const result=await this.rbac.authorize({resource:PRIVACY_RESOURCE,action,context:{tenantId:m.tenantId,identityId:m.identityId,roles:m.roles,attributes:m.attributes}});
  return result?.allowed===true;
 }
 async authenticate(token:string):Promise<Actor|null>{
  const a=await this.tokens.verify(token);if(!a||!await this.current(a))return null;
  return {tenantId:a.tenantId,identityId:a.identityId};
 }
 async allowed(a:Actor,action:Action,resource:{tenantId:string;incidentId?:string}):Promise<boolean>{
  if(resource.tenantId!==a.tenantId||(resource.incidentId!==undefined&&!canonical(resource.incidentId)))return false;
  const m=await this.current(a);if(!m||await this.entitlements.entitled(a.tenantId,PRIVACY_CAPABILITY)!==true||!await this.permission(m,action))return false;
  return await this.policy.allowed({subject:m,action,resource})===true;
 }
 async eligible(a:Actor,incidentId:string,candidateId:string,role:AssignmentRole):Promise<boolean>{
  if(!canonical(incidentId)||!canonical(candidateId)||!['OWNER','INVESTIGATOR'].includes(role))return false;
  const assigner=await this.current(a),candidate=await this.current({tenantId:a.tenantId,identityId:candidateId});
  if(!assigner||!candidate||await this.entitlements.entitled(a.tenantId,PRIVACY_CAPABILITY)!==true||!await this.permission(assigner,'assign'))return false;
  // Role-specific grants are independent of ordinary case access. The ABAC
  // policy evaluates proposed assignment, not the existing membership alone.
  if(!await this.permission(candidate,role==='OWNER'?'case-owner':'case-investigator'))return false;
  return await this.policy.assignmentAllowed({assigner,candidate,incidentId,role})===true;
 }
}
