import type {RubyPrivacyTokenVerifier,RubyPrivacyMembershipDirectory,RubyPrivacyEntitlements,RubyPrivacyRbac,ActiveMembership} from '../privacy-incidents/ruby-access.js';
import {securityUuid,SECURITY_DETECTION_CAPABILITY,type SecurityActor,type SecurityAction,type SecurityAuthorization} from './engine.js';
import type {SecurityIdentityPort} from './http-api.js';
export interface SecurityCasePolicy {allowed(input:{subject:ActiveMembership;action:SecurityAction;resource:{tenantId:string;ruleId?:string;alertId?:string;connectorId?:string}}):Promise<boolean>}
export const SECURITY_DETECTION_RESOURCE='security.detection';
/** Composition of existing Ruby identity, membership, entitlement, RBAC and
 * resource policy primitives. The host identifies humans vs service principals
 * in the policy; no locally invented grant or token verifier. */
export class RubySecurityDetectionAccess implements SecurityAuthorization,SecurityIdentityPort{
 constructor(private tokens:RubyPrivacyTokenVerifier,private directory:RubyPrivacyMembershipDirectory,private entitlements:RubyPrivacyEntitlements,private rbac:RubyPrivacyRbac,private policy:SecurityCasePolicy){}
 private async current(a:SecurityActor):Promise<ActiveMembership|null>{
  if(!securityUuid(a.tenantId)||!securityUuid(a.identityId))return null;
  const m=await this.directory.membership(a.tenantId,a.identityId);
  return m&&m.active===true&&m.tenantId===a.tenantId&&m.identityId===a.identityId&&Array.isArray(m.roles)&&m.attributes&&typeof m.attributes==='object'?m:null;
 }
 async authenticate(token:string){const a=await this.tokens.verify(token);return a&&await this.current(a)?{tenantId:a.tenantId,identityId:a.identityId}:null}
 async allowed(a:SecurityActor,action:SecurityAction,resource:{tenantId:string;ruleId?:string;alertId?:string;connectorId?:string}){
  if(resource.tenantId!==a.tenantId||(resource.ruleId!==undefined&&!securityUuid(resource.ruleId))||(resource.alertId!==undefined&&!securityUuid(resource.alertId))||(resource.connectorId!==undefined&&!securityUuid(resource.connectorId)))return false;
  const m=await this.current(a);if(!m||await this.entitlements.entitled(a.tenantId,SECURITY_DETECTION_CAPABILITY)!==true)return false;
  const allowed=await this.rbac.authorize({resource:SECURITY_DETECTION_RESOURCE,action,context:{tenantId:m.tenantId,identityId:m.identityId,roles:m.roles,attributes:m.attributes}});
  return allowed?.allowed===true&&await this.policy.allowed({subject:m,action,resource})===true;
 }
}
