import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../store.mjs';
import {createServer} from '../server.mjs';
import {demoUsers as u} from '../domain.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const withStore=fn=>{const s=openStore(':memory:');try{fn(s)}finally{s.close()}};
const patch=(s,c,action,data,actor=u.specialist)=>s.update(actor,c.id,{version:c.version,action,data});
const get=(s,id='DA-1024')=>s.detail(u.specialist,id);
const sections={essentialDuties:'Synthetic duties',functionalBarriers:'Synthetic functional limitation',employeeInput:'Synthetic consultation',
 optionsConsidered:'Synthetic alternatives',recommendedAdjustment:'Synthetic work arrangement',reviewCriteria:'Synthetic review criteria'};
const draft={assessedOn:'2026-12-23',reviewOn:'2027-01-15',...sections};
const upload={title:'Synthetic functional form',classification:'Restricted medical',filename:'fixture.txt',data:Buffer.from('SYNTHETIC DEMO\nFictional document only.').toString('base64')};

test('assessment policy version, tenant isolation, specialist count and role boundaries',()=>withStore(s=>{
 const p=s.assessmentPolicy.get(u.specialist);assert.deepEqual(p,{version:0,requireAssessment:false,independentApproval:false});
 assert.throws(()=>s.assessmentPolicy.set(u.manager,{...p,requireAssessment:true}),{status:403});
 assert.throws(()=>s.assessmentPolicy.set(u.other,{...p,independentApproval:true}),{status:409});
 const next=s.assessmentPolicy.set(u.specialist,{...p,requireAssessment:true,independentApproval:true});
 assert.equal(next.version,1);assert.equal(s.assessmentPolicy.get(u.specialist2).independentApproval,true);
 assert.equal(s.assessmentPolicy.get(u.other).version,0);
 assert.throws(()=>s.assessmentPolicy.set(u.specialist,p),{status:409});
}));
test('structured assessment drafts, validation, completion and immutable revision history',()=>withStore(s=>{
 let c=get(s);assert.throws(()=>patch(s,c,'assessmentDraft',{...draft,assessedOn:'2026-01-01'}),{status:400});
 c=patch(s,c,'assessmentDraft',{assessedOn:draft.assessedOn,reviewOn:draft.reviewOn});let a=c.assessments[0];assert.equal(a.status,'Draft');
 assert.throws(()=>patch(s,c,'assessmentDraft',draft),{status:409});
 assert.throws(()=>patch(s,c,'completeAssessment',{id:a.id,reason:'Synthetic completion'}),{status:400});
 c=patch(s,c,'assessmentEdit',{id:a.id,...draft});
 c=patch(s,c,'completeAssessment',{id:a.id,reason:'Synthetic completion'});
 assert.equal(c.assessments[0].status,'Completed');assert.equal(c.assessments[0].completedBy,'s1');
 assert.throws(()=>patch(s,c,'assessmentEdit',{id:a.id,...draft,recommendedAdjustment:'changed'}),{status:409});
 c=patch(s,c,'assessmentDraft',{...draft,recommendedAdjustment:'Revised fictional adjustment'});
 const b=c.assessments.at(-1);assert.equal(b.revision,2);assert.equal(b.replacesId,a.id);
 c=patch(s,c,'completeAssessment',{id:b.id,reason:'Synthetic review'});
 assert.equal(c.assessments[0].status,'Superseded');assert.equal(c.assessments[0].recommendedAdjustment,sections.recommendedAdjustment);
 assert.equal(c.assessments[0].supersededBy,b.id);assert.equal(c.assessments[1].status,'Completed');
 const e=s.detail(u.employee,c.id),m=s.detail(u.manager,c.id),aud=s.detail(u.auditor,c.id);
 for(const v of [e,m,aud])assert.equal(v.assessments,undefined);
 assert.ok(!s.audit(u.auditor).some(e=>JSON.stringify(e).includes('Synthetic functional limitation')));
}));
test('required assessment gate and legacy independent approval with confirmed ownership',()=>withStore(s=>{
 s.assessmentPolicy.set(u.specialist,{version:0,requireAssessment:true,independentApproval:true});
 let c=get(s);const id=c.accommodations[0].id;
 assert.throws(()=>patch(s,c,'accommodationStatus',{id,status:'Approved',reason:'Synthetic'}),{status:409});
 c=patch(s,c,'assessmentDraft',draft);c=patch(s,c,'completeAssessment',{id:c.assessments[0].id,reason:'Synthetic functional review'});
 assert.throws(()=>patch(s,c,'accommodationStatus',{id,status:'Approved',reason:'Synthetic'}),{status:409});
 c=patch(s,c,'confirmProposalOwner',{id,kind:'accommodation',reason:'I reviewed and assume responsibility for this legacy proposal'});
 assert.equal(c.accommodations[0].proposedBy,'s1');
 assert.throws(()=>patch(s,c,'accommodationStatus',{id,status:'Approved',reason:'Self approval'}),{status:403});
 assert.throws(()=>patch(s,c,'confirmProposalOwner',{id,kind:'accommodation',reason:'Rewrite owner'},u.specialist2),{status:409});
 const queue=s.queue(u.specialist2,'2026-12-24');assert.equal(queue.rows.find(q=>q.itemId===id).responsibleId,'s3');
 c=patch(s,c,'accommodationStatus',{id,status:'Approved',reason:'Independent synthetic approval'},u.specialist2);
 assert.equal(c.accommodations[0].status,'Approved');assert.equal(c.history.at(-1).actorId,'s3');assert.equal(c.history.at(-1).policyVersion,1);
 assert.equal(s.detail(u.manager,c.id).accommodations[0].proposedBy,undefined);
}));
test('new proposal captures author and strict planning gate; hold/withdraw behavior',()=>withStore(s=>{
 s.assessmentPolicy.set(u.specialist,{version:0,requireAssessment:true,independentApproval:true});
 let c=get(s,'DA-1025');
 assert.throws(()=>patch(s,c,'transition',{status:'Planning',reason:'Synthetic'}),{status:409});
 c=patch(s,c,'assessmentDraft',draft);
 c=patch(s,c,'hold',{reason:'Synthetic pause'});assert.throws(()=>patch(s,c,'completeAssessment',{id:c.assessments[0].id,reason:'Synthetic'}),{status:409});
 c=patch(s,c,'resume',{reason:'Synthetic resume'});c=patch(s,c,'withdrawAssessment',{id:c.assessments[0].id,reason:'Withdraw incomplete'});
 assert.equal(c.assessments[0].status,'Withdrawn');
 c=patch(s,c,'assessmentDraft',draft);c=patch(s,c,'completeAssessment',{id:c.assessments[1].id,reason:'Completed revision'});
 c=patch(s,c,'transition',{status:'Planning',reason:'Structured assessment ready'});
 c=patch(s,c,'phase',{start:'2027-01-01',end:'2027-01-07',percent:50});let p=c.plan.at(-1);
 assert.equal(p.proposedBy,'s1');assert.throws(()=>patch(s,c,'phaseStatus',{id:p.id,status:'Approved',reason:'Self'}),{status:403});
 c=patch(s,c,'phaseStatus',{id:p.id,status:'Approved',reason:'Independent approval'},u.specialist2);assert.equal(c.plan.at(-1).status,'Approved');
}));
test('draft assessment cannot survive case closure; may withdraw and close',()=>withStore(s=>{
 let c=get(s,'DA-1027');
 c=patch(s,c,'completeTask',{id:c.actions[0].id});
 c=patch(s,c,'assessmentDraft',{...draft});
 assert.throws(()=>patch(s,c,'transition',{status:'Closed',reason:'Close'}),{status:409});
 c=patch(s,c,'withdrawAssessment',{id:c.assessments[0].id,reason:'Not required under current policy'});
 c=patch(s,c,'transition',{status:'Closed',reason:'No open obligations'});assert.equal(c.status,'Closed');
}));
test('synthetic vault validates size/format/path, version, duplicate, tenant and specialist roles',()=>withStore(s=>{
 const c=get(s),input={...upload,version:c.version};
 for(const changed of [{filename:'../fixture.txt'},{filename:'fixture.pdf'},{data:Buffer.from('Real-looking material without marker').toString('base64')},{data:'bad!'},{data:Buffer.alloc(12289,1).toString('base64')}])
  assert.throws(()=>s.vault.upload(u.specialist,c.id,{...input,...changed}),{status:400});
 assert.throws(()=>s.vault.upload(u.employee,c.id,input),{status:403});
 assert.throws(()=>s.vault.upload(u.other,c.id,input),{status:404});
 assert.throws(()=>s.vault.upload(u.specialist,c.id,{...input,version:0}),{status:409});
 const result=s.vault.upload(u.specialist,c.id,input),doc=result.documents.at(-1);
 assert.equal(result.version,c.version+1);assert.equal(doc.storage,'Synthetic text vault');assert.equal(doc.fileStatus,'Fixture format accepted');assert.equal(doc.data,undefined);
 assert.throws(()=>s.vault.upload(u.specialist,c.id,{...input,version:result.version}),{status:409});
 assert.throws(()=>s.vault.download(u.employee,c.id,doc.attachmentId),{status:403});
 assert.throws(()=>s.vault.download(u.manager,c.id,doc.attachmentId),{status:403});
 assert.throws(()=>s.vault.download(u.other,c.id,doc.attachmentId),{status:404});
 assert.throws(()=>s.vault.download(u.specialist,'DA-1025',doc.attachmentId),{status:404});
 const f=s.vault.download(u.specialist,c.id,doc.attachmentId);assert.equal(f.content.toString(),'SYNTHETIC DEMO\nFictional document only.');
 assert.equal(s.detail(u.employee,c.id).documents,undefined);assert.equal(s.detail(u.manager,c.id).documents,undefined);
 const audit=s.audit(u.auditor);assert.ok(audit.some(x=>x.event==='Synthetic document downloaded'));
 assert.ok(!audit.some(x=>JSON.stringify(x).includes('Fictional document only.')));
}));
test('synthetic vault and policy survive restart and restricted attachment bytes remain retrievable',()=>{
 const dir=mkdtempSync(join(tmpdir(),'dam-vault-')),file=join(dir,'local.sqlite');let s=openStore(file);
 try{let c=get(s);s.assessmentPolicy.set(u.specialist,{version:0,requireAssessment:true,independentApproval:false});
 c=s.vault.upload(u.specialist,c.id,{...upload,version:c.version});const id=c.documents.at(-1).attachmentId;
 s.close();s=openStore(file);assert.equal(s.assessmentPolicy.get(u.specialist).requireAssessment,true);
 assert.equal(s.vault.download(u.specialist,c.id,id).content.toString(),'SYNTHETIC DEMO\nFictional document only.');}
 finally{s.close();rmSync(dir,{recursive:true,force:true})}
});
test('assessment policy and attachment API role gating, binary response and download headers',async()=>{
 const server=createServer({database:':memory:'});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 async function login(persona){const r=await fetch(base+'/api/demo-login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({persona})});return r.headers.get('set-cookie').split(';')[0]}
 async function req(path,cookie,method='GET',body){return fetch(base+'/api/'+path,{method,headers:{cookie,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined})}
 try{
  const s=await login('specialist'),e=await login('employee'),m=await login('manager');
  assert.equal((await req('assessments/policy',m)).status,403);
  const p=await (await req('assessments/policy',s)).json();
  assert.equal((await req('assessments/policy',s,'PUT',{...p,independentApproval:true})).status,200);
  const c=await (await req('cases/DA-1024',s)).json();
  assert.equal((await req('cases/DA-1024/attachments',e,'POST',{...upload,version:c.version})).status,403);
  const response=await req('cases/DA-1024/attachments',s,'POST',{...upload,version:c.version});assert.equal(response.status,201);
  const data=await response.json(),id=data.documents.at(-1).attachmentId;
  assert.equal((await req('cases/DA-1024/attachments/'+id,m)).status,403);
  assert.equal((await fetch(base+'/api/cases/DA-1024/attachments/'+id)).status,401);
  const file=await req('cases/DA-1024/attachments/'+id,s);
  assert.equal(file.status,200);assert.equal(file.headers.get('content-type'),'application/octet-stream');assert.match(file.headers.get('content-disposition'),/^attachment; filename="fixture.txt"$/);
  assert.equal(await file.text(),'SYNTHETIC DEMO\nFictional document only.');
 }finally{await new Promise(r=>server.close(r))}
});
