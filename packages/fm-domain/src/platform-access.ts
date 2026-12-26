import {FMError,type Context,type Role} from './fm.ts';
// Host adapters are mandatory in production. This module neither validates access tokens
// itself nor trusts client JSON role, actor, tenant or scope claims. The host must bind a
// verified session to one tenant membership and resolve current capability/dependencies,
// permission and contextual authorization before each domain operation.
export type VerifiedMembership = Readonly<{identityId:string;tenantId:string;active:boolean}>;
export type FmsGrant = Readonly<{allowed:boolean;role:Role;sites:readonly string[]|'*'}>;
export interface FmsHostAccess {
 verifySession(session:string):Promise<VerifiedMembership|null>;
 entitled(tenantId:string,capabilityId:string):Promise<boolean>;
 authorize(membership:VerifiedMembership,resource:string,action:string,siteId:string|null,capabilityId:string):Promise<FmsGrant|null>;
}
const roleSet=new Set<Role>(['ADMIN','DISPATCHER','TECHNICIAN','SUPERVISOR','REQUESTER','AUDITOR']);
const id=(x:unknown):x is string=>typeof x==='string'&&x.length>0&&x.length<=200&&x.trim()===x;
function denied():never{throw new FMError('DENIED','FMS access not authorized')}
export class FmsAccessBoundary{
 private readonly host:FmsHostAccess;
 private readonly registeredCapability:string;
 constructor(host:FmsHostAccess,registeredCapability:string){
  this.host=host;this.registeredCapability=registeredCapability;
  if(!id(registeredCapability))throw new FMError('VALIDATION','Registered FMS capability identifier required');
 }
 async context(session:string,request:Readonly<{resource:string;action:string;siteId:string|null}>):Promise<Context>{
  if(typeof session!=='string'||session.length===0||session.length>16384||!id(request.resource)||!id(request.action)||(request.siteId!==null&&!id(request.siteId)))return denied();
  // Host errors fail closed; no service outage fallback grants a synthetic persona.
  try{
   const membership=await this.host.verifySession(session);
   if(!membership||membership.active!==true||!id(membership.identityId)||!id(membership.tenantId))return denied();
   if(await this.host.entitled(membership.tenantId,this.registeredCapability)!==true)return denied();
   const grant=await this.host.authorize(membership,request.resource,request.action,request.siteId,this.registeredCapability);
   if(!grant||grant.allowed!==true||!roleSet.has(grant.role))return denied();
   const sites=grant.sites;
   if(sites!=='*'&&(!Array.isArray(sites)||!sites.length||!sites.every(id)))return denied();
   if(request.siteId!==null&&sites!=='*'&&!sites.includes(request.siteId))return denied();
   // For a specific site, never return a wider grant; portfolio list uses the resolved scope.
   const scoped=request.siteId!==null?[request.siteId]:sites==='*'?'*':[...new Set(sites)];
   return Object.freeze({tenantId:membership.tenantId,actorId:membership.identityId,role:grant.role,sites:scoped==='*'?'*':Object.freeze(scoped)});
  }catch{return denied()}
 }
}
