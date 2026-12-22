// Test-only adapters: intentionally synthetic, never used by service startup.
import {randomUUID} from 'node:crypto';
export function fixture(){
 const tenant=randomUUID(),otherTenant=randomUUID();
 const actors={investigator:{tenantId:tenant,identityId:randomUUID()},officer:{tenantId:tenant,identityId:randomUUID()},machine:{tenantId:tenant,identityId:randomUUID()},other:{tenantId:otherTenant,identityId:randomUUID()}};
 const records=new Map();const tokens=Object.fromEntries(Object.keys(actors).map(k=>[k,randomUUID()]));
 let healthy=true,entitled=true;
 const ports={
  ready:async()=>healthy,
  tokens:{verify:async t=>actors[Object.keys(tokens).find(k=>tokens[k]===t)]??null},
  directory:{membership:async(t,id)=>{const role=Object.keys(actors).find(k=>actors[k].tenantId===t&&actors[k].identityId===id);return role?{tenantId:t,identityId:id,active:true,roles:[role],attributes:{}}:null}},
  entitlements:{entitled:async()=>entitled},
  rbac:{authorize:async({action,context})=>({allowed:context.roles[0]==='machine'?['connector-ingest','ingest','privacy-forward','detection-ingest','create','assign'].includes(action):context.roles[0]==='other'?['read','list','analytics'].includes(action):context.roles[0]==='officer'||!['approve','rule-approve','connector-approve','close'].includes(action)})},
  privacyPolicy:{allowed:async({subject,resource})=>subject.tenantId===resource.tenantId,assignmentAllowed:async({assigner,candidate})=>assigner.tenantId===candidate.tenantId},
  securityPolicy:{allowed:async({subject,resource})=>subject.tenantId===resource.tenantId},
  regulatoryCatalog:{candidates:async(t)=>[{tenantId:t,framework:'Synthetic policy',jurisdiction:'TEST',version:'1',status:'APPROVED',reviewedBy:actors.officer.identityId,reviewedAt:new Date(Date.now()-10000).toISOString(),effectiveFrom:new Date(Date.now()-10000).toISOString(),effectiveUntil:null,rules:[{id:'record',recipient:'Test privacy officer',basis:'Synthetic record only',source:'Synthetic policy',clock:'NO_FIXED',elapsedMinutes:null,warningMinutes:0,fulfillment:'RECORD'}]}]},
  connectorTrust:{eligible:async(t,id,source)=>t===tenant&&id===actors.machine.identityId&&source==='ATHENA'},
  connectorRecords:{resolve:async(_a,ref)=>records.get(ref)??null},
  privacyRoute:{resolve:async()=>({ownerId:actors.officer.identityId})}
 };
 return {tenant,otherTenant,actors,tokens,records,ports,setHealthy:v=>healthy=v,setEntitled:v=>entitled=v};
}
