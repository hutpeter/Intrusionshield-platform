import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveDocumentReference} from '../ruby-document-bridge.mjs';
const actor={identityId:'identity-1',tenantId:'north',role:'Specialist'},caseId='DA-1024',documentId='DOC-100';
const meta={id:documentId,tenantId:'north',caseId,version:'2',title:'Synthetic form',classification:'Restricted medical',retentionPolicyId:'rp-1',scanStatus:'Clean',status:'Available',storageUrl:'private-internal-location',credential:'sensitive'};
const base={actor,caseId,documentId,authorizeCase:async()=>({allowed:true,tenantId:'north',caseId}),provider:{getMetadata:async()=>meta}};
test('document reference boundary yields only cleared tenant/case-bound metadata',async()=>{
 let request;const ref=await resolveDocumentReference({...base,provider:{getMetadata:async r=>(request=r,meta)}});
 assert.deepEqual(request,{tenantId:'north',documentId});
 assert.deepEqual(ref,{documentId,version:'2',title:'Synthetic form',classification:'Restricted medical',retentionPolicyId:'rp-1'});
 assert.ok(Object.isFrozen(ref));assert.equal(ref.storageUrl,undefined);assert.equal(ref.credential,undefined);
});
test('document reference boundary denies role/case mismatch, unavailable provider and unclean metadata',async()=>{
 let called=false;
 const spy={getMetadata:async()=>{called=true;return meta}};
 await assert.rejects(resolveDocumentReference({...base,actor:{...actor,role:'Manager'},provider:spy}),{status:403});
 await assert.rejects(resolveDocumentReference({...base,authorizeCase:async()=>({allowed:true,tenantId:'south',caseId}),provider:spy}),{status:403});
 assert.equal(called,false);
 await assert.rejects(resolveDocumentReference({...base,provider:undefined}),{status:503});
 for(const bad of [{tenantId:'south'},{caseId:'DA-ELSE'},{id:'DOC-OTHER'}]) await assert.rejects(resolveDocumentReference({...base,provider:{getMetadata:async()=>({...meta,...bad})}}),{status:404});
 for(const bad of [{scanStatus:'Quarantined'},{status:'Pending'},{classification:'Public'},{retentionPolicyId:''}]) await assert.rejects(resolveDocumentReference({...base,provider:{getMetadata:async()=>({...meta,...bad})}}),{status:409});
});
