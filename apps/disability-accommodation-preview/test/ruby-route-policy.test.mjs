import test from 'node:test';
import assert from 'node:assert/strict';
import {mapDamRoute,authorizeDamRequest} from '../ruby-route-policy.mjs';

test('workspace route map classifies assessments, documents, HRIS and denies demo routes',()=>{
 assert.deepEqual(mapDamRoute('PATCH','/api/cases/DA-1024','completeAssessment'),{resource:'assessment',action:'decision',caseId:'DA-1024',recordId:null,requiresObjectPolicy:true});
 assert.equal(mapDamRoute('POST','/api/hris/apply').action,'import');
 assert.equal(mapDamRoute('GET','/api/cases/DA-1024/attachments/a-b').resource,'document');
 assert.equal(mapDamRoute('POST','/api/reminders/outbox/a-b/review').action,'review');
 assert.equal(mapDamRoute('PUT','/api/assessments/policy').resource,'assessment-policy');
 assert.throws(()=>mapDamRoute('POST','/api/demo-login'),{status:403});
 assert.throws(()=>mapDamRoute('PATCH','/api/cases/DA-1024','unknown'),{status:403});
 assert.throws(()=>mapDamRoute('GET','/api/cases?tenant=south'),{status:400});
});
test('workspace permission boundary invokes existing Ruby authorization shape and fails closed',async()=>{
 const identity={id:'s1',tenantId:'north',type:'USER',status:'ACTIVE',displayName:'Synthetic specialist'},context={identityId:'s1',tenantId:'north',roles:['role'],attributes:{}};
 let request;
 const input={method:'PUT',path:'/api/assessments/policy',identity,context,
  authorize:async r=>(request=r,{allowed:true}),resolveProfile:async()=>({tenantId:'north',identityId:'s1',role:'Specialist'})};
 const result=await authorizeDamRequest(input);
 assert.deepEqual(request,{resource:'dam:assessment-policy',action:'manage',context});
 assert.equal(result.actor.tenantId,'north');assert.equal(result.target.requiresObjectPolicy,true);
 await assert.rejects(authorizeDamRequest({...input,authorize:async()=>({allowed:false})}),{status:403});
 await assert.rejects(authorizeDamRequest({...input,context:{...context,tenantId:'south'}}),{status:403});
});
