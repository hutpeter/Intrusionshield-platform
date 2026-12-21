import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {IncidentService,MemoryIncidentRepository,verifyTimeline,defaultRiskPolicy,type Incident,type Action,type Actor} from '../../src/privacy-incidents/index.js';
import {RubyIncidentAccess,PRIVACY_CAPABILITY,PRIVACY_RESOURCE,type ActiveMembership} from '../../src/privacy-incidents/ruby-access.js';
import {createIncidentHttpHandler} from '../../src/privacy-incidents/http-api.js';
const tenant=randomUUID(),foreignTenant=randomUUID();
const a={tenantId:tenant,identityId:randomUUID()},officer={tenantId:tenant,identityId:randomUUID()},investigator={tenantId:tenant,identityId:randomUUID()},foreign={tenantId:foreignTenant,identityId:randomUUID()};
const clock=()=>new Date('2026-12-21T12:00:00Z');
const input={title:'Synthetic disclosure',description:'Synthetic data only',category:'PRIVACY' as const,discoveryAt:'2026-12-21T11:00:00Z',severity:'HIGH'};
const risk={sensitivity:4,misuse:3,harm:4,containment:2,rationale:'Evidence and unknowns recorded'};
const compliance={evaluate:async(i:Readonly<Incident>)=>[{framework:'SYNTHETIC',ruleVersion:'test',recipient:'Privacy office',deadline:'2026-12-23T12:00:00Z',basis:'Synthetic rule for review '+(i.reviewCycle??1)}]};
const auth={allowed:async(actor:Actor,action:Action)=>!['approve','assign','reopen','reassess','close'].includes(action)||actor.identityId===officer.identityId};
const assignments={eligible:async(actor:Actor,incidentId:string,candidateId:string,role:'OWNER'|'INVESTIGATOR')=>actor.tenantId===tenant&&([a.identityId,investigator.identityId,officer.identityId] as string[]).includes(candidateId)};
function setup(){const repo=new MemoryIncidentRepository(),s=new IncidentService(repo,auth,compliance,clock,defaultRiskPolicy,assignments);return {repo,s}}
async function adjudicated(s:IncidentService){
 let i=await s.create(a,input);
 i=await s.transition(a,i.id,i.version,'TRIAGE','Triage');
 i=await s.classify(a,i.id,i.version,{breach:'CONFIRMED',persons:10,dataCategories:['Synthetic health'],systems:['Email']});
 for(const stage of ['CONTAINMENT','INVESTIGATION','ASSESSMENT'] as const)i=await s.transition(a,i.id,i.version,stage,'Documented stage');
 i=await s.assess(a,i.id,i.version,risk);
 i=await s.transition(a,i.id,i.version,'DECISION','Review');
 i=await s.decide(officer,i.id,i.version,'YES','Independent decision');
 return i;
}
test('assignment verifies every active tenant candidate; denied/duplicate writes leave original case intact',async()=>{
 const {s}=setup(),i=await s.create(a,input);
 const payload={ownerId:officer.identityId,investigatorIds:[investigator.identityId],reason:'Escalate'};
 await assert.rejects(s.assign(a,i.id,i.version,payload),{code:'FORBIDDEN'});
 await assert.rejects(s.assign(officer,i.id,i.version,{...payload,investigatorIds:[foreign.identityId]}),{code:'FORBIDDEN'});
 await assert.rejects(s.assign(officer,i.id,i.version,{...payload,investigatorIds:[investigator.identityId,investigator.identityId]}),{code:'INVALID'});
 assert.equal((await s.get(a,i.id)).version,1);
 const changed=await s.assign(officer,i.id,i.version,payload);
 assert.equal(changed.ownerId,officer.identityId);assert.deepEqual(changed.investigatorIds,[investigator.identityId]);assert.equal(changed.assignmentHistory?.[0].previousOwnerId,a.identityId);
 assert.equal(changed.timeline.at(-1)?.reference,changed.assignmentHistory?.[0].id);assert.ok(verifyTimeline(changed.timeline));
 await assert.rejects(s.assign(officer,i.id,i.version,payload),{code:'CONFLICT'});
 const noDirectory=new IncidentService(new MemoryIncidentRepository(),auth,compliance,clock);
 const j=await noDirectory.create(a,input);await assert.rejects(noDirectory.assign(officer,j.id,j.version,payload),{code:'UNAVAILABLE'});
});
test('new review preserves original assessment, obligations and fixed deadline; requires current independent determination',async()=>{
 const {s}=setup();let i=await adjudicated(s);const oldAssessment=structuredClone(i.assessments[0]),oldObligation=structuredClone(i.obligations[0]);
 await assert.rejects(s.reassess(a,i.id,i.version,'New findings'),{code:'FORBIDDEN'});
 i=await s.reassess(officer,i.id,i.version,'New scope evidence');
 assert.equal(i.reviewCycle,2);assert.equal(i.stage,'INVESTIGATION');assert.deepEqual(i.assessments,[oldAssessment]);assert.deepEqual(i.obligations,[oldObligation]);
 assert.equal(i.reviewHistory?.[0].priorImpact.persons,10);
 assert.equal((await s.registerPage(a,null,20)).items[0].decision,null);
 i=await s.classify(a,i.id,i.version,{breach:'CONFIRMED',persons:100,dataCategories:['Synthetic health'],systems:['Email']});
 i=await s.transition(a,i.id,i.version,'ASSESSMENT','New risk review');
 await assert.rejects(s.transition(a,i.id,i.version,'DECISION','Reuse prior decision'),{code:'INVALID'});
 i=await s.assess(a,i.id,i.version,risk);assert.equal(i.assessments.at(-1)?.cycle,2);
 i=await s.transition(a,i.id,i.version,'DECISION','New review');
 await assert.rejects(s.decide(a,i.id,i.version,'YES','Self approval'),{code:'FORBIDDEN'});
 i=await s.decide(officer,i.id,i.version,'NO','Second independent assessment');
 assert.deepEqual(i.assessments[0],oldAssessment);assert.deepEqual(i.obligations[0],oldObligation);
 assert.equal(i.obligations.length,2);assert.equal(i.obligations[1].assessmentId,i.assessments[1].id);
 i=await s.transition(a,i.id,i.version,'REMEDIATION','Resolve controls');i=await s.transition(a,i.id,i.version,'LESSONS','Document root cause');
 i=await s.obligation(officer,i.id,i.version,i.obligations[1].id,'NOT_REQUIRED','Reviewed new rule');
 await assert.rejects(s.transition(officer,i.id,i.version,'CLOSED','Close despite older pending requirement'),{code:'INVALID'});
 i=await s.obligation(officer,i.id,i.version,oldObligation.id,'APPROVE','Prior requirement still applicable');
 i=await s.obligation(officer,i.id,i.version,oldObligation.id,'DONE','Synthetic receipt');
 assert.equal(i.obligations[0].completedBy,officer.identityId);assert.equal(i.obligations[0].deadline,oldObligation.deadline);
 i=await s.transition(officer,i.id,i.version,'CLOSED','Lessons and closure');
 assert.equal(i.closureHistory?.[0].cycle,2);assert.ok(verifyTimeline(i.timeline));
});
test('reopen is separate authorized command and retains complete closure history',async()=>{
 const {s}=setup();let i=await adjudicated(s);
 i=await s.transition(a,i.id,i.version,'REMEDIATION','Corrective action');i=await s.transition(a,i.id,i.version,'LESSONS','Root cause');
 i=await s.obligation(officer,i.id,i.version,i.obligations[0].id,'NOT_REQUIRED','Synthetic decision');
 i=await s.transition(officer,i.id,i.version,'CLOSED','Previous closure');
 const prior=structuredClone(i.closureHistory);
 await assert.rejects(s.reopen(a,i.id,i.version,'New evidence'),{code:'FORBIDDEN'});
 await assert.rejects(s.comment(a,i.id,i.version,'Unapproved edit'),{code:'INVALID'});
 i=await s.reopen(officer,i.id,i.version,'New evidence received');
 assert.equal(i.stage,'INVESTIGATION');assert.equal(i.reviewCycle,2);assert.deepEqual(i.closureHistory,prior);
 assert.equal(i.closureReason,undefined);assert.equal(i.obligations[0].status,'NOT_REQUIRED');assert.equal(i.assessments[0].decision?.rrosh,'YES');
 assert.equal(i.timeline.at(-1)?.type,'INCIDENT_REOPENED');assert.ok(verifyTimeline(i.timeline));
 await assert.rejects(s.reopen(officer,i.id,i.version,'Already open'),{code:'INVALID'});
});
test('compatibility: pre-checkpoint snapshot preserves legacy closure when reopened',async()=>{
 const {repo,s}=setup();let i=await adjudicated(s);
 i=await s.transition(a,i.id,i.version,'REMEDIATION','Action');i=await s.transition(a,i.id,i.version,'LESSONS','Legacy root');
 i=await s.obligation(officer,i.id,i.version,i.obligations[0].id,'NOT_REQUIRED','Synthetic');i=await s.transition(officer,i.id,i.version,'CLOSED','Legacy closure');
 // Simulate an old snapshot: fields introduced this checkpoint were optional.
 const legacy=structuredClone(i);delete legacy.closureHistory;delete legacy.reviewCycle;delete legacy.reviewHistory;
 const oldRepo=new MemoryIncidentRepository();await oldRepo.insert(legacy);const restored=new IncidentService(oldRepo,auth,compliance,clock);
 const reopened=await restored.reopen(officer,legacy.id,legacy.version,'Legacy evidence');
 assert.equal(reopened.closureHistory?.[0].reason,'Legacy closure');assert.equal(reopened.closureHistory?.[0].by,officer.identityId);
 assert.equal(reopened.reviewCycle,2);assert.equal((await repo.find(tenant,i.id))?.stage,'CLOSED');
});
function accessSetup(){
 const member=(actor:Actor,active=true):ActiveMembership=>({...actor,active,roles:['server-role'],attributes:{facilityId:'server-facility'}});
 let members=[member(a),member(officer),member(investigator),member(foreign)];let licensed=true,rbac=true,abac=true,assignment=true;
 const checks:string[]=[];
 const access=new RubyIncidentAccess({verify:async token=>token==='verified'?a:null},{membership:async(t,id)=>members.find(m=>m.tenantId===t&&m.identityId===id)??null},{
  entitled:async(t,c)=>{assert.equal(t,tenant);assert.equal(c,PRIVACY_CAPABILITY);checks.push('entitlement');return licensed}
 },{authorize:async request=>{assert.equal(request.resource,PRIVACY_RESOURCE);assert.deepEqual(request.context.roles,['server-role']);checks.push(request.action);return {allowed:rbac}}},{
 allowed:async request=>{checks.push('abac');return abac},
 assignmentAllowed:async request=>{checks.push('assignment-abac');return assignment}
 });
 return {access,checks,license:(v:boolean)=>{licensed=v},rbac:(v:boolean)=>{rbac=v},abac:(v:boolean)=>{abac=v},assignment:(v:boolean)=>{assignment=v},disable:()=>{members=[member(a,false),member(officer),member(investigator),member(foreign)]}};
}
test('Ruby access adapter denies revoked membership, absent entitlement, RBAC/ABAC denial and tenant mismatch',async()=>{
 const x=accessSetup(),resource={tenantId:tenant,incidentId:randomUUID()};
 assert.deepEqual(await x.access.authenticate('verified'),a);assert.equal(await x.access.authenticate('forged'),null);
 assert.equal(await x.access.allowed(a,'read',resource),true);assert.deepEqual(x.checks,['entitlement','read','abac']);
 assert.equal(await x.access.allowed(a,'read',{...resource,tenantId:foreignTenant}),false);
 x.license(false);assert.equal(await x.access.allowed(a,'read',resource),false);x.license(true);
 x.rbac(false);assert.equal(await x.access.allowed(a,'read',resource),false);x.rbac(true);
 x.abac(false);assert.equal(await x.access.allowed(a,'read',resource),false);x.abac(true);
 x.disable();assert.equal(await x.access.authenticate('verified'),null);assert.equal(await x.access.allowed(a,'read',resource),false);
});
test('assignment authorization uses verified tenant membership and explicit role grant plus assignment ABAC',async()=>{
 const x=accessSetup(),id=randomUUID();
 assert.equal(await x.access.eligible(a,id,foreign.identityId,'OWNER'),false);
 assert.equal(await x.access.eligible(a,id,investigator.identityId,'INVESTIGATOR'),true);
 assert.ok(x.checks.includes('assign'));assert.ok(x.checks.includes('case-investigator'));assert.ok(x.checks.includes('assignment-abac'));
 x.assignment(false);assert.equal(await x.access.eligible(a,id,investigator.identityId,'INVESTIGATOR'),false);
});
test('HTTP assignment and reassessment require exact fields and strong version; new actions use independent authorization',async()=>{
 const {s}=setup();const i=await adjudicated(s),root='https://ruby.test/api/v1/privacy/incidents/'+i.id;
 const handler=createIncidentHttpHandler(s,{authenticate:async t=>t==='officer'?officer:t==='investigator'?a:null});
 const req=(action:string,b:unknown,token:string,v:number)=>handler(new Request(root+'/'+action,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','If-Match':'"'+v+'"'},body:JSON.stringify(b)}));
 const assignment={ownerId:officer.identityId,investigatorIds:[investigator.identityId],reason:'Allocate'};
 assert.equal((await req('assign',{...assignment,tenantId:tenant},'officer',i.version)).status,422);
 assert.equal((await req('assign',assignment,'investigator',i.version)).status,403);
 let r=await req('assign',assignment,'officer',i.version);assert.equal(r.status,200);const updated=await r.json();
 assert.equal((await req('reassess',{reason:'New evidence'},'officer',i.version)).status,412);
 r=await req('reassess',{reason:'New evidence'},'officer',updated.version);assert.equal(r.status,200);assert.equal((await r.json()).reviewCycle,2);
});
