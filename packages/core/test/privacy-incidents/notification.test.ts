import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {IncidentService,MemoryIncidentRepository,defaultRiskPolicy,verifyTimeline,deadlineState,type IncidentNoticePort,type NoticeMaterial,type NoticeProof,type NoticeDraftInput,type Actor,type Action} from '../../src/privacy-incidents/index.js';
import {VersionedRegulatoryEngine,type RegulatoryPack} from '../../src/privacy-incidents/regulatory.js';
import {createIncidentHttpHandler} from '../../src/privacy-incidents/http-api.js';

const tenant=randomUUID(),a={tenantId:tenant,identityId:randomUUID()},officer={tenantId:tenant,identityId:randomUUID()},dispatcher={tenantId:tenant,identityId:randomUUID()},other={tenantId:randomUUID(),identityId:randomUUID()};
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const discovery='2026-12-20T10:00:00.000Z',input={title:'Synthetic incident',description:'No real data',category:'PRIVACY' as const,discoveryAt:discovery,severity:'HIGH'};
const pack:RegulatoryPack={tenantId:tenant,framework:'Synthetic only',jurisdiction:'TEST',version:'v1',status:'APPROVED',effectiveFrom:'2026-01-01T00:00:00Z',effectiveUntil:null,reviewedBy:officer.identityId,reviewedAt:'2026-01-01T00:00:00Z',rules:[{id:'test-notice',recipient:'Synthetic audience',basis:'Not a legal requirement',source:'Test fixture',clock:'DISCOVERY',elapsedMinutes:1440,warningMinutes:60,fulfillment:'NOTICE'}]};
const auth={allowed:async(actor:Actor,action:Action)=>!['approve','regulatory-evaluate','regulatory-context','notice-approve','close','reassess'].includes(action)?!['notice-handoff','notice-receipt'].includes(action)||actor.identityId===dispatcher.identityId:actor.identityId===officer.identityId};
function setup(integration=true){
 let now='2026-12-21T09:00:00.000Z',materialChange:Partial<NoticeMaterial>={},proofChange:Partial<NoticeProof>={},outcome:NoticeProof['outcome']='COMPLETE',portAvailable=true,receiptAt='2026-12-21T09:30:00.000Z';
 const repo=new MemoryIncidentRepository();
 const port:IncidentNoticePort={
  resolve:async(actor,id,d)=>portAvailable?{tenantId:actor.tenantId,incidentId:id,obligationId:d.obligationId,documentId:d.documentId,documentSha256:hash(d.documentId),audienceId:d.audienceId,audienceSha256:hash(d.audienceId),templateId:d.templateId,templateVersion:d.templateVersion,templateSha256:hash(d.templateId+d.templateVersion),language:d.language,channel:d.channel,...materialChange}:null,
  verifyReceipt:async(actor,id,r,receiptId)=>portAvailable?{tenantId:actor.tenantId,incidentId:id,obligationId:r.material.obligationId,noticeVersionId:r.id,handoffId:r.handoff!.id,receiptId,receiptSha256:hash(receiptId),documentSha256:r.material.documentSha256,audienceSha256:r.material.audienceSha256,outcome,occurredAt:receiptAt,...proofChange}:null
 };
 const engine=new VersionedRegulatoryEngine({candidates:async()=>[pack]},()=>new Date(now));
 const s=new IncidentService(repo,auth,engine,()=>new Date(now),defaultRiskPolicy,undefined,integration?port:undefined);
 return {s,repo,now:(x:string)=>{now=x},material:(x:Partial<NoticeMaterial>)=>{materialChange=x},proof:(x:Partial<NoticeProof>)=>{proofChange=x},outcome:(x:NoticeProof['outcome'])=>{outcome=x},available:(x:boolean)=>{portAvailable=x},receiptAt:(x:string)=>{receiptAt=x}};
}
const draft=(obligationId:string):NoticeDraftInput=>({obligationId,documentId:'immutable-doc-v1',audienceId:'immutable-audience-v1',templateId:'synthetic-template',templateVersion:'v1',language:'en-CA',channel:'REGULATOR_PORTAL',reason:'Synthetic notice'});
async function pending(s:IncidentService){let i=await s.create(a,input);i=await s.prepareRegulatory(officer,i.id,i.version);return i}
async function prepared(s:IncidentService){let i=await pending(s);i=await s.obligation(officer,i.id,i.version,i.obligations[0].id,'APPROVE','Human decision');i=await s.draftNotice(a,i.id,i.version,draft(i.obligations[0].id));return i}
function ids(i:Awaited<ReturnType<typeof prepared>>){const n=i.notices![0];return [n.id,n.revisions.at(-1)!.id] as const}
async function approved(s:IncidentService){let i=await prepared(s);return s.approveNotice(officer,i.id,i.version,...ids(i),'Independent approval')}
async function handed(s:IncidentService){let i=await approved(s);return s.handoffNotice(dispatcher,i.id,i.version,...ids(i),'Authorize manual handoff')}
test('draft before determination, independent approval and permission separation, actual handoff distinct from delivery',async()=>{
 const {s}=setup();let i=await pending(s);const oid=i.obligations[0].id;
 assert.equal(i.obligations[0].rule?.fulfillment,'NOTICE');
 i=await s.draftNotice(a,i.id,i.version,draft(oid));
 await assert.rejects(s.approveNotice(officer,i.id,i.version,...ids(i),'Premature'),{code:'INVALID'});
 i=await s.obligation(officer,i.id,i.version,oid,'APPROVE','Human decision');
 await assert.rejects(s.approveNotice(a,i.id,i.version,...ids(i),'Unauthorized'),{code:'FORBIDDEN'});
 const j=await s.draftNotice(officer,i.id,i.version,{...draft(oid),reason:'Officer-authored revision'});
 await assert.rejects(s.approveNotice(officer,j.id,j.version,...ids(j),'Self approval'),{code:'INVALID'});
 i=await s.draftNotice(a,j.id,j.version,draft(oid));
 await assert.rejects(s.handoffNotice(dispatcher,i.id,i.version,...ids(i),'Premature'),{code:'INVALID'});
 i=await s.approveNotice(officer,i.id,i.version,...ids(i),'Independent');
 await assert.rejects(s.handoffNotice(a,i.id,i.version,...ids(i),'No grant'),{code:'FORBIDDEN'});
 i=await s.handoffNotice(dispatcher,i.id,i.version,...ids(i),'Handoff');
 assert.equal(i.notices![0].revisions.at(-1)!.status,'HANDED_OFF');
 assert.equal(i.obligations[0].status,'APPROVED');
 assert.ok(verifyTimeline(i.timeline));
});
test('managed obligation cannot bypass verified notice or be marked done on failed or partial receipt',async()=>{
 const {s,now,outcome,receiptAt}=setup();let i=await pending(s);const oid=i.obligations[0].id;
 i=await s.obligation(officer,i.id,i.version,oid,'APPROVE','Human decision');
 await assert.rejects(s.obligation(dispatcher,i.id,i.version,oid,'DONE','Unverified'),{code:'INVALID'});
 i=await s.draftNotice(a,i.id,i.version,draft(oid));i=await s.approveNotice(officer,i.id,i.version,...ids(i),'Review');i=await s.handoffNotice(dispatcher,i.id,i.version,...ids(i),'Handoff');
 now('2026-12-21T12:00:00Z');outcome('FAILED');
 i=await s.recordNoticeReceipt(dispatcher,i.id,i.version,...ids(i),'failure-receipt');assert.equal(i.obligations[0].status,'APPROVED');
 outcome('PARTIAL');i=await s.recordNoticeReceipt(dispatcher,i.id,i.version,...ids(i),'partial-receipt');assert.equal(i.obligations[0].status,'APPROVED');
 await assert.rejects(s.recordNoticeReceipt(dispatcher,i.id,i.version,...ids(i),'partial-receipt'),{code:'INVALID'});
 outcome('COMPLETE');receiptAt('2026-12-21T10:30:00Z');i=await s.recordNoticeReceipt(dispatcher,i.id,i.version,...ids(i),'complete-receipt');
 assert.equal(i.obligations[0].status,'DONE');assert.equal(i.obligations[0].completedAt,'2026-12-21T10:30:00.000Z');assert.equal(deadlineState(i.obligations[0],new Date()),'RESOLVED_LATE');
 assert.equal(i.notices![0].revisions.at(-1)!.receipts.length,3);
 await assert.rejects(s.recordNoticeReceipt(dispatcher,i.id,i.version,...ids(i),'second-complete'),{code:'INVALID'});
});
test('late receipt entry preserves actual on-time delivery',async()=>{
 const {s,now}=setup();let i=await handed(s);now('2026-12-21T12:00:00Z');
 i=await s.recordNoticeReceipt(dispatcher,i.id,i.version,...ids(i),'complete');
 assert.equal(deadlineState(i.obligations[0],new Date()),'RESOLVED_ON_TIME');assert.equal(i.obligations[0].completedAt,'2026-12-21T09:30:00.000Z');
});
test('draft revision supersedes old approval; immutable material is reverified at handoff',async()=>{
 const {s,material}=setup();let i=await approved(s);const old=ids(i);
 i=await s.draftNotice(a,i.id,i.version,{...draft(i.obligations[0].id),documentId:'new-version'});
 assert.equal(i.notices![0].revisions[0].status,'SUPERSEDED');assert.equal(i.notices![0].revisions[0].approval?.by,officer.identityId);
 await assert.rejects(s.handoffNotice(dispatcher,i.id,i.version,...old,'Stale'),{code:'INVALID'});
 i=await s.approveNotice(officer,i.id,i.version,...ids(i),'New approval');
 material({documentSha256:hash('changed')});await assert.rejects(s.handoffNotice(dispatcher,i.id,i.version,...ids(i),'Changed'),{code:'INVALID'});
 material({});i=await s.handoffNotice(dispatcher,i.id,i.version,...ids(i),'Verified');
 await assert.rejects(s.draftNotice(a,i.id,i.version,draft(i.obligations[0].id)),{code:'INVALID'});
});
test('fact changes invalidate stale approval before handoff',async()=>{
 const {s}=setup();let i=await approved(s);
 i=await s.regulatoryContext(officer,i.id,i.version,{awarenessAt:discovery,occurrenceAt:null,jurisdictions:['TEST'],organizationRole:'CONTROLLER',reason:'New facts'});
 await assert.rejects(s.handoffNotice(dispatcher,i.id,i.version,...ids(i),'Stale facts'),{code:'INVALID'});
 i=await s.draftNotice(a,i.id,i.version,draft(i.obligations[0].id));i=await s.approveNotice(officer,i.id,i.version,...ids(i),'New approval');
 i=await s.transition(a,i.id,i.version,'TRIAGE','Review');
 i=await s.classify(a,i.id,i.version,{breach:'CONFIRMED',persons:12,dataCategories:['Synthetic'],systems:['Test']});
 await assert.rejects(s.handoffNotice(dispatcher,i.id,i.version,...ids(i),'Stale impact'),{code:'INVALID'});
});
test('material and receipt verification fail closed, including tenant and binding mismatch',async()=>{
 const {s,material,proof,now,available,receiptAt}=setup();let i=await pending(s);
 for(const bad of [{tenantId:other.tenantId},{audienceId:'wrong'},{templateSha256:'bad'}]){material(bad);await assert.rejects(s.draftNotice(a,i.id,i.version,draft(i.obligations[0].id)),{code:'UNAVAILABLE'});}
 material({});available(false);await assert.rejects(s.draftNotice(a,i.id,i.version,draft(i.obligations[0].id)),{code:'UNAVAILABLE'});
 available(true);i=await s.obligation(officer,i.id,i.version,i.obligations[0].id,'APPROVE','Human decision');i=await s.draftNotice(a,i.id,i.version,draft(i.obligations[0].id));i=await s.approveNotice(officer,i.id,i.version,...ids(i),'Review');i=await s.handoffNotice(dispatcher,i.id,i.version,...ids(i),'Handoff');
 now('2026-12-21T10:00:00Z');
 for(const bad of [{tenantId:other.tenantId},{handoffId:randomUUID()},{audienceSha256:hash('wrong')},{documentSha256:hash('wrong')},{receiptSha256:'bad'}]){proof(bad);await assert.rejects(s.recordNoticeReceipt(dispatcher,i.id,i.version,...ids(i),'receipt'),{code:'UNAVAILABLE'});}
 proof({});receiptAt('2026-12-21T08:30:00Z');await assert.rejects(s.recordNoticeReceipt(dispatcher,i.id,i.version,...ids(i),'receipt'),{code:'INVALID'});
 receiptAt('2026-12-21T11:00:00Z');await assert.rejects(s.recordNoticeReceipt(dispatcher,i.id,i.version,...ids(i),'receipt'),{code:'INVALID'});
 assert.equal((await s.get(a,i.id)).version,i.version);
 await assert.rejects(s.notificationHistory(other,i.id),{code:'NOT_FOUND'});
});
test('missing adapter fails closed, explicit not-required decision cancels pending draft',async()=>{
 const {s}=setup(false);let i=await pending(s);await assert.rejects(s.draftNotice(a,i.id,i.version,draft(i.obligations[0].id)),{code:'UNAVAILABLE'});
 const {s:live}=setup();i=await pending(live);i=await live.draftNotice(a,i.id,i.version,draft(i.obligations[0].id));
 i=await live.obligation(officer,i.id,i.version,i.obligations[0].id,'NOT_REQUIRED','Human determination');
 assert.equal(i.notices![0].revisions.at(-1)!.status,'CANCELLED');
 await assert.rejects(live.draftNotice(a,i.id,i.version,draft(i.obligations[0].id)),{code:'INVALID'});
});
test('notification HTTP commands enforce exact fields, authorization, optimistic locking and tenant access',async()=>{
 const {s}=setup();let i=await prepared(s);
 const h=createIncidentHttpHandler(s,{authenticate:async t=>t==='officer'?officer:t==='other'?other:t==='dispatch'?dispatcher:a});
 const base='https://ruby.test/api/v1/privacy/incidents/'+i.id;
 const post=(cmd:string,b:unknown,token:string,v:number)=>h(new Request(base+'/'+cmd,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','If-Match':'"'+v+'"'},body:JSON.stringify(b)}));
 const [noticeId,revisionId]=ids(i),b={noticeId,revisionId,reason:'Review'};
 assert.equal((await post('notice-approve',{...b,tenantId:tenant},'officer',i.version)).status,422);
 assert.equal((await post('notice-approve',b,'investigator',i.version)).status,403);
 assert.equal((await post('notice-approve',b,'officer',i.version-1)).status,412);
 const r=await post('notice-approve',b,'officer',i.version);assert.equal(r.status,200);
 i=await r.json();
 assert.equal((await post('notice-handoff',b,'dispatch',i.version)).status,200);
 assert.equal((await h(new Request(base+'/notifications',{headers:{Authorization:'Bearer other'}}))).status,404);
 assert.equal((await h(new Request(base+'/notifications',{headers:{Authorization:'Bearer investigator'}}))).status,200);
});

test('reassessment retains authorized prior delivery history and invalidates unhanded approvals',async()=>{
 const {s,now}=setup();let i=await pending(s);
 i=await s.transition(a,i.id,i.version,'TRIAGE','Review');i=await s.classify(a,i.id,i.version,{breach:'CONFIRMED',persons:12,dataCategories:['Synthetic'],systems:['Test']});
 for(const stage of ['CONTAINMENT','INVESTIGATION','ASSESSMENT'] as const)i=await s.transition(a,i.id,i.version,stage,'Review');
 i=await s.assess(a,i.id,i.version,{sensitivity:4,misuse:4,harm:4,containment:3,rationale:'Synthetic'});
 i=await s.transition(a,i.id,i.version,'DECISION','Review');i=await s.decide(officer,i.id,i.version,'YES','Determination');
 i=await s.obligation(officer,i.id,i.version,i.obligations[0].id,'APPROVE','Human decision');i=await s.draftNotice(a,i.id,i.version,draft(i.obligations[0].id));i=await s.approveNotice(officer,i.id,i.version,...ids(i),'Approval');
 i=await s.reassess(officer,i.id,i.version,'Review new facts');
 await assert.rejects(s.handoffNotice(dispatcher,i.id,i.version,...ids(i),'Old review'),{code:'INVALID'});
 i=await s.draftNotice(a,i.id,i.version,draft(i.obligations[0].id));i=await s.approveNotice(officer,i.id,i.version,...ids(i),'New cycle review');i=await s.handoffNotice(dispatcher,i.id,i.version,...ids(i),'Handoff');
 for(const stage of ['ASSESSMENT'] as const)i=await s.transition(a,i.id,i.version,stage,'Review');
 i=await s.reassess(officer,i.id,i.version,'Further review');
 now('2026-12-21T10:00:00Z');i=await s.recordNoticeReceipt(dispatcher,i.id,i.version,...ids(i),'verified-old-handoff');
 assert.equal(i.obligations[0].status,'DONE');assert.equal(i.notices![0].revisions.at(-1)!.reviewCycle,2);assert.equal(i.reviewCycle,3);
});
