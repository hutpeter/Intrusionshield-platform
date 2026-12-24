// Integration seam for the Ruby identity contract. The host must supply a
// verified identity, authorization context, service implementation and trusted
// DAM role/employee mapping. NEVER call it with values from the request body.
// Demo sessions are intentionally separate and do not use this adapter.
import {fail} from './domain.mjs';
const roles = new Set(['Specialist','Manager','Employee','Auditor']);
const resources = new Set(['case','work-queue','audit','directory','hris','reminder','report','assessment','assessment-policy','document']);
const actions = new Set(['read','create','update','decision','assign','acknowledge','message','import','manage','review']);

export async function resolveRubyActor({identity,context,resource,action,authorize,resolveProfile}) {
 if(!identity||identity.type!=='USER'||identity.status!=='ACTIVE'||!identity.id||!identity.tenantId)
  fail('Active verified Ruby user required',401);
 if(!context||context.identityId!==identity.id||context.tenantId!==identity.tenantId||!Array.isArray(context.roles))
  fail('Ruby identity context mismatch',403);
 if(!resources.has(resource)||!actions.has(action))fail('Unsupported DAM authorization request',400);
 if(typeof authorize!=='function'||typeof resolveProfile!=='function')fail('Ruby integration not configured',503);
 // Ruby AuthorizationService.authorize({ resource, action, context }).
 // No client role, tenant, department, or employee identifier is accepted.
 const decision=await authorize({resource:'dam:'+resource,action,context});
 if(!decision||decision.allowed!==true)fail('DAM action not permitted',403);
 const profile=await resolveProfile(identity.id,identity.tenantId);
 if(!profile||profile.tenantId!==identity.tenantId||profile.identityId!==identity.id||!roles.has(profile.role))
  fail('Authorized DAM profile not configured',403);
 if(profile.role==='Manager'&&!profile.departmentId)fail('Manager department mapping missing',403);
 if(profile.role==='Employee'&&!profile.employeeId)fail('Employee mapping missing',403);
 // Explicit profile is passed to a future repository/policy adapter for
 // case-level and field-level authorization. No access is granted by this
 // bridge alone; resource authorization is an additional mandatory gate.
 return Object.freeze({identityId:identity.id,tenantId:identity.tenantId,role:profile.role,departmentId:profile.departmentId??null,employeeId:profile.employeeId??null,displayName:identity.displayName});
}
