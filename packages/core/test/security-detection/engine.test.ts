import {test} from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {SecurityDetectionEngine,MemorySecurityRepository,verifySecurityState,type SecurityActor,type SecurityAction,type SecurityEvent,type SecurityRule,type SecurityState} from '../../src/security-detection/engine.js';
import {SecurityPrivacyDetectionBridge} from '../../src/security-detection/privacy-bridge.js';
import {SqlSecurityRepository} from '../../src/security-detection/sql-repository.js';
import {createSecurityDetectionHttpHandler} from '../../src/security-detection/http-api.js';
import {IncidentService,MemoryIncidentRepository,defaultRiskPolicy} from '../../src/privacy-incidents/index.js';
import type {SqlParameter} from '../../src/database/SqlParameter.js';
const tenant=randomUUID(),author={tenantId:tenant,identityId:randomUUID()},reviewer={tenantId:tenant,identityId:randomUUID()},machine={tenantId:tenant,identityId:randomUUID()},foreign={tenantId:randomUUID(),identityId:randomUUID()},subject=randomUUID(),connector=randomUUID();
const defaultAt='2026-12-22T10:00:00Z';
const event=(over:Partial<SecurityEvent>={}):SecurityEvent=>({tenantId:tenant,connectorId:connector,eventId:randomUUID(),source:'ATHENA',kind:'SENSITIVE_ACCESS',observedAt:defaultAt,subjectId:subject,resourceId:null,quantity:20,sensitivity:'RESTRICTED',...over});
const rule=(over:Partial<SecurityRule>={}):SecurityRule=>({name:'Sensitive access monitoring',kind:'SENSITIVE_ACCESS',sources:['ATHENA'],minimumSensitivity:'HIGH',scope:'SUBJECT',condition:{mode:'MATCH'},severity:'HIGH',correlation:{key:'data-access',scope:'SUBJECT',windowMinutes:60},privacySignal:'POTENTIAL_UNAUTHORIZED_ACCESS',...over});
function setup(repo=new MemorySecurityRepository()){
 let at=defaultAt;const events=new Map<string,unknown>(),denied=new Set<SecurityAction>(),hidden=new Set<string>();let calls=0;
 const auth={allowed:async(a:SecurityActor,action:SecurityAction,r:{alertId?:string})=>a.tenantId===tenant&&!denied.has(action)&&!(r.alertId&&hidden.has(r.alertId))};
 const engine=new SecurityDetectionEngine(repo,auth,{resolve:async(_a,ref)=>{calls++;return events.get(ref)??null}},()=>new Date(at));
 const add=(raw:unknown)=>{const ref=randomUUID();events.set(ref,raw);return ref};
 const approve=async(r=rule())=>{const d=await engine.draft(author,r);return engine.approve(reviewer,d.id,d.version)};
 return {engine,repo,events,add,approve,denied,hidden,auth,calls:()=>calls,at:(v:string)=>{at=v}};
}
test('draft is inactive, independent approval activates and exact replay is idempotent',async()=>{
 const {engine,repo,add}=setup();const r=await engine.draft(author,rule());assert.equal((await engine.ingest(machine,add(event()))).alertCount,0);
 await assert.rejects(engine.approve(author,r.id,r.version),{code:'FORBIDDEN'});await engine.approve(reviewer,r.id,r.version);
 const e=event(),ref=add(e);assert.deepEqual(await engine.ingest(machine,ref),{outcome:'ACCEPTED',alertCount:1});assert.deepEqual(await engine.ingest(machine,ref),{outcome:'DUPLICATE',alertCount:1});
 assert.equal((await engine.alerts(reviewer)).total,1);assert.ok(verifySecurityState((await repo.load(tenant))!));
 await assert.rejects(engine.ingest(machine,add({...e,quantity:200})),{code:'CONFLICT'});
});
test('threshold aggregation is per subject, missing quantity is unknown, and one alert per bucket',async()=>{
 const {engine,approve,add,at}=setup();await approve(rule({condition:{mode:'THRESHOLD',metric:'QUANTITY',minimum:100,windowMinutes:60}}));
 assert.equal((await engine.ingest(machine,add(event({quantity:60})))).alertCount,0);
 assert.equal((await engine.ingest(machine,add(event({quantity:80,subjectId:randomUUID()})))).alertCount,0);
 assert.equal((await engine.ingest(machine,add(event({quantity:45})))).alertCount,1);
 assert.equal((await engine.ingest(machine,add(event({quantity:999})))).alertCount,0);
 at('2026-12-22T11:00:00Z');assert.equal((await engine.ingest(machine,add(event({quantity:null})))).alertCount,0);
 assert.equal((await engine.ingest(machine,add(event({quantity:150})))).alertCount,0);
 assert.equal((await engine.alerts(reviewer)).total,1);
});
test('baseline uses completed observed buckets and flags current volume above prior mean',async()=>{
 const {engine,approve,add,at}=setup();await approve(rule({condition:{mode:'BASELINE',metric:'QUANTITY',windowMinutes:60,historyWindows:3,ratio:5,minimum:100}}));
 for(let hour=10;hour<13;hour++){const time='2026-12-22T'+hour+':00:00Z';at(time);assert.equal((await engine.ingest(machine,add(event({observedAt:time,quantity:20})))).alertCount,0)}
 const now='2026-12-22T13:00:00Z';at(now);assert.equal((await engine.ingest(machine,add(event({observedAt:now,quantity:1200})))).alertCount,1);
 const {alert}= (await engine.alerts(reviewer)).items[0];assert.equal(alert.baseline,20);assert.equal(alert.metricValue,1200);
});
test('baseline missing history, zero denominator and no subject never raise fabricated alert',async()=>{
 const {engine,approve,add,at}=setup();await approve(rule({condition:{mode:'BASELINE',metric:'QUANTITY',windowMinutes:60,historyWindows:3,ratio:2,minimum:10}}));
 for(let hour=10;hour<13;hour++){const time='2026-12-22T'+hour+':00:00Z';at(time);await engine.ingest(machine,add(event({observedAt:time,quantity:0})))}
 at('2026-12-22T13:00:00Z');assert.equal((await engine.ingest(machine,add(event({quantity:1000})))).alertCount,0);assert.equal((await engine.ingest(machine,add(event({subjectId:null,quantity:1000})))).alertCount,0);
});
test('rule revisions and retirement do not silently reactivate earlier approved rules',async()=>{
 const {engine,approve,add}=setup();const first=await approve();const draft=await engine.draft(author,rule({severity:'CRITICAL'}),first.id);
 assert.equal((await engine.ingest(machine,add(event()))).alertCount,1);assert.equal((await engine.alerts(reviewer)).items[0].alert.severity,'HIGH');
 await engine.approve(reviewer,draft.id,draft.version);await engine.ingest(machine,add(event()));assert.equal((await engine.alerts(reviewer)).items[0].alert.severity,'CRITICAL');
 await engine.retire(reviewer,first.id,'Policy retired');assert.equal((await engine.ingest(machine,add(event()))).alertCount,0);
});
test('strict rule schema rejects arbitrary executable output, unsupported and unbounded settings',async()=>{
 const {engine}=setup();
 for(const r of [{...rule(),script:'run'},{...rule(),condition:{mode:'THRESHOLD',metric:'COUNT',minimum:0,windowMinutes:1}},{...rule(),correlation:{key:'raw personal name',scope:'SUBJECT',windowMinutes:60}},{...rule(),sources:['OTHER']}])await assert.rejects(engine.draft(author,r),{code:'INVALID'});
});
test('tenant, action, source provenance and exact metadata fail closed before alert creation',async()=>{
 const {engine,add,denied,calls}=setup();const ref=add(event());denied.add('ingest');await assert.rejects(engine.ingest(machine,ref),{code:'FORBIDDEN'});assert.equal(calls(),0);denied.clear();
 await assert.rejects(engine.ingest(foreign,ref),{code:'FORBIDDEN'});await assert.rejects(engine.ingest(machine,randomUUID()),{code:'NOT_FOUND'});
 for(const x of [event({tenantId:foreign.tenantId}),{...event(),raw:'private document'},event({observedAt:'2027-01-01T00:00:00Z'})])await assert.rejects(engine.ingest(machine,add(x)),{code:'UNAVAILABLE'});
 await assert.rejects(engine.ingest(machine,add(event({observedAt:'2026-12-20T10:00:00Z'}))),{code:'INVALID'});
});
test('simulation is isolated, requires permission, returns deterministic alerts and no persisted state',async()=>{
 const {engine,repo,denied}=setup();const events=[event(),event()];
 const result=await engine.simulate(author,rule(),events);assert.equal(result.alerts.length,2);assert.deepEqual(await engine.simulate(author,rule(),events),result);assert.equal(await repo.load(tenant),undefined);
 denied.add('simulate');await assert.rejects(engine.simulate(author,rule(),events),{code:'FORBIDDEN'});
});
test('concurrent replay converges with one alert and audit state tampering is detected',async()=>{
 const {engine,approve,repo,add}=setup();await approve();const ref=add(event());const replies=await Promise.all([engine.ingest(machine,ref),engine.ingest(machine,ref),engine.ingest(machine,ref)]);assert.equal(replies.filter(x=>x.outcome==='ACCEPTED').length,1);assert.equal((await engine.alerts(reviewer)).total,1);
 const s=(await repo.load(tenant))!;s.alerts[0].severity='LOW';assert.equal(verifySecurityState(s),false);
});
test('restricted alert visibility, independent review and false-positive forwarding suppression',async()=>{
 const {engine,approve,add,hidden}=setup();await approve();await engine.ingest(machine,add(event()));const id=(await engine.alerts(reviewer)).items[0].alert.id;
 hidden.add(id);assert.equal((await engine.alerts(reviewer)).total,0);await assert.rejects(engine.privacyAlert(machine,id),{code:'FORBIDDEN'});hidden.clear();
 await assert.rejects(engine.review(machine,id,'FALSE_POSITIVE','Self'),{code:'FORBIDDEN'});await engine.review(reviewer,id,'FALSE_POSITIVE','Approved operation');assert.equal(await engine.privacyAlert(machine,id),null);
 await assert.rejects(engine.review(reviewer,id,'ACKNOWLEDGED','Repeat'),{code:'INVALID'});
});
test('privacy bridge correlates distinct approved source rules into one suspected case',async()=>{
 const {engine,approve,add}=setup();await approve();await approve(rule({name:'External disclosure',kind:'EXTERNAL_DISCLOSURE',sources:['EMAIL_SECURITY'],privacySignal:'POTENTIAL_DISCLOSURE'}));
 await engine.ingest(machine,add(event()));await engine.ingest(machine,add(event({kind:'EXTERNAL_DISCLOSURE',source:'EMAIL_SECURITY',connectorId:randomUUID()})));
 const alerts=(await engine.alerts(reviewer)).items.map(x=>x.alert);assert.equal(alerts.length,2);assert.equal(alerts[0].groupId,alerts[1].groupId);
 const bridge=new SecurityPrivacyDetectionBridge(engine,{resolve:async()=>({ownerId:reviewer.identityId})});
 const privacy=new IncidentService(new MemoryIncidentRepository(),{allowed:async()=>true},{evaluate:async()=>[]},()=>new Date(defaultAt),defaultRiskPolicy,{eligible:async()=>true},undefined,undefined,undefined,bridge);
 const first=await privacy.ingestDetection(machine,alerts[0].id),second=await privacy.ingestDetection(machine,alerts[1].id);assert.equal(first.outcome,'CREATED');assert.equal(second.outcome,'CORRELATED');assert.equal(first.incidentId,second.incidentId);
 assert.equal((await privacy.ingestDetection(machine,alerts[0].id)).outcome,'DUPLICATE');const incident=await privacy.get(reviewer,first.incidentId);assert.equal(incident.breach,'SUSPECTED');assert.equal(incident.ownerId,reviewer.identityId);assert.equal((await privacy.detectionHistory(reviewer,incident.id)).items.length,2);
});
test('SQL repository parameterizes optimistic writes and rejects persisted audit mismatch',async()=>{
 let stored:SecurityState|undefined,bad=false;const calls:{sql:string;params:SqlParameter[]}[]=[];const db={query:async<T>(sql:string,params:SqlParameter[]=[])=>{calls.push({sql,params});let rows:unknown[]=[];if(sql.includes('PutState')){const p=Object.fromEntries(params.map(x=>[x.name,x.value]));if((stored?.version??0)!==p.version)rows=[{Applied:false}];else{stored=JSON.parse(String(p.snapshot));rows=[{Applied:true}]}}else if(stored)rows=[{Version:stored.version,Snapshot:JSON.stringify(stored),HeadHash:stored.audit.at(-1)?.hash,AuditMatches:!bad}];return {rows:rows as T[],rowCount:rows.length}}};
 const repo=new SqlSecurityRepository(db),engine=new SecurityDetectionEngine(repo,{allowed:async()=>true},{resolve:async()=>null},()=>new Date(defaultAt));await engine.draft(author,rule());assert.equal((await repo.load(tenant))?.version,1);assert.equal(calls.some(x=>x.sql.includes(tenant)),false);bad=true;await assert.rejects(repo.load(tenant),{code:'INTEGRITY'});
});
test('authenticated HTTP boundary accepts only opaque refs; isolated rules, alerts and audit',async()=>{
 const {engine,add}=setup();const h=createSecurityDetectionHttpHandler(engine,{authenticate:async t=>t==='reviewer'?reviewer:t==='machine'?machine:t==='author'?author:null});const root='https://ruby.test/api/v1/security/detection';
 const post=(path:string,b:unknown,t='author')=>h(new Request(root+path,{method:'POST',headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},body:JSON.stringify(b)}));
 assert.equal((await h(new Request(root+'/alerts'))).status,401);const draft=await post('/rules',{definition:rule()});assert.equal(draft.status,201);const r=await draft.json();assert.equal((await post('/rules/'+r.id+'/approve',{version:r.version},'reviewer')).status,200);
 const ref=add(event());assert.equal((await post('/events',{eventRef:ref,tenantId:tenant},'machine')).status,422);assert.equal((await post('/events',{eventRef:ref},'machine')).status,200);
 const alerts=await h(new Request(root+'/alerts',{headers:{Authorization:'Bearer reviewer'}}));assert.equal(alerts.headers.get('cache-control'),'no-store');assert.equal((await alerts.json()).total,1);
});
test('Ruby access composes verified identity, active tenant membership, licensing and ABAC',async()=>{
 const {RubySecurityDetectionAccess}=await import('../../src/security-detection/ruby-access.js');let active=true,entitled=true,rbac=true,abac=true;
 const access=new RubySecurityDetectionAccess({verify:async()=>author},{membership:async(t,id)=>({tenantId:t,identityId:id,active,roles:[],attributes:{}})},{entitled:async(_t,cap)=>entitled&&cap==='core.security-detection'},{authorize:async r=>({allowed:rbac&&r.resource==='security.detection'})},{allowed:async()=>abac});
 assert.deepEqual(await access.authenticate('verified'),author);assert.equal(await access.allowed(author,'rule-draft',{tenantId:tenant}),true);
 active=false;assert.equal(await access.authenticate('verified'),null);assert.equal(await access.allowed(author,'rule-draft',{tenantId:tenant}),false);active=true;
 entitled=false;assert.equal(await access.allowed(author,'rule-draft',{tenantId:tenant}),false);entitled=true;rbac=false;assert.equal(await access.allowed(author,'rule-draft',{tenantId:tenant}),false);rbac=true;abac=false;assert.equal(await access.allowed(author,'rule-draft',{tenantId:tenant}),false);
 assert.equal(await access.allowed(author,'rule-draft',{tenantId:foreign.tenantId}),false);
});
