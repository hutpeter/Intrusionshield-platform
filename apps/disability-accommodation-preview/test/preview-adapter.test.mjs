import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../store.mjs';
import {demoUsers} from '../domain.mjs';
import {createPreviewApi} from '../preview/preview-api.mjs';
function preview(){
 const store=openStore(':memory:');const f={};
 try{for(const u of [demoUsers.specialist,demoUsers.other])f[u.tenant]={cases:store.list(u),directory:store.hris.directory(u),policy:store.assessmentPolicy.get(u),rules:store.reminders.rules(u),audit:[],outbox:[],imports:[]}}finally{store.close()}
 return createPreviewApi(f);
}
const login=(api,persona='specialist')=>api('demo-login','POST',{persona});
test('browser preview role projections, authentication and tenant navigation',async()=>{
 const a=preview();await assert.rejects(a('cases'),{status:401});await login(a);assert.equal((await a('cases')).length,5);
 await login(a,'manager');const cs=await a('cases');assert.equal(cs.length,2);assert.ok(cs.every(c=>!('notes'in c)&&!('restrictions'in c)));
 await assert.rejects(a('cases/DA-1025'),{status:404});await assert.rejects(a('audit'),{status:403});
 await login(a,'employee');assert.equal((await a('cases')).length,1);
 await login(a,'other');assert.equal((await a('cases')).length,1);await assert.rejects(a('cases/DA-1024'),{status:404});
});
test('browser preview uses case engine and enforces versions and employee restrictions',async()=>{
 const a=preview();await login(a);let c=await a('cases/DA-1024');
 const original=c.version;c=await a('cases/'+c.id,'PATCH',{version:c.version,action:'message',data:{visibility:'Internal',text:'Synthetic confidential test'}});
 await assert.rejects(a('cases/'+c.id,'PATCH',{version:original,action:'claim',data:{reference:'x'}}),{status:409});
 await login(a,'employee');c=await a('cases/'+c.id);assert.equal(c.messages.length,0);
 await assert.rejects(a('cases/'+c.id,'PATCH',{version:c.version,action:'note',data:{text:'synthetic'}}),{status:403});
 c=await a('cases/'+c.id,'PATCH',{version:c.version,action:'message',data:{text:'Synthetic employee request'}});
 assert.equal(c.messages.length,1);await login(a);assert.equal((await a('cases/'+c.id)).messages.length,2);
});
test('browser preview policy blocks planning and independent self-approval',async()=>{
 const a=preview();await login(a);await a('assessments/policy','PUT',{version:0,requireAssessment:true,independentApproval:true});
 let c=await a('cases/DA-1025');await assert.rejects(a('cases/'+c.id,'PATCH',{version:c.version,action:'transition',data:{status:'Planning',reason:'test'}}),{status:409});
 const sections=Object.fromEntries(['essentialDuties','functionalBarriers','employeeInput','optionsConsidered','recommendedAdjustment','reviewCriteria'].map(k=>[k,'Synthetic test']));
 c=await a('cases/'+c.id,'PATCH',{version:c.version,action:'assessmentDraft',data:{assessedOn:c.opened,reviewOn:c.review,...sections}});
 c=await a('cases/'+c.id,'PATCH',{version:c.version,action:'completeAssessment',data:{id:c.assessments[0].id,reason:'Synthetic completion'}});
 c=await a('cases/'+c.id,'PATCH',{version:c.version,action:'accommodation',data:{title:'Synthetic schedule',start:c.opened,end:c.review}});
 const id=c.accommodations[0].id;await assert.rejects(a('cases/'+c.id,'PATCH',{version:c.version,action:'accommodationStatus',data:{id,status:'Approved',reason:'Test'}}),{status:403});
 await login(a,'specialist2');c=await a('cases/'+c.id,'PATCH',{version:c.version,action:'accommodationStatus',data:{id,status:'Approved',reason:'Independent review'}});assert.equal(c.accommodations[0].status,'Approved');
});
test('browser preview HRIS dry-run, digest, apply, replay and linked case refresh',async()=>{
 const a=preview();await login(a);const records=[{externalId:'EMP-0001',name:'Synthetic renamed',department:'Finance',site:'Central campus',status:'Active'}];
 const p=await a('hris/preview','POST',{records});assert.equal(p.counts.update,1);assert.equal((await a('cases/DA-1024')).employeeName,'Alex Rivera');
 await assert.rejects(a('hris/apply','POST',{records:[{...records[0],department:'Other'}],digest:p.digest,revision:p.revision}),{status:409});
 const receipt=await a('hris/apply','POST',{records,digest:p.digest,revision:p.revision});assert.equal(receipt.casesUpdated,1);
 assert.equal((await a('cases/DA-1024')).employeeName,'Synthetic renamed');assert.equal((await a('hris/apply','POST',{records,digest:p.digest,revision:p.revision})).replayed,true);
 await login(a,'manager');assert.equal((await a('cases')).length,1);
});
test('preview reminders deduplicate and invalidate, reporting and fresh session reset',async()=>{
 const a=preview();await login(a);const b=await a('reminders/generate','POST',{asOf:'2026-12-30'});assert.ok(b.added>0);
 assert.equal((await a('reminders/generate','POST',{asOf:'2026-12-30'})).added,0);
 const row=(await a('reminders/outbox')).find(x=>x.kind==='Case task'&&x.caseId==='DA-1024');const c=await a('cases/DA-1024');
 await a('cases/'+c.id,'PATCH',{version:c.version,action:'completeTask',data:{id:row.itemId}});assert.equal((await a('reminders/outbox')).find(x=>x.id===row.id).status,'Superseded');
 assert.equal((await a('reports/management?asOf=2026-12-30')).totals.cases,5);
 const newApi=preview();await login(newApi);assert.equal((await newApi('reminders/outbox')).length,0);
});
