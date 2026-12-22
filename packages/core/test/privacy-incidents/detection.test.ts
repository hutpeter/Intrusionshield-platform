import {test} from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {IncidentService,MemoryIncidentRepository,defaultRiskPolicy,type Actor,type Action,type Incident} from '../../src/privacy-incidents/index.js';
import {type DetectionEnvelope,verifyDetectionHistory} from '../../src/privacy-incidents/detection.js';
import {createIncidentHttpHandler} from '../../src/privacy-incidents/http-api.js';
import {SqlIncidentRepository} from '../../src/privacy-incidents/sql/repository.js';
import type {SqlParameter} from '../../src/database/SqlParameter.js';
const tenant=randomUUID(),actor={tenantId:tenant,identityId:randomUUID()},human={tenantId:tenant,identityId:randomUUID()},outside={tenantId:randomUUID(),identityId:randomUUID()},clock=()=>new Date('2026-12-22T10:00:00Z');
const envelope=(over:Partial<DetectionEnvelope>={}):DetectionEnvelope=>({tenantId:tenant,connectorId:randomUUID(),eventId:randomUUID(),groupId:randomUUID(),source:'EMAIL_SECURITY',signal:'POTENTIAL_DISCLOSURE',severity:'HIGH',observedAt:'2026-12-22T09:00:00Z',ownerId:human.identityId,policyVersion:'synthetic-v1',...over});
function setup(repo=new MemoryIncidentRepository(),enabled=true){
 const events=new Map<string,DetectionEnvelope>(),denied=new Set<Action>(),flags={eligible:true,resolves:0};
 const auth={allowed:async(a:Actor,action:Action)=>!denied.has(action)&&a.tenantId===tenant};
 const service=new IncidentService(repo,auth,{evaluate:async()=>[{framework:'TEST',ruleVersion:'1',recipient:'Synthetic',deadline:null,basis:'Synthetic'}]},clock,defaultRiskPolicy,{eligible:async()=>flags.eligible},undefined,undefined,undefined,enabled?{resolve:async(_a,ref)=>{flags.resolves++;return events.get(ref)??null}}:undefined);
 const register=(e:DetectionEnvelope)=>{const id=randomUUID();events.set(id,e);return id};
 return {service,repo,events,register,denied,flags};
}
test('verified event creates suspected incident and assigned owner; replay is idempotent with minimized receipt',async()=>{
 const {service,repo,register}=setup();const e=envelope(),ref=register(e);const r=await service.ingestDetection(actor,ref);
 assert.equal(r.outcome,'CREATED');assert.deepEqual(Object.keys(r).sort(),['incidentId','outcome']);
 const i=(await repo.find(tenant,r.incidentId))!;assert.equal(i.breach,'SUSPECTED');assert.equal(i.stage,'REPORTED');assert.equal(i.ownerId,human.identityId);assert.equal(i.timeline[0].type,'DETECTION_REPORTED');assert.equal(i.persons,null);assert.ok(verifyDetectionHistory(i));
 assert.equal((await service.ingestDetection(actor,ref)).outcome,'DUPLICATE');assert.equal((await service.get(human,i.id)).version,1);assert.equal((await service.get(human,i.id)).detections,undefined);assert.equal((await service.detectionHistory(human,i.id)).items.length,1);
 assert.equal((await service.workQueue(human)).items[0].causes.includes('DETECTION_REVIEW'),true);
});
test('concurrent retries and cross-source correlation converge on one case; no automatic severity/decision change',async()=>{
 const {service,repo,register}=setup();const e=envelope(),ref=register(e);
 const results=await Promise.all([service.ingestDetection(actor,ref),service.ingestDetection(actor,ref),service.ingestDetection(actor,ref)]);
 assert.equal(results.filter(x=>x.outcome==='CREATED').length,1);assert.equal(results.filter(x=>x.outcome==='DUPLICATE').length,2);
 const second=register(envelope({groupId:e.groupId,source:'DLP',severity:'CRITICAL'})),third=register(envelope({groupId:e.groupId,source:'SECURITY_ANALYTICS'}));
 const both=await Promise.all([service.ingestDetection(actor,second),service.ingestDetection(actor,third)]);assert.ok(both.every(x=>x.outcome==='CORRELATED'&&x.incidentId===results[0].incidentId));
 const records=await repo.list(tenant);assert.equal(records.length,1);assert.equal(records[0].version,3);assert.equal(records[0].severity,'HIGH');assert.equal(records[0].assessments.length,0);assert.ok(verifyDetectionHistory(records[0]));
});
test('same connector event cannot be reassigned to another group or changed after recording',async()=>{
 const {service,register,repo}=setup();const e=envelope();await service.ingestDetection(actor,register(e));
 await assert.rejects(service.ingestDetection(actor,register({...e,groupId:randomUUID()})),{code:'CONFLICT'});
 await assert.rejects(service.ingestDetection(actor,register({...e,severity:'LOW'})),{code:'CONFLICT'});assert.equal((await repo.list(tenant)).length,1);
});
test('source permissions, tenant, invalid payload, owner eligibility and unavailable port fail closed',async()=>{
 const {service,register,denied,flags,repo}=setup();const e=envelope(),ref=register(e);denied.add('detection-ingest');await assert.rejects(service.ingestDetection(actor,ref),{code:'FORBIDDEN'});assert.equal(flags.resolves,0);denied.clear();
 await assert.rejects(service.ingestDetection(outside,ref),{code:'FORBIDDEN'});await assert.rejects(service.ingestDetection(actor,randomUUID()),{code:'NOT_FOUND'});
 for(const x of [envelope({tenantId:outside.tenantId}),{...e,raw:'patient record'} as DetectionEnvelope,envelope({ownerId:actor.identityId}),envelope({observedAt:'2027-01-01T00:00:00Z'})])await assert.rejects(service.ingestDetection(actor,register(x)),{code:'UNAVAILABLE'});
 flags.eligible=false;await assert.rejects(service.ingestDetection(actor,ref),{code:'UNAVAILABLE'});assert.equal((await repo.list(tenant)).length,0);
 const off=setup(undefined,false);await assert.rejects(off.service.ingestDetection(actor,ref),{code:'UNAVAILABLE'});
});
test('independent review is audited, restricted and not classification or approval',async()=>{
 const {service,register,denied,repo}=setup();const r=await service.ingestDetection(actor,register(envelope()));const id=r.incidentId,h=await service.detectionHistory(human,id),d=h.items[0].receipt.eventDigest;
 await assert.rejects(service.reviewDetection(actor,id,1,d,'RELEVANT','Self'),{code:'FORBIDDEN'});denied.add('detection-read');await assert.rejects(service.detectionHistory(human,id),{code:'FORBIDDEN'});denied.clear();
 const i=await service.reviewDetection(human,id,1,d,'RELEVANT','Verified triage');assert.equal(i.breach,'SUSPECTED');assert.equal(i.obligations.length,0);assert.equal((await service.detectionHistory(human,id)).items[0].review?.decision,'RELEVANT');assert.ok(verifyDetectionHistory((await repo.find(tenant,id))!));await assert.rejects(service.reviewDetection(human,id,2,d,'DISMISSED','Repeat'),{code:'INVALID'});
});
test('pending signal blocks assessment; material signal after assessment must start new review',async()=>{
 const {service,register}=setup();const e=envelope(),r=await service.ingestDetection(actor,register(e));let i=await service.get(human,r.incidentId);
 i=await service.transition(human,i.id,i.version,'TRIAGE','Review');i=await service.classify(human,i.id,i.version,{breach:'CONFIRMED',persons:null,dataCategories:[],systems:[]});for(const stage of ['CONTAINMENT','INVESTIGATION','ASSESSMENT'] as const)i=await service.transition(human,i.id,i.version,stage,'Review');
 const f={sensitivity:3,misuse:3,harm:3,containment:3,rationale:'Test'};
 await assert.rejects(service.assess(human,i.id,i.version,f),{code:'INVALID'});let h=await service.detectionHistory(human,i.id);i=await service.reviewDetection(human,i.id,i.version,h.items[0].receipt.eventDigest,'RELEVANT','Reviewed');i=await service.assess(human,i.id,i.version,f);
 await service.ingestDetection(actor,register(envelope({groupId:e.groupId})));i=await service.get(human,i.id);h=await service.detectionHistory(human,i.id);
 await assert.rejects(service.reviewDetection(human,i.id,i.version,h.items[1].receipt.eventDigest,'RELEVANT','Material'),{code:'INVALID'});
 i=await service.reassess(human,i.id,i.version,'New signal');await service.reviewDetection(human,i.id,i.version,h.items[1].receipt.eventDigest,'RELEVANT','Material');
});
test('history anchors detect removed and altered receipts and reviews',async()=>{
 const {service,repo,register}=setup();const r=await service.ingestDetection(actor,register(envelope()));const h=await service.detectionHistory(human,r.incidentId);await service.reviewDetection(human,r.incidentId,1,h.items[0].receipt.eventDigest,'DISMISSED','False positive');const i=(await repo.find(tenant,r.incidentId))!;
 assert.ok(verifyDetectionHistory(i));const bad=structuredClone(i);bad.detections![0].event.severity='LOW';assert.equal(verifyDetectionHistory(bad),false);i.detectionReviews=[];assert.equal(verifyDetectionHistory(i),false);
});
test('HTTP integration uses exact opaque event reference and versioned independent review',async()=>{
 const {service,register}=setup(),ref=register(envelope());const handler=createIncidentHttpHandler(service,{authenticate:async token=>token==='human'?human:actor});const base='https://ruby.test/api/v1/privacy/incidents';
 const post=(path:string,body:unknown,token='source',v?:number)=>handler(new Request(base+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(v?{'If-Match':'"'+v+'"'}:{})},body:JSON.stringify(body)}));
 assert.equal((await post('/detections',{eventRef:ref,tenantId:tenant})).status,422);const r=await post('/detections',{eventRef:ref});assert.equal(r.status,201);const receipt=await r.json();assert.equal((await post('/detections',{eventRef:ref})).status,200);
 const h=await handler(new Request(base+'/'+receipt.incidentId+'/detection-history',{headers:{Authorization:'Bearer human'}}));assert.equal(h.status,200);assert.equal(h.headers.get('cache-control'),'no-store');const data=await h.json();
 const body={eventDigest:data.items[0].receipt.eventDigest,decision:'RELEVANT',reason:'Review'};assert.equal((await post('/'+receipt.incidentId+'/detection-review',body,'human')).status,428);assert.equal((await post('/'+receipt.incidentId+'/detection-review',body,'human',1)).status,200);
});
test('SQL adapter detection lookup is parameterized and validates canonical IDs',async()=>{
 const calls:{sql:string;params:SqlParameter[]}[]=[];const id=randomUUID(),repo=new SqlIncidentRepository({query:async<T>(sql:string,params:SqlParameter[]=[])=>{calls.push({sql,params});return {rows:[{IncidentId:id}] as T[],rowCount:1}}});
 const e=envelope();assert.equal(await repo.detectionIncident(tenant,e.connectorId,e.eventId),id);assert.equal(calls[0].params.length,3);assert.ok(!calls[0].sql.includes(e.eventId));await assert.rejects(repo.detectionIncident(tenant,e.connectorId,'bad'),{code:'INVALID'});
});
test('late signals block closure; closed group rejects new signals but acknowledges exact replay',async()=>{
 const {service,register}=setup();const e=envelope(),ref=register(e),r=await service.ingestDetection(actor,ref);let i=await service.get(human,r.incidentId);
 const d=(await service.detectionHistory(human,i.id)).items[0].receipt.eventDigest;i=await service.reviewDetection(human,i.id,i.version,d,'RELEVANT','Verified');
 i=await service.transition(human,i.id,i.version,'TRIAGE','Triage');i=await service.classify(human,i.id,i.version,{breach:'CONFIRMED',persons:1,dataCategories:[],systems:[]});
 for(const stage of ['CONTAINMENT','INVESTIGATION','ASSESSMENT'] as const)i=await service.transition(human,i.id,i.version,stage,'Review');
 i=await service.assess(human,i.id,i.version,{sensitivity:2,misuse:2,harm:2,containment:4,rationale:'Synthetic'});i=await service.transition(human,i.id,i.version,'DECISION','Review');i=await service.decide(actor,i.id,i.version,'NO','Synthetic');i=await service.obligation(actor,i.id,i.version,i.obligations[0].id,'NOT_REQUIRED','Synthetic');
 i=await service.transition(human,i.id,i.version,'REMEDIATION','Review');i=await service.transition(human,i.id,i.version,'LESSONS','Review');const late=register(envelope({groupId:e.groupId}));await service.ingestDetection(actor,late);i=await service.get(human,i.id);await assert.rejects(service.transition(human,i.id,i.version,'CLOSED','Close'),{code:'INVALID'});
 const h=await service.detectionHistory(human,i.id);i=await service.reviewDetection(human,i.id,i.version,h.items[1].receipt.eventDigest,'DISMISSED','False positive');i=await service.transition(human,i.id,i.version,'CLOSED','Close');
 assert.equal((await service.ingestDetection(actor,ref)).outcome,'DUPLICATE');await assert.rejects(service.ingestDetection(actor,register(envelope({groupId:e.groupId}))),{code:'CONFLICT'});
});
test('same connector, event and group identifiers in different tenants remain separate',async()=>{
 const repo=new MemoryIncidentRepository(),e=envelope(),owner=randomUUID(),ref=randomUUID();const s=new IncidentService(repo,{allowed:async()=>true},{evaluate:async()=>[]},clock,defaultRiskPolicy,{eligible:async()=>true},undefined,undefined,undefined,{resolve:async a=>({...e,tenantId:a.tenantId,ownerId:owner})});
 const a=await s.ingestDetection(actor,ref),b=await s.ingestDetection(outside,ref);assert.notEqual(a.incidentId,b.incidentId);assert.equal((await repo.list(tenant)).length,1);assert.equal((await repo.list(outside.tenantId)).length,1);assert.equal(await repo.find(tenant,b.incidentId),undefined);
});
