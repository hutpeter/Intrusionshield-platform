import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveRubyActor} from '../ruby-identity-bridge.mjs';
const identity={id:'identity-1',tenantId:'tenant-a',type:'USER',status:'ACTIVE',displayName:'Synthetic person'};
const context={identityId:'identity-1',tenantId:'tenant-a',roles:['dam-user'],attributes:{}};
const base={identity,context,resource:'case',action:'read',authorize:async()=>({allowed:true}),resolveProfile:async()=>({tenantId:'tenant-a',identityId:'identity-1',role:'Employee',employeeId:'employee-a'})};
test('Ruby identity bridge builds exact authorization request and verified mapped profile',async()=>{
 let request;
 const actor=await resolveRubyActor({...base,authorize:async r=>(request=r,{allowed:true})});
 assert.deepEqual(request,{resource:'dam:case',action:'read',context});
 assert.equal(actor.tenantId,'tenant-a');assert.equal(actor.employeeId,'employee-a');
 assert.ok(Object.isFrozen(actor));
});
test('Ruby identity bridge fails closed on absent, inactive, mismatched or denied identity/profile',async()=>{
 for(const [over,status] of [
  [{identity:{...identity,status:'SUSPENDED'}},401],
  [{context:{...context,tenantId:'tenant-b'}},403],
  [{authorize:async()=>({allowed:false})},403],
  [{authorize:undefined},503],
  [{resolveProfile:async()=>({tenantId:'tenant-b',identityId:'identity-1',role:'Employee',employeeId:'employee-a'})},403],
  [{resolveProfile:async()=>({tenantId:'tenant-a',identityId:'identity-1',role:'Manager'})},403]
 ]) await assert.rejects(resolveRubyActor({...base,...over}),{status});
});
