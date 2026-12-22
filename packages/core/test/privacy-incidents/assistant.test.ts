import {test} from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {IncidentService,MemoryIncidentRepository,defaultRiskPolicy,type Actor,type Action} from '../../src/privacy-incidents/index.js';
import {type IncidentAiPort,type IncidentAiReceipt,type IncidentAiInput,verifyAiHistory} from '../../src/privacy-incidents/assistant.js';
import {createIncidentHttpHandler} from '../../src/privacy-incidents/http-api.js';
const tenant=randomUUID(),a={tenantId:tenant,identityId:randomUUID()},reviewer={tenantId:tenant,identityId:randomUUID()},foreign={tenantId:randomUUID(),identityId:randomUUID()};
const input:IncidentAiInput={purpose:'INTAKE',eventType:'MISDIRECTED_DISCLOSURE',dataTypes:['HEALTH']};
type Request=Parameters<IncidentAiPort['recommend']>[0];
function response(r:Request):IncidentAiReceipt{return {requestId:r.requestId,tenantId:r.actor.tenantId,incidentId:r.incidentId,inputDigest:r.inputDigest,schemaVersion:r.schemaVersion,providerId:'synthetic',modelId:'test-v1',policyVersion:'policy-test',usageId:randomUUID(),output:{suggestedCategory:'PRIVACY',suggestedSeverity:'HIGH',actions:['VERIFY_RECIPIENT','PRESERVE_EVIDENCE'],missingFacts:['AFFECTED_COUNT'],outline:['KNOWN_FACTS','HUMAN_DECISION_PENDING']}}}
function setup(provider:(r:Request)=>Promise<IncidentAiReceipt>=async r=>response(r),enabled=true){
 const repo=new MemoryIncidentRepository(),denied=new Set<Action>(),calls:Request[]=[];
 const auth={allowed:async(actor:Actor,action:Action)=>!denied.has(action)&&actor.tenantId===tenant||actor.tenantId===foreign.tenantId&&action==='read'};
 const s=new IncidentService(repo,auth,{evaluate:async()=>[]},()=>new Date('2026-12-22T10:00:00Z'),defaultRiskPolicy,undefined,undefined,undefined,enabled?{recommend:async r=>{calls.push(r);return provider(r)}}:undefined);
 return {s,repo,denied,calls};
}
async function create(s:IncidentService){return s.create(a,{title:'Private title 123',description:'Private name and patient file',category:'PRIVACY',severity:'MEDIUM',discoveryAt:'2026-12-22T09:00:00Z'})}
test('AI recommendation is minimized, attributed and anchored; no automatic case decisions',async()=>{
 const {s,repo,calls}=setup();const i=await create(s);const j=await s.requestAi(a,i.id,i.version,input);
 assert.equal(calls.length,1);assert.deepEqual(calls[0].facts,{...input,category:'PRIVACY',stage:'REPORTED',severity:'MEDIUM',affectedBand:'UNKNOWN',hasAssessment:false,hasOpenTasks:false});
 assert.ok(!JSON.stringify(calls).includes('Private'));assert.equal(j.severity,i.severity);assert.equal(j.breach,i.breach);assert.deepEqual(j.tasks,[]);assert.deepEqual(j.assessments,[]);assert.deepEqual(j.obligations,[]);assert.equal(j.aiRecommendations,undefined);
 const h=await s.aiHistory(a,i.id);assert.equal(h.items[0].stale,false);assert.equal(h.items[0].recommendation.providerId,'synthetic');assert.equal(h.items[0].recommendation.inputDigest,calls[0].inputDigest);assert.ok(verifyAiHistory((await repo.find(tenant,i.id))!));assert.equal((await s.list(a))[0].aiRecommendations,undefined);
});
test('AI access, tenant and closed/unavailable boundaries fail before invoking provider',async()=>{
 const {s,denied,calls}=setup();const i=await create(s);denied.add('ai-request');await assert.rejects(s.requestAi(a,i.id,i.version,input),{code:'FORBIDDEN'});denied.clear();denied.add('read');await assert.rejects(s.requestAi(a,i.id,i.version,input),{code:'FORBIDDEN'});denied.clear();await assert.rejects(s.requestAi(foreign,i.id,i.version,input),{code:'FORBIDDEN'});await assert.rejects(s.requestAi(a,i.id,999,input),{code:'CONFLICT'});assert.equal(calls.length,0);
 const off=setup(undefined,false);const j=await create(off.s);await assert.rejects(off.s.requestAi(a,j.id,j.version,input),{code:'UNAVAILABLE'});
});
test('invalid input and model instructions, extra legal decision fields and mismatched receipt rejected',async()=>{
 for(const alter of [(r:IncidentAiReceipt)=>({...r,tenantId:foreign.tenantId}),(r:IncidentAiReceipt)=>({...r,inputDigest:'bad'}),(r:IncidentAiReceipt)=>({...r,output:{...r.output as object,rrosh:'YES'}}),(r:IncidentAiReceipt)=>({...r,output:{...r.output as object,actions:['SEND_NOTICE_NOW']}}),(r:IncidentAiReceipt)=>({...r,output:{...r.output as object,actions:['PRESERVE_EVIDENCE','PRESERVE_EVIDENCE']}})]){
  const {s,calls}=setup(async r=>alter(response(r)));const i=await create(s);await assert.rejects(s.requestAi(a,i.id,i.version,{...input,dataTypes:['raw patient name']} as never),{code:'INVALID'});assert.equal(calls.length,0);await assert.rejects(s.requestAi(a,i.id,i.version,input),{code:'UNAVAILABLE'});assert.equal((await s.get(a,i.id)).version,i.version);assert.deepEqual((await s.aiHistory(a,i.id)).items,[]);
 }
});
test('independent review is permission gated and records acceptance without applying recommendations',async()=>{
 const {s,denied}=setup();let i=await create(s);i=await s.requestAi(a,i.id,i.version,input);const r=(await s.aiHistory(a,i.id)).items[0].recommendation;
 await assert.rejects(s.reviewAi(a,i.id,i.version,r.id,'ACCEPTED','Self'),{code:'FORBIDDEN'});denied.add('ai-read');await assert.rejects(s.aiHistory(reviewer,i.id),{code:'FORBIDDEN'});await assert.rejects(s.reviewAi(reviewer,i.id,i.version,r.id,'ACCEPTED','Review'),{code:'FORBIDDEN'});denied.clear();
 i=await s.reviewAi(reviewer,i.id,i.version,r.id,'ACCEPTED','Useful investigation guidance');assert.equal(i.severity,'MEDIUM');assert.equal(i.tasks.length,0);assert.equal((await s.aiHistory(a,i.id)).items[0].review?.decision,'ACCEPTED');await assert.rejects(s.reviewAi(reviewer,i.id,i.version,r.id,'REJECTED','Repeat'),{code:'INVALID'});
});
test('changed case invalidates acceptance; rejection preserves history',async()=>{
 const {s}=setup();let i=await create(s);i=await s.requestAi(a,i.id,i.version,input);const r=(await s.aiHistory(a,i.id)).items[0].recommendation;i=await s.comment(a,i.id,i.version,'New finding');assert.equal((await s.aiHistory(a,i.id)).items[0].stale,true);await assert.rejects(s.reviewAi(reviewer,i.id,i.version,r.id,'ACCEPTED','Stale'),{code:'INVALID'});await s.reviewAi(reviewer,i.id,i.version,r.id,'REJECTED','Changed facts');assert.equal((await s.aiHistory(a,i.id)).items[0].review?.decision,'REJECTED');
});
test('concurrent change and revoked permission prevent persisting model result',async()=>{
 let release!:()=>void;let started!:()=>void;const gate=new Promise<void>(r=>release=r),ready=new Promise<void>(r=>started=r);const {s}=setup(async r=>{started();await gate;return response(r)});let i=await create(s);const request=s.requestAi(a,i.id,i.version,input);await ready;i=await s.comment(a,i.id,i.version,'Concurrent change');release();await assert.rejects(request,{code:'CONFLICT'});assert.deepEqual((await s.aiHistory(a,i.id)).items,[]);
 const second=setup(async r=>{second.denied.add('ai-request');return response(r)});const j=await create(second.s);await assert.rejects(second.s.requestAi(a,j.id,j.version,input),{code:'FORBIDDEN'});
});
test('AI timeline anchors detect removed, modified recommendations and reviews',async()=>{
 const {s,repo}=setup();let i=await create(s);i=await s.requestAi(a,i.id,i.version,input);const r=(await s.aiHistory(a,i.id)).items[0].recommendation;i=await s.reviewAi(reviewer,i.id,i.version,r.id,'ACCEPTED','Review');const raw=(await repo.find(tenant,i.id))!;assert.ok(verifyAiHistory(raw));const changed=structuredClone(raw);changed.aiRecommendations![0].output.actions=[];assert.equal(verifyAiHistory(changed),false);const erased=structuredClone(raw);erased.aiReviews=[];assert.equal(verifyAiHistory(erased),false);raw.aiRecommendations=[];assert.equal(verifyAiHistory(raw),false);
});
test('HTTP exact requests, preconditions, separate history and no-store',async()=>{
 const {s}=setup();let i=await create(s);const handler=createIncidentHttpHandler(s,{authenticate:async t=>t==='reviewer'?reviewer:a});const url='https://ruby.test/api/v1/privacy/incidents/'+i.id;
 const post=(path:string,body:unknown,version:number,token='human')=>handler(new globalThis.Request(url+'/'+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','If-Match':'"'+version+'"'},body:JSON.stringify(body)}));
 assert.equal((await post('ai-request',{...input,raw:'patient name'},i.version)).status,422);assert.equal((await post('ai-request',input,99)).status,412);const res=await post('ai-request',input,i.version);assert.equal(res.status,200);i=await res.json();assert.equal(i.aiRecommendations,undefined);
 const h=await handler(new globalThis.Request(url+'/ai-history',{headers:{Authorization:'Bearer human'}}));assert.equal(h.status,200);assert.equal(h.headers.get('cache-control'),'no-store');const r=(await h.json()).items[0].recommendation;assert.equal((await post('ai-review',{recommendationId:r.id,decision:'ACCEPTED',reason:'Review'},i.version,'reviewer')).status,200);
});
