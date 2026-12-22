import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {SecurityConnectors,MemoryConnectorRepository,verifyConnectorState} from '../../src/security-detection/connectors.js';
import {SecurityDetectionEngine,MemorySecurityRepository,type SecurityActor,type SecurityAction,type SecurityRule} from '../../src/security-detection/engine.js';
import {SecurityPrivacyDetectionBridge} from '../../src/security-detection/privacy-bridge.js';
import {IncidentService,MemoryIncidentRepository,defaultRiskPolicy} from '../../src/privacy-incidents/index.js';
import {createSecurityDetectionHttpHandler} from '../../src/security-detection/http-api.js';
const tenant=randomUUID(),admin={tenantId:tenant,identityId:randomUUID()},reviewer={tenantId:tenant,identityId:randomUUID()},machine={tenantId:tenant,identityId:randomUUID()},foreign={tenantId:randomUUID(),identityId:randomUUID()};
function setup(){
 let at=new Date('2026-12-22T12:00:00Z'),eligible=true;const clock=()=>at;
 const repo=new MemoryConnectorRepository(),records=new Map<string,unknown>();
 const auth={allowed:async(a:SecurityActor,action:SecurityAction)=>a.tenantId===tenant&&(a.identityId===machine.identityId?['ingest','connector-ingest','privacy-forward'].includes(action):(a.identityId===admin.identityId||a.identityId===reviewer.identityId)&&!['ingest','connector-ingest','privacy-forward'].includes(action))};
 const registry=new SecurityConnectors(repo,auth,{eligible:async(t,id)=>eligible&&t===tenant&&id===machine.identityId},{resolve:async(_a,ref)=>records.get(ref)??null},clock);
 const engine=new SecurityDetectionEngine(new MemorySecurityRepository(),auth,registry,clock);
 const incident=new IncidentService(new MemoryIncidentRepository(),{allowed:async a=>a.tenantId===tenant},{evaluate:async()=>[]},clock,defaultRiskPolicy,{eligible:async()=>true},undefined,undefined,undefined,new SecurityPrivacyDetectionBridge(engine,{resolve:async()=>({ownerId:reviewer.identityId})}));
 const register=(source='ATHENA')=>registry.register(admin,{name:source,source,machineId:machine.identityId,expectedIntervalMinutes:10});
 const record=(connectorId:string,source='ATHENA',eventType='PATIENT_RECORD_EXPORT',over:Record<string,unknown>={})=>{const ref=randomUUID();records.set(ref,{tenantId:tenant,connectorId,eventId:randomUUID(),source,eventType,observedAt:at.toISOString(),subjectId:randomUUID(),resourceId:null,quantity:1200,sensitivity:'RESTRICTED',...over});return ref};
 return {registry,engine,incident,register,record,repo,clock,advance:(min:number)=>{at=new Date(at.getTime()+min*60000)},revoke:()=>{eligible=false}};
}
test('registered verified source is inactive until independent approval; suspended and revoked machines cannot resolve',async()=>{
 const s=setup(),c=await s.register(),ref=s.record(c.id);
 await assert.rejects(s.registry.resolve(machine,ref),{code:'FORBIDDEN'});
 await assert.rejects(s.registry.approve(admin,c.id),{code:'FORBIDDEN'});await s.registry.approve(reviewer,c.id);
 assert.equal((await s.registry.resolve(machine,ref))?.kind,'SENSITIVE_EXPORT');
 await assert.rejects(s.registry.resolve(foreign,ref),{code:'FORBIDDEN'});
 await assert.rejects(s.registry.resolve(admin,ref),{code:'FORBIDDEN'});
 s.revoke();await assert.rejects(s.registry.resolve(machine,ref),{code:'FORBIDDEN'});
 await s.registry.suspend(reviewer,c.id);assert.equal((await s.registry.list(admin)).items[0].health,'SUSPENDED');
});
test('source mappings are closed schemas and prevent source spoofing or raw personal payload',async()=>{
 const s=setup();
 for(const [source,eventType,kind] of [['ATHENA','PATIENT_RECORD_READ','SENSITIVE_ACCESS'],['IDENTITY','AUTHENTICATION_FAILED','FAILED_AUTHENTICATION'],['DOCUMENT_MANAGEMENT','DOCUMENT_PUBLIC_LINK','PUBLIC_EXPOSURE'],['EMAIL_SECURITY','SENSITIVE_EMAIL_DISCLOSED','EXTERNAL_DISCLOSURE'],['THIRD_PARTY','ENDPOINT_ALERT','ENDPOINT_ALERT']]){
  const c=await s.register(source);await s.registry.approve(reviewer,c.id);
  assert.equal((await s.registry.resolve(machine,s.record(c.id,source,eventType)))?.kind,kind);
  assert.equal(await s.registry.resolve(machine,s.record(c.id,source,'UNSUPPORTED')),null);
  assert.equal(await s.registry.resolve(machine,s.record(c.id,source,eventType,{raw:'Private content'})),null);
  assert.equal(await s.registry.resolve(machine,s.record(c.id,source,eventType,{tenantId:foreign.tenantId})),null);
 }
});
test('connector processes approved alert and forwards an incident; replay is idempotent, health and audit reflect attempts',async()=>{
 const s=setup(),c=await s.register();await s.registry.approve(reviewer,c.id);
 const r:SecurityRule={name:'Synthetic export',kind:'SENSITIVE_EXPORT',sources:['ATHENA'],minimumSensitivity:'HIGH',scope:'SUBJECT',condition:{mode:'MATCH'},severity:'HIGH',correlation:{key:'export',scope:'SUBJECT',windowMinutes:60},privacySignal:'POTENTIAL_UNAUTHORIZED_ACCESS'};
 const draft=await s.engine.draft(admin,r);await s.engine.approve(reviewer,draft.id,draft.version);
 const ref=s.record(c.id);
 assert.deepEqual(await s.registry.process(machine,c.id,ref,s.engine,s.incident),{outcome:'ACCEPTED',alertCount:1,forwarded:1});
 assert.deepEqual(await s.registry.process(machine,c.id,ref,s.engine,s.incident),{outcome:'DUPLICATE',alertCount:1,forwarded:1});
 assert.equal((await s.engine.alerts(admin)).total,1);assert.equal((await s.incident.list(admin)).length,1);
 let row=(await s.registry.list(admin)).items[0];assert.equal(row.accepted,1);assert.equal(row.duplicates,1);assert.equal(row.health,'RECENT_EVENT');
 s.advance(11);assert.equal((await s.registry.list(admin)).items[0].health,'STALE');
 await assert.rejects(s.registry.process(machine,c.id,randomUUID(),s.engine,s.incident),{code:'NOT_FOUND'});
 row=(await s.registry.list(admin)).items[0];assert.equal(row.health,'DEGRADED');assert.equal(row.failures,1);
 await s.registry.process(machine,c.id,ref,s.engine,s.incident);assert.equal((await s.registry.list(admin)).items[0].health,'RECENT_EVENT');
 assert.ok(verifyConnectorState((await s.repo.load(tenant))!));
 await assert.rejects(s.registry.list(foreign),{code:'FORBIDDEN'});
});
test('HTTP registration and worker ingestion are authorized and reject arbitrary source payload',async()=>{
 const s=setup(),handler=createSecurityDetectionHttpHandler(s.engine,{authenticate:async t=>t==='admin'?admin:t==='machine'?machine:null},{registry:s.registry,incidents:s.incident});
 const req=(path:string,token:string,body?:unknown)=>handler(new Request('https://ruby.test/api/v1/security/detection/'+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}));
 assert.equal((await req('connectors','bad')).status,401);
 assert.equal((await req('connectors','machine',{definition:{name:'bad'}})).status,422);
 assert.equal((await req('connectors','admin',{definition:{name:'Test',source:'ATHENA',machineId:machine.identityId,expectedIntervalMinutes:10,secret:'not allowed'}})).status,422);
 assert.equal((await req('connectors','admin',{definition:{name:'Test',source:'ATHENA',machineId:machine.identityId,expectedIntervalMinutes:10}})).status,201);
 assert.equal((await req('events','machine',{eventRef:randomUUID()})).status,409);
 assert.equal((await req('connectors','admin')).status,200);
});

