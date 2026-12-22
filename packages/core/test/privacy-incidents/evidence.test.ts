import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {IncidentService,MemoryIncidentRepository,defaultRiskPolicy,verifyTimeline,verifyGovernedEvidence,type Actor,type Action,type EvidenceMaterial,type EvidenceHoldProof,type GovernedEvidencePort} from '../../src/privacy-incidents/index.js';
import {createIncidentHttpHandler} from '../../src/privacy-incidents/http-api.js';
const tenant=randomUUID(),a={tenantId:tenant,identityId:randomUUID()},b={tenantId:tenant,identityId:randomUUID()},officer={tenantId:tenant,identityId:randomUUID()},viewer={tenantId:tenant,identityId:randomUUID()},outsider={tenantId:randomUUID(),identityId:randomUUID()};
const hash=(s:string)=>createHash('sha256').update(s).digest('hex'),now='2026-12-22T12:00:00.000Z';
const input={title:'Synthetic incident',description:'No real data',category:'PRIVACY' as const,discoveryAt:'2026-12-21T10:00:00Z',severity:'HIGH'};
const draft={documentId:'immutable-document-1',kind:'EMAIL' as const,description:'Synthetic message',reason:'Preserve original'};
function setup(integration=true){
 let change:Partial<EvidenceMaterial>={},proofChange:Partial<EvidenceHoldProof>={},denied=new Set<string>(),proofStatus:EvidenceHoldProof['status']='ACTIVE',eligible=true,calls=0;
 const repo=new MemoryIncidentRepository(),auth={allowed:async(actor:Actor,action:Action)=>actor.identityId!==viewer.identityId||['read','list','update'].includes(action)};
 const port:GovernedEvidencePort={
  inspect:async(actor,id,documentId)=>{calls++;return denied.has(documentId)?null:{tenantId:actor.tenantId,incidentId:id,documentId,sha256:hash(documentId),sizeBytes:500,scanStatus:'CLEAN',retentionPolicyId:'synthetic-policy',retentionPolicyVersion:'1',retainUntil:'2028-01-01T00:00:00Z',...change}},
  eligibleCustodian:async(actor,id,doc,candidate)=>eligible&&([a.identityId,b.identityId,officer.identityId] as string[]).includes(candidate),
  verifyHold:async(actor,id,doc,hid,pid)=>({tenantId:actor.tenantId,incidentId:id,documentId:doc,holdId:hid,proofId:pid,status:proofStatus,sha256:hash(doc),...proofChange})
 };
 const s=new IncidentService(repo,auth,{evaluate:async()=>[{framework:'Synthetic',ruleVersion:'1',recipient:'Test',deadline:null,basis:'Not legal'}]},()=>new Date(now),defaultRiskPolicy,undefined,undefined,integration?port:undefined);
 return {s,repo,material:(v:Partial<EvidenceMaterial>)=>{change=v},proof:(v:Partial<EvidenceHoldProof>)=>{proofChange=v},status:(v:EvidenceHoldProof['status'])=>{proofStatus=v},deny:(ids:string[])=>{denied=new Set(ids)},eligible:(v:boolean)=>{eligible=v},calls:()=>calls};
}
async function registered(s:IncidentService){const i=await s.create(a,input);return s.registerEvidence(a,i.id,i.version,draft)}
test('governed evidence registration verifies immutable material and keeps metadata out of ordinary case and update views',async()=>{
 const {s,repo}=setup();let r=await registered(s);assert.equal(r.evidence.material.sha256,hash(draft.documentId));assert.equal(r.evidence.material.retentionPolicyVersion,'1');assert.equal(r.evidence.history.length,1);
 const raw=(await repo.find(tenant,r.incidentId))!;assert.ok(verifyTimeline(raw.timeline)&&verifyGovernedEvidence(raw));
 const ordinary=await s.get(viewer,r.incidentId);assert.equal(ordinary.governedEvidence,undefined);assert.equal(JSON.stringify(ordinary).includes(draft.documentId),false);
 const updated=await s.comment(viewer,r.incidentId,r.version,'Ordinary update');assert.equal(updated.governedEvidence,undefined);assert.equal((await repo.find(tenant,r.incidentId))!.governedEvidence!.length,1);
 assert.equal((await s.list(viewer))[0].governedEvidence,undefined);
 await assert.rejects(s.evidenceIndex(viewer,r.incidentId),{code:'FORBIDDEN'});
 await assert.rejects(s.addEvidence(a,r.incidentId,updated.version,{documentId:'bypass',sha256:hash('x'),description:'Bypass'}),{code:'INVALID'});
});
test('restricted index filters DMS denial; metadata access is versioned and audited; cross-tenant lookup avoids provider',async()=>{
 const {s,repo,deny,calls}=setup();let r=await registered(s);const before=calls();
 await assert.rejects(s.accessEvidence(outsider,r.incidentId,r.version,r.evidence.id,'Cross tenant'),{code:'NOT_FOUND'});assert.equal(calls(),before);
 deny([draft.documentId]);assert.deepEqual((await s.evidenceIndex(a,r.incidentId)).items,[]);
 await assert.rejects(s.accessEvidence(a,r.incidentId,r.version,r.evidence.id,'Denied'),{code:'NOT_FOUND'});
 deny([]);assert.equal((await s.evidenceIndex(a,r.incidentId)).items[0].id,r.evidence.id);
 r=await s.accessEvidence(a,r.incidentId,r.version,r.evidence.id,'Investigation review');assert.equal(r.evidence.history.at(-1)?.kind,'ACCESSED');assert.equal(r.evidence.history.at(-1)?.reason,'Investigation review');
 assert.ok(verifyGovernedEvidence((await repo.find(tenant,r.incidentId))!));
});
test('mismatch records observed digest and blocks evidence access/export until verified again',async()=>{
 const {s,material}=setup();let r=await registered(s);material({sha256:hash('different')});
 await assert.rejects(s.accessEvidence(a,r.incidentId,r.version,r.evidence.id,'Read'),{code:'INVALID'});
 r=await s.verifyEvidence(a,r.incidentId,r.version,r.evidence.id,'Rehash');assert.equal(r.evidence.integrity,'MISMATCH');assert.equal(r.evidence.history.at(-1)?.observedSha256,hash('different'));
 await assert.rejects(s.createEvidenceManifest(a,r.incidentId,r.version,[r.evidence.id],'Audit'),{code:'INVALID'});
 material({});await assert.rejects(s.accessEvidence(a,r.incidentId,r.version,r.evidence.id,'Unconfirmed recovery'),{code:'INVALID'});
 r=await s.verifyEvidence(a,r.incidentId,r.version,r.evidence.id,'Authorized recheck');assert.equal(r.evidence.integrity,'VERIFIED');assert.equal(r.evidence.history.at(-2)?.integrity,'MISMATCH');
});
test('two-party custody transfer verifies eligibility and preserves prior chain',async()=>{
 const {s,eligible}=setup();let r=await registered(s);const eid=r.evidence.id;
 eligible(false);await assert.rejects(s.requestCustody(a,r.incidentId,r.version,eid,b.identityId,'Transfer'),{code:'INVALID'});eligible(true);
 r=await s.requestCustody(a,r.incidentId,r.version,eid,b.identityId,'Transfer');assert.equal(r.evidence.custodianId,a.identityId);assert.equal(r.evidence.pendingTransfer?.to,b.identityId);
 await assert.rejects(s.acceptCustody(officer,r.incidentId,r.version,eid,'Wrong'),{code:'INVALID'});
 r=await s.acceptCustody(b,r.incidentId,r.version,eid,'Accepted');assert.equal(r.evidence.custodianId,b.identityId);assert.equal(r.evidence.history[1].pendingTransferTo,b.identityId);
 r=await s.requestCustody(b,r.incidentId,r.version,eid,a.identityId,'Return');r=await s.cancelCustody(b,r.incidentId,r.version,eid,'Withdraw request');assert.equal(r.evidence.pendingTransfer,undefined);assert.equal(r.evidence.custodianId,b.identityId);
});
test('legal hold activation and release require trusted storage proof and independent release approval',async()=>{
 const {s,proof,status}=setup();let r=await registered(s);const eid=r.evidence.id;
 r=await s.requestEvidenceHold(a,r.incidentId,r.version,eid,'Preserve records');const hid=r.evidence.holds[0].id;
 assert.equal(r.evidence.holds[0].status,'REQUESTED');
 await assert.rejects(s.requestHoldRelease(a,r.incidentId,r.version,eid,hid,'Premature'),{code:'INVALID'});
 proof({tenantId:outsider.tenantId});await assert.rejects(s.attestEvidenceHold(officer,r.incidentId,r.version,eid,hid,'proof-active','Verify'),{code:'UNAVAILABLE'});
 proof({});r=await s.attestEvidenceHold(officer,r.incidentId,r.version,eid,hid,'proof-active','Verified');assert.equal(r.evidence.holds[0].status,'ACTIVE');
 r=await s.requestHoldRelease(a,r.incidentId,r.version,eid,hid,'Review completed');
 await assert.rejects(s.approveHoldRelease(a,r.incidentId,r.version,eid,hid,'Self approval'),{code:'INVALID'});
 r=await s.approveHoldRelease(officer,r.incidentId,r.version,eid,hid,'Independent authorization');assert.equal(r.evidence.holds[0].status,'RELEASE_AUTHORIZED');
 await assert.rejects(s.attestEvidenceHold(officer,r.incidentId,r.version,eid,hid,'proof-release','Wrong state'),{code:'UNAVAILABLE'});
 status('RELEASED');await assert.rejects(s.attestEvidenceHold(officer,r.incidentId,r.version,eid,hid,'proof-active','Duplicate'),{code:'INVALID'});
 r=await s.attestEvidenceHold(officer,r.incidentId,r.version,eid,hid,'proof-release','Confirmed release');assert.equal(r.evidence.holds[0].status,'RELEASED');assert.equal(r.evidence.holds[0].activationProofId,'proof-active');
});
test('manifest binds selected evidence and custody heads, retains active holds and fails atomically on denial',async()=>{
 const {s,repo,deny}=setup();let r=await registered(s);const first=r.evidence.id;
 r=await s.requestEvidenceHold(a,r.incidentId,r.version,first,'Preserve');const hid=r.evidence.holds[0].id;
 const two=await s.registerEvidence(a,r.incidentId,r.version,{...draft,documentId:'second-document'});deny(['second-document']);
 await assert.rejects(s.createEvidenceManifest(a,r.incidentId,two.version,[first,two.evidence.id],'Audit'),{code:'NOT_FOUND'});
 deny([]);const result=await s.createEvidenceManifest(a,r.incidentId,two.version,[first,two.evidence.id],'Audit package');
 assert.deepEqual(result.manifest.entries[0].activeHoldIds,[hid]);assert.equal(result.manifest.entries[0].custodyHead,r.evidence.history.at(-1)?.hash);
 assert.equal(result.manifest.caseVersion,two.version);assert.ok(verifyGovernedEvidence((await repo.find(tenant,r.incidentId))!));
 assert.equal((await s.get(a,r.incidentId)).evidenceManifests,undefined);
});
test('custody and manifest tampering or removal is detected against incident timeline anchors',async()=>{
 const {s,repo}=setup();const r=await registered(s);const m=await s.createEvidenceManifest(a,r.incidentId,r.version,[r.evidence.id],'Audit');const original=(await repo.find(tenant,r.incidentId))!;
 assert.ok(verifyGovernedEvidence(original));
 for(const mutate of [
  (x:typeof original)=>{x.governedEvidence![0].description='changed'},
  (x:typeof original)=>{x.governedEvidence![0].history[0].reason='changed'},
  (x:typeof original)=>{delete x.governedEvidence},
  (x:typeof original)=>{x.evidenceManifests![0].purpose='changed'},
  (x:typeof original)=>{delete x.evidenceManifests}
 ]){const copy=structuredClone(original);mutate(copy);assert.equal(verifyGovernedEvidence(copy),false)}
 const broken=structuredClone(original);broken.governedEvidence![0].history[0].reason='tampered';broken.version++;await repo.replace(broken,m.version);
 await assert.rejects(s.get(a,r.incidentId),{code:'INTEGRITY'});
});
test('invalid material, duplicate registration, unavailable adapter and stale version fail closed',async()=>{
 const {s,material}=setup();const i=await s.create(a,input);
 material({tenantId:outsider.tenantId});await assert.rejects(s.registerEvidence(a,i.id,i.version,draft),{code:'UNAVAILABLE'});
 material({});const r=await s.registerEvidence(a,i.id,i.version,draft);
 await assert.rejects(s.registerEvidence(a,i.id,r.version,draft),{code:'INVALID'});await assert.rejects(s.verifyEvidence(a,i.id,i.version,r.evidence.id,'Stale'),{code:'CONFLICT'});
 const none=setup(false);const n=await none.s.create(a,input);await assert.rejects(none.s.registerEvidence(a,n.id,n.version,draft),{code:'UNAVAILABLE'});
});
test('HTTP evidence commands require exact fields, case authorization and optimistic version',async()=>{
 const {s}=setup();const i=await s.create(a,input);const h=createIncidentHttpHandler(s,{authenticate:async t=>t==='viewer'?viewer:t==='outside'?outsider:a});
 const base='https://ruby.test/api/v1/privacy/incidents/'+i.id;
 const post=(cmd:string,b:unknown,token:string,v:number)=>h(new Request(base+'/'+cmd,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','If-Match':'"'+v+'"'},body:JSON.stringify(b)}));
 assert.equal((await post('evidence-register',{...draft,sha256:hash('caller')},'owner',i.version)).status,422);
 assert.equal((await post('evidence-register',draft,'viewer',i.version)).status,403);
 const response=await post('evidence-register',draft,'owner',i.version);assert.equal(response.status,200);const r=await response.json();
 assert.equal((await post('evidence-access',{evidenceId:r.evidence.id,reason:'Review'},'owner',i.version)).status,412);
 assert.equal((await post('evidence-access',{evidenceId:r.evidence.id,reason:'Review'},'outside',r.version)).status,404);
 assert.equal((await h(new Request(base+'/evidence-index',{headers:{Authorization:'Bearer owner'}}))).status,200);
 assert.equal((await post('evidence-access',{evidenceId:r.evidence.id,reason:'Review'},'owner',r.version)).status,200);
});

test('closure blocks unconfirmed preservation requests but a confirmed active hold survives case closure',async()=>{
 const {s}=setup();let i=await s.create(a,input);i=await s.transition(a,i.id,i.version,'TRIAGE','Review');
 i=await s.classify(a,i.id,i.version,{breach:'CONFIRMED',persons:1,dataCategories:['Synthetic'],systems:['Test']});
 for(const stage of ['CONTAINMENT','INVESTIGATION','ASSESSMENT'] as const)i=await s.transition(a,i.id,i.version,stage,'Review');
 i=await s.assess(a,i.id,i.version,{sensitivity:3,misuse:3,harm:3,containment:3,rationale:'Synthetic'});i=await s.transition(a,i.id,i.version,'DECISION','Review');
 i=await s.decide(officer,i.id,i.version,'NO','Human review');i=await s.obligation(officer,i.id,i.version,i.obligations[0].id,'NOT_REQUIRED','Synthetic rationale');
 const r=await s.registerEvidence(a,i.id,i.version,draft),h=await s.requestEvidenceHold(a,i.id,r.version,r.evidence.id,'Preserve');
 i=await s.transition(a,i.id,h.version,'REMEDIATION','Review');i=await s.transition(a,i.id,i.version,'LESSONS','Root cause');
 await assert.rejects(s.transition(a,i.id,i.version,'CLOSED','Close'),{code:'INVALID'});
 const active=await s.attestEvidenceHold(officer,i.id,i.version,r.evidence.id,h.evidence.holds[0].id,'active-proof','Attested');
 i=await s.transition(a,i.id,active.version,'CLOSED','Close');assert.equal(i.stage,'CLOSED');
 const access=await s.accessEvidence(a,i.id,i.version,r.evidence.id,'Post-closure preservation review');assert.equal(access.evidence.holds[0].status,'ACTIVE');
});
