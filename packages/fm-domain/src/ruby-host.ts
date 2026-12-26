import type { FmsHostAccess, FmsGrant, VerifiedMembership } from './platform-access.ts';

// Matches the public @intrusionshield/identity AuthorizationService.authorize
// request/decision shape. The composition root must supply the real service.
export interface RubyAuthorization {
 authorize(request: {resource:string;action:string;capabilityId:string;context:{identityId:string;tenantId:string;roles:readonly string[];attributes:Readonly<Record<string,unknown>>}}): Promise<{allowed:boolean;reason:string}>;
}
export interface RubyHostDependencies {
 // Must cryptographically validate token/session, revocation and selected active membership.
 session(token:string):Promise<VerifiedMembership|null>;
 // Must consult the registered capability AND its dependencies; no static licence flag.
 capability(tenantId:string,capabilityId:string):Promise<boolean>;
 authorization:RubyAuthorization;
 // Trusted directory and contextual policy decision (including ABAC/site scope).
 scope(membership:VerifiedMembership,resource:string,action:string,siteId:string|null):Promise<(FmsGrant&{roles:readonly string[];attributes:Readonly<Record<string,unknown>>})|null>;
}
export function rubyHost(deps:RubyHostDependencies):FmsHostAccess {
 return {
  verifySession:token=>deps.session(token),
  entitled:(tenant,capability)=>deps.capability(tenant,capability),
  async authorize(identity,resource,action,siteId,capabilityId){
   const grant=await deps.scope(identity,resource,action,siteId);
   if(!grant||grant.allowed!==true||!Array.isArray(grant.roles)||!grant.attributes||typeof grant.attributes!=='object')return null;
   const decision=await deps.authorization.authorize({resource,action,capabilityId,context:{
    identityId:identity.identityId,tenantId:identity.tenantId,roles:[...grant.roles],attributes:{...grant.attributes,siteId}
   }});
   if(decision?.allowed!==true)return null;
   return {allowed:true,role:grant.role,sites:grant.sites};
  }
 };
}

// Core branch CapabilityGuard.authorize returns a structured decision. Its
// configured registry and entitlement resolver remain owned by Ruby Core.
export interface RubyCapabilityGuard {
 authorize(tenantId:string,capabilityId:string):Promise<{allowed:boolean;capabilityId:string;reason:string}>;
}
export function rubyCapabilityCheck(guard:RubyCapabilityGuard){
 return async(tenantId:string,capabilityId:string)=>{
  const decision=await guard.authorize(tenantId,capabilityId);
  return decision?.allowed===true&&decision.capabilityId===capabilityId;
 };
}
