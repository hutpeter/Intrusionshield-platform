import {test} from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {IncidentService,MemoryIncidentRepository,defaultRiskPolicy,type Actor,type Action,type Incident,type IncidentRepository} from '../../src/privacy-incidents/index.js';
import {createIncidentHttpHandler} from '../../src/privacy-incidents/http-api.js';
const tenant=randomUUID(),a={tenantId:tenant,identityId:randomUUID()},b={tenantId:tenant,identityId:randomUUID()},officer={tenantId:tenant,identityId:randomUUID()},outside={tenantId:randomUUID(),identityId:randomUUID()},limited={tenantId:tenant,identityId:randomUUID()};
function setup(){
 let now='2026-12-20T10:00:00Z';const denied=new Set<string>(),reportDenied=new Set<string>();const repo=new MemoryIncidentRepository();
 const auth={allowed:async(actor:Actor,action:Action,r:{incidentId?:string})=>!(actor.identityId===limited.identityId&&['analytics','work-queue','breach-register','root-cause'].includes(action))&&!(r.incidentId&&((action==='read'&&denied.has(r.incidentId))||(['analytics','work-queue','breach-register'].includes(action)&&reportDenied.has(r.incidentId))))};
 const compliance={evaluate:async()=>[{framework:'Synthetic',ruleVersion:'1',recipient:'Test',deadline:'2026-12-21T12:00:00Z',basis:'Test only'}]};
 const s=new IncidentService(repo,auth,compliance,()=>new Date(now),defaultRiskPolicy,{eligible:async()=>true});
 return {s,repo,auth,compliance,denied,reportDenied,now:(t:string)=>{now=t}};
}
const input={title:'Synthetic title',description:'Confidential narrative must not appear',category:'PRIVACY' as const,discoveryAt:'2026-12-20T09:00:00Z',severity:'HIGH'};
async function triage(s:IncidentService,actor=a,persons:number|null=12){let i=await s.create(actor,input);i=await s.transition(actor,i.id,i.version,'TRIAGE','Synthetic');i=await s.classify(actor,i.id,i.version,{breach:'CONFIRMED',persons,dataCategories:['Synthetic'],systems:['Test']});return i}
async function decision(s:IncidentService,persons:number|null=12,rrosh:"YES"|"NO"="YES"){let i=await triage(s,a,persons);for(const stage of ['CONTAINMENT','INVESTIGATION','ASSESSMENT'] as const)i=await s.transition(a,i.id,i.version,stage,'Synthetic');i=await s.assess(a,i.id,i.version,{sensitivity:4,misuse:4,harm:4,containment:3,rationale:'Sensitive rationale'});i=await s.transition(a,i.id,i.version,'DECISION','Synthetic');return s.decide(officer,i.id,i.version,rrosh,'Human determination')}
test('analytics excludes foreign, case-read denied and report-action denied cases with minimized output',async()=>{
 const {s,denied,reportDenied}=setup();const one=await triage(s);const hidden=await triage(s),hiddenAction=await triage(s);denied.add(hidden.id);reportDenied.add(hiddenAction.id);await triage(s,outside);
 const r=await s.analytics(a);assert.equal(r.totals.incidents,1);assert.equal(r.totals.confirmedBreaches,1);assert.equal(r.totals.knownAffectedSum,12);assert.equal(r.bySeverity.HIGH,1);
 assert.equal(JSON.stringify(r).includes(one.id),false);assert.equal(JSON.stringify(r).includes(input.description),false);
 assert.equal((await s.analytics(outside)).totals.incidents,1);
 await assert.rejects(s.analytics(limited),{code:'FORBIDDEN'});
 assert.equal((await s.breachRegister(a)).total,1);assert.equal((await s.workQueue(a)).total,1);
});
test('confirmed breach register includes non-reportable and unknown affected count; suspects excluded; deterministic pagination',async()=>{
 const {s,now}=setup();let one=await decision(s,0,'NO');one=await s.obligation(officer,one.id,one.version,one.obligations[0].id,'NOT_REQUIRED','Synthetic non-reportable');let two=await triage(s,a,null);await s.create(a,input);
 now('2026-12-22T10:00:00Z');
 const a1=await s.breachRegister(a,{},0,1),a2=await s.breachRegister(a,{},a1.nextOffset!,1);assert.equal(a1.total,2);assert.equal(a2.nextOffset,null);assert.equal(new Set([a1.items[0].id,a2.items[0].id]).size,2);
 assert.deepEqual(new Set([a1.items[0].persons,a2.items[0].persons]),new Set([0,null]));
 const r=await s.analytics(a);assert.equal(r.totals.knownAffectedCases,1);assert.equal(r.totals.unknownAffectedCases,1);assert.equal(r.totals.knownAffectedSum,0);assert.equal(r.byDecision.NO,1);assert.equal(r.byDecision.UNDETERMINED,2);
});
test('cohort date boundaries, category/severity/stage and assigned-to-me filters',async()=>{
 const {s,now}=setup();const one=await triage(s);now('2026-12-21T00:00:00Z');const two=await s.create(b,{...input,category:'SECURITY',severity:'LOW'});await s.assign(officer,two.id,two.version,{ownerId:b.identityId,investigatorIds:[a.identityId],reason:'Assigned'});
 assert.equal((await s.analytics(a,{from:'2026-12-20T00:00:00Z',to:'2026-12-21T00:00:00Z'})).totals.incidents,1);
 assert.equal((await s.analytics(a,{from:'2026-12-21T00:00:00Z',category:'SECURITY',severity:'LOW',stage:'REPORTED',mine:true})).totals.incidents,1);
 assert.equal((await s.analytics(b,{mine:true})).totals.incidents,1);
 await assert.rejects(s.analytics(a,{from:'2026-12-21T00:00:00Z',to:'2026-12-20T00:00:00Z'}),{code:'INVALID'});
 await assert.rejects(s.analytics(a,{tenantId:outside.tenantId} as never),{code:'INVALID'});
});
test('queue puts overdue first, includes task and triage reasons, and reports deadlines distinctly',async()=>{
 const {s,now}=setup();let overdue=await decision(s);overdue=await s.addTask(a,overdue.id,overdue.version,'Confidential task title');const triageCase=await s.create(a,{...input,severity:'CRITICAL'});
 now('2026-12-22T10:00:00Z');const q=await s.workQueue(a);assert.equal(q.items[0].id,overdue.id);assert.ok(q.items[0].causes.includes('OVERDUE'));assert.ok(q.items[0].causes.includes('OPEN_TASKS'));assert.ok(q.items[1].causes.includes('TRIAGE_REQUIRED'));assert.equal(q.items[1].id,triageCase.id);
 assert.equal(JSON.stringify(q).includes('Confidential task title'),false);const r=await s.analytics(a);assert.equal(r.byDeadline.OVERDUE,1);assert.equal(r.correctiveTasks.open,1);
});
test('notification compliance counts only governed notice obligations and known actual delivery timing',async()=>{
 const {s,repo,auth,compliance}=setup();const i=await decision(s);const raw=(await repo.find(tenant,i.id))!;
 const o=raw.obligations[0];o.rule={key:'SYNTHETIC',jurisdiction:'TEST',source:'Test',clock:'DISCOVERY',clockStatus:'KNOWN',clockAt:'2026-12-20T09:00:00Z',elapsedMinutes:1620,warningMinutes:60,policyDigest:'a'.repeat(64),fulfillment:'NOTICE'};
 // Synthetic persisted fixture; a live governed notice must be fulfilled by verified receipt, not direct mutation.
 o.status='DONE';o.completedAt='2026-12-21T13:00:00Z';
 raw.obligations.push({...o,id:randomUUID(),deadline:null,rule:{...o.rule,clock:'NO_FIXED',clockStatus:'NO_FIXED',clockAt:null,elapsedMinutes:null},completedAt:'2026-12-21T13:00:00Z'});
 raw.obligations.push({...o,id:randomUUID(),status:'APPROVED'});raw.obligations.push({...o,id:randomUUID(),rule:undefined,status:'DONE'});const fixture=new MemoryIncidentRepository();await fixture.insert(raw);const reportSvc=new IncidentService(fixture,auth,compliance,()=>new Date('2026-12-22T10:00:00Z'));
 const r=await reportSvc.analytics(a);assert.equal(r.notification.completedLate,1);assert.equal(r.notification.completedUnknownTiming,1);assert.equal(r.notification.approvedOpen,1);assert.equal(r.obligationStatus.DONE,3);assert.equal((await reportSvc.breachRegister(a)).items[0].notificationDecision,'REQUIRED');
});
test('structured root cause history is cycle-aware; response metrics use stage event timestamps and denominators',async()=>{
 const {s,now}=setup();let i=await s.create(a,input);now('2026-12-20T11:00:00Z');i=await s.transition(a,i.id,i.version,'TRIAGE','Review');i=await s.classify(a,i.id,i.version,{breach:'CONFIRMED',persons:8,dataCategories:[],systems:[]});
 now('2026-12-20T12:00:00Z');i=await s.transition(a,i.id,i.version,'CONTAINMENT','Review');i=await s.transition(a,i.id,i.version,'INVESTIGATION','Review');i=await s.categorizeRootCause(a,i.id,i.version,'PROCESS_FAILURE','Sensitive cause description');
 let r=await s.analytics(a);assert.equal(r.byRootCause.PROCESS_FAILURE,1);assert.deepEqual(r.response.firstTriage,{samples:1,meanHours:1});assert.deepEqual(r.response.firstContainmentStart,{samples:1,meanHours:2});assert.equal(r.response.latestClosure.meanHours,null);assert.equal(JSON.stringify(r).includes('Sensitive cause description'),false);
 i=await s.transition(a,i.id,i.version,'ASSESSMENT','Review');i=await s.reassess(officer,i.id,i.version,'New review');r=await s.analytics(a);assert.equal(r.byRootCause.UNKNOWN,1);assert.equal(r.totals.reopenedOrReassessed,1);assert.equal(i.rootCauseClassifications?.length,1);
});
test('bounded paging through all authorized pages, rejects duplicate scope and excessive scan instead of partial totals',async()=>{
 const {s,repo,auth,compliance}=setup();const source=await s.create(a,input);let pageCalls=0;
 const fake:IncidentRepository={find:repo.find.bind(repo),list:async()=>{throw Error('Full list forbidden')},insert:repo.insert.bind(repo),replace:repo.replace.bind(repo),page:async(t,cursor,n)=>{pageCalls++;return Array.from({length:100},(_,k)=>({...source,id:String((pageCalls-1)*100+k).padStart(8,'0')}))}};
 const large=new IncidentService(fake,auth,compliance);await assert.rejects(large.analytics(a),{code:'UNAVAILABLE'});assert.equal(pageCalls,51);
 fake.page=async()=>[source,source];await assert.rejects(large.analytics(a),{code:'INTEGRITY'});
 fake.page=async()=>[{...source,tenantId:outside.tenantId}];await assert.rejects(large.analytics(a),{code:'INTEGRITY'});
});
test('HTTP analytics and queue enforce exact query, access, no-store and root cause version checks',async()=>{
 const {s}=setup();let i=await triage(s);i=await s.transition(a,i.id,i.version,'CONTAINMENT','Review');i=await s.transition(a,i.id,i.version,'INVESTIGATION','Review');
 const h=createIncidentHttpHandler(s,{authenticate:async t=>t==='limited'?limited:a});const base='https://ruby.test/api/v1/privacy/incidents';
 const get=(path:string,t='human')=>h(new Request(base+path,{headers:{Authorization:'Bearer '+t}}));
 assert.equal((await get('/analytics?tenantId='+tenant)).status,422);assert.equal((await get('/analytics?mine=true&mine=false')).status,422);assert.equal((await get('/analytics?limit=5')).status,422);assert.equal((await get('/work-queue?limit=0')).status,422);assert.equal((await get('/breach-register','limited')).status,403);
 const r=await get('/analytics?category=PRIVACY');assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
 const post=(v:number)=>h(new Request(base+'/'+i.id+'/root-cause',{method:'POST',headers:{Authorization:'Bearer human','Content-Type':'application/json','If-Match':'"'+v+'"'},body:JSON.stringify({category:'HUMAN_ERROR',reason:'Synthetic'})}));
 assert.equal((await post(i.version-1)).status,412);assert.equal((await post(i.version)).status,200);
});
