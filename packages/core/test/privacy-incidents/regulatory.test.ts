import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {IncidentService,MemoryIncidentRepository,verifyTimeline,deadlineState,type Actor,type Action,type Incident} from '../../src/privacy-incidents/index.js';
import {VersionedRegulatoryEngine,type RegulatoryPack} from '../../src/privacy-incidents/regulatory.js';
import {createIncidentHttpHandler} from '../../src/privacy-incidents/http-api.js';
const tenant=randomUUID(),a={tenantId:tenant,identityId:randomUUID()},officer={tenantId:tenant,identityId:randomUUID()},outsider={tenantId:randomUUID(),identityId:randomUUID()};
const discovery='2026-12-20T10:00:00.000Z',awareness='2026-12-20T12:00:00.000Z';
const input={title:'Synthetic incident',description:'Synthetic example',category:'PRIVACY' as const,discoveryAt:discovery,severity:'HIGH'};
const pack:RegulatoryPack={tenantId:tenant,framework:'Synthetic framework A',jurisdiction:'TEST-A',version:'1.0',status:'APPROVED',effectiveFrom:'2026-01-01T00:00:00Z',effectiveUntil:null,reviewedBy:officer.identityId,reviewedAt:'2026-01-01T00:00:00Z',rules:[
 {id:'regulator',recipient:'Synthetic regulator',basis:'Test elapsed time only',source:'Internal test fixture — not a legal rule',clock:'AWARENESS',elapsedMinutes:4320,warningMinutes:1440},
 {id:'record',recipient:'Synthetic records',basis:'Test non-fixed interval only',source:'Internal test fixture — not a legal rule',clock:'NO_FIXED',elapsedMinutes:null,warningMinutes:0}
]};
const context={awarenessAt:awareness,occurrenceAt:null,jurisdictions:['TEST-A'],organizationRole:'CONTROLLER',reason:'Synthetic facts'};
const auth={allowed:async(actor:Actor,action:Action)=>!['approve','regulatory-context','regulatory-evaluate','deadline-escalate','close','reassess'].includes(action)||actor.identityId===officer.identityId};
function setup(){
 let now=new Date('2026-12-21T12:00:00Z'),packs:RegulatoryPack[]=[pack];
 const engine=new VersionedRegulatoryEngine({candidates:async(t)=>t===tenant?packs:[]},()=>now);
 const s=new IncidentService(new MemoryIncidentRepository(),auth,engine,()=>now);
 return {s,engine,packs:(p:RegulatoryPack[])=>{packs=p},now:(at:string)=>{now=new Date(at)}};
}
test('approved pack preview starts clocks before assessment; unknown clock never substituted with intake',async()=>{
 const {s}=setup();let i=await s.create(a,input);
 await assert.rejects(s.prepareRegulatory(a,i.id,i.version),{code:'FORBIDDEN'});
 i=await s.prepareRegulatory(officer,i.id,i.version);assert.equal(i.stage,'REPORTED');assert.equal(i.obligations.length,2);
 assert.equal(i.obligations[0].deadline,null);assert.equal(i.obligations[0].rule?.clockStatus,'MISSING');
 assert.equal(i.obligations[1].rule?.clockStatus,'NO_FIXED');assert.equal(i.obligations[0].status,'PENDING');
 const first=i.obligations.map(o=>o.id);
 i=await s.regulatoryContext(officer,i.id,i.version,context);
 assert.equal(i.obligations[0].deadline,'2026-12-23T12:00:00.000Z');assert.equal(i.obligations[0].deadlineHistory?.[0].previousDeadline,null);
 i=await s.prepareRegulatory(officer,i.id,i.version);assert.deepEqual(i.obligations.map(o=>o.id),first);
 assert.ok(verifyTimeline(i.timeline));
});
test('multiple approved jurisdiction packs preserve independent rule keys and human pending states',async()=>{
 const {s,packs}=setup();packs([pack,{...pack,framework:'Synthetic framework B',jurisdiction:'TEST-B',rules:[{...pack.rules[0],clock:'DISCOVERY',elapsedMinutes:2880}]}]);
 let i=await s.create(a,input);i=await s.prepareRegulatory(officer,i.id,i.version);
 assert.equal(i.obligations.length,3);assert.equal(i.obligations[2].deadline,'2026-12-22T10:00:00.000Z');
 assert.equal(new Set(i.obligations.map(o=>o.rule?.key)).size,3);assert.ok(i.obligations.every(o=>o.status==='PENDING'));
});
test('catalog rejects unapproved, expired, cross-tenant, duplicate and invalid clock rule packs atomically',async()=>{
 const {s,packs}=setup();const i=await s.create(a,input);
 for(const bad of [[{...pack,status:'DRAFT'}],[{...pack,effectiveUntil:'2026-01-02T00:00:00Z'}],[{...pack,tenantId:outsider.tenantId}],[pack,pack],[{...pack,rules:[{...pack.rules[0],elapsedMinutes:-1}]}],[]] as RegulatoryPack[][]){
  packs(bad);await assert.rejects(s.prepareRegulatory(officer,i.id,i.version),{code:'UNAVAILABLE'});
  assert.equal((await s.get(a,i.id)).version,1);
 }
});
test('early obligations attach to formal determination without duplication or deadline loss',async()=>{
 const {s}=setup();let i=await s.create(a,input);
 i=await s.regulatoryContext(officer,i.id,i.version,context);i=await s.prepareRegulatory(officer,i.id,i.version);
 const identities=i.obligations.map(o=>o.id);
 i=await s.transition(a,i.id,i.version,'TRIAGE','Review');
 i=await s.classify(a,i.id,i.version,{breach:'CONFIRMED',persons:25,dataCategories:['Synthetic'],systems:['Test']});
 for(const stage of ['CONTAINMENT','INVESTIGATION','ASSESSMENT'] as const)i=await s.transition(a,i.id,i.version,stage,'Review');
 i=await s.assess(a,i.id,i.version,{sensitivity:4,misuse:4,harm:4,containment:3,rationale:'Synthetic'});
 i=await s.transition(a,i.id,i.version,'DECISION','Review');
 i=await s.decide(officer,i.id,i.version,'YES','Human determination');
 assert.deepEqual(i.obligations.map(o=>o.id),identities);assert.ok(i.obligations.every(o=>o.assessmentId===i.assessments[0].id));
 assert.equal(i.obligations[0].deadline,'2026-12-23T12:00:00.000Z');
});
test('later clock correction never relaxes deadline; earlier clock tightens with retained audit history',async()=>{
 const {s}=setup();let i=await s.create(a,input);i=await s.regulatoryContext(officer,i.id,i.version,context);i=await s.prepareRegulatory(officer,i.id,i.version);
 i=await s.regulatoryContext(officer,i.id,i.version,{...context,awarenessAt:'2026-12-21T10:00:00.000Z'});
 assert.equal(i.obligations[0].deadline,'2026-12-23T12:00:00.000Z');
 i=await s.regulatoryContext(officer,i.id,i.version,{...context,awarenessAt:'2026-12-20T09:00:00.000Z'});
 assert.equal(i.obligations[0].deadline,'2026-12-23T09:00:00.000Z');assert.equal(i.obligations[0].deadlineHistory?.at(-1)?.previousDeadline,'2026-12-23T12:00:00.000Z');
});
test('deadline escalation records each state once and escalates overdue independently',async()=>{
 const {s,now}=setup();let i=await s.create(a,input);i=await s.prepareRegulatory(officer,i.id,i.version);
 i=await s.escalateDeadlines(officer,i.id,i.version);assert.equal(i.deadlineEscalations?.length,2);
 let same=await s.escalateDeadlines(officer,i.id,i.version);assert.equal(same.version,i.version);
 i=await s.regulatoryContext(officer,i.id,i.version,context);
 now('2026-12-22T15:00:00Z');i=await s.escalateDeadlines(officer,i.id,i.version);assert.equal(i.deadlineEscalations?.at(-1)?.state,'DUE_SOON');
 now('2026-12-23T12:00:00Z');i=await s.escalateDeadlines(officer,i.id,i.version);assert.equal(i.deadlineEscalations?.at(-1)?.state,'OVERDUE');
 i=await s.obligation(officer,i.id,i.version,i.obligations[0].id,'APPROVE','Synthetic');
 now('2026-12-23T13:00:00Z');i=await s.obligation(officer,i.id,i.version,i.obligations[0].id,'DONE','Synthetic receipt');
 assert.equal(deadlineState(i.obligations[0],new Date()),'RESOLVED_LATE');
 assert.equal((await s.deadlines(a,i.id)).items[0].state,'RESOLVED_LATE');
 assert.equal((await s.escalateDeadlines(officer,i.id,i.version)).version,i.version);
});
test('changed rule content with same version fails closed',async()=>{
 const {s,packs}=setup();let i=await s.create(a,input);i=await s.prepareRegulatory(officer,i.id,i.version);
 packs([{...pack,rules:[{...pack.rules[0],elapsedMinutes:5},pack.rules[1]]}]);
 await assert.rejects(s.prepareRegulatory(officer,i.id,i.version),{code:'INVALID'});
 assert.equal((await s.get(a,i.id)).version,i.version);
});
test('HTTP regulatory actions require authenticated scope, exact fields, and optimistic version',async()=>{
 const {s}=setup();const i=await s.create(a,input),root='https://ruby.test/api/v1/privacy/incidents/'+i.id;
 const h=createIncidentHttpHandler(s,{authenticate:async t=>t==='officer'?officer:t==='outsider'?outsider:a});
 const post=(cmd:string,b:unknown,token:string,v:number)=>h(new Request(root+'/'+cmd,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','If-Match':'"'+v+'"'},body:JSON.stringify(b)}));
 assert.equal((await post('regulatory-context',{...context,tenantId:tenant},'officer',1)).status,422);
 assert.equal((await post('regulatory-evaluate',{},'investigator',1)).status,403);
 let r=await post('regulatory-context',context,'officer',1);assert.equal(r.status,200);
 assert.equal((await post('regulatory-evaluate',{},'officer',1)).status,412);
 r=await post('regulatory-evaluate',{},'officer',2);assert.equal(r.status,200);
 assert.equal((await h(new Request(root+'/deadlines',{headers:{Authorization:'Bearer outsider'}}))).status,404);
 assert.equal((await h(new Request(root+'/deadlines',{headers:{Authorization:'Bearer investigator'}}))).status,200);
});
