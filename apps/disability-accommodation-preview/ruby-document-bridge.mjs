// Proposed Ruby Document Management adapter contract. The actual shared
// document service was not available on the verified baseline. Only a
// tenant/case-bound, classified and cleared metadata reference is returned.
// No binary, download grant, direct storage URL or credential is accepted.
import {fail,str} from './domain.mjs';
const classes=['Restricted medical','Administrative'];
const key=v=>typeof v==='string'&&/^[A-Za-z0-9._:-]{1,128}$/.test(v);
export async function resolveDocumentReference({actor,caseId,documentId,authorizeCase,provider}){
 if(!actor||actor.role!=='Specialist'||!key(actor.identityId)||!key(actor.tenantId))fail('Specialist identity required',403);
 if(!key(caseId)||!key(documentId))fail('Invalid case or document reference');
 if(typeof authorizeCase!=='function'||typeof provider?.getMetadata!=='function')fail('Document integration not configured',503);
 const access=await authorizeCase({actor,caseId,action:'document:link'});
 if(!access||access.allowed!==true||access.tenantId!==actor.tenantId||access.caseId!==caseId)fail('Case document access denied',403);
 const meta=await provider.getMetadata({tenantId:actor.tenantId,documentId});
 if(!meta||meta.tenantId!==actor.tenantId||meta.caseId!==caseId||meta.id!==documentId)fail('Document reference not found',404);
 if(!classes.includes(meta.classification)||!key(meta.retentionPolicyId)||meta.scanStatus!=='Clean'||meta.status!=='Available')fail('Document is not cleared for case linkage',409);
 return Object.freeze({documentId:meta.id,version:str(meta.version,64),title:str(meta.title,180),classification:meta.classification,retentionPolicyId:meta.retentionPolicyId});
}
