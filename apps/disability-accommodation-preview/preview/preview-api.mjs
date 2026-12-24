// Synthetic browser-only adapter. No network, local storage, cookies, email,
// file vault or actual authentication. State is discarded on full reload.
import {demoUsers,canSee,project,fail,date} from '../domain.mjs';
import {baseCase,createCase,applyCaseAction,validateCaseAction} from '../case-engine.mjs';
import {buildWorkQueue,specialistDirectory,todayUtc,addDays} from '../operations.mjs';
import {managementReport} from '../reporting.mjs';
import {validateRows,profileFields} from '../hris-validation.mjs';
const uuid=()=>globalThis.crypto.randomUUID(), timestamp=()=>new Date().toISOString();
const digest=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(data))))).map(n=>n.toString(16).padStart(2,'0')).join('');
export function createPreviewApi(fixtures){
 const tenants=structuredClone(fixtures);let u=null,seq=0;
 const specialist=()=>{if(u.role!=='Specialist')fail('Not permitted',403)};
 const reviewer=()=>{if(!['Specialist','Auditor'].includes(u.role))fail('Not permitted',403)};
 const state=()=>tenants[u.tenant];
 const cases=()=>state().cases.filter(c=>canSee(u,c)).sort((a,b)=>a.id.localeCompare(b.id));
 const get=id=>{const c=state().cases.find(c=>c.id===id&&canSee(u,c));if(!c)fail('Case not found',404);return c};
 const append=(id,event,kind='Write',details={})=>{
  const safe={};for(const k of ['recordId','from','to','count','version','ownerId','visibility','policyVersion'])if(Object.hasOwn(details,k))safe[k]=details[k];
  state().audit.unshift({seq:++seq,case_id:id,actor:u.id,event,at:timestamp(),kind,details:safe});state().audit=state().audit.slice(0,300)
 };
 const analyze=async(records,revision)=>{
  const {rows,errors}=validateRows(records),existing=new Map(state().directory.rows.map(e=>[e.externalId,e]));
  const changes=rows.map(row=>{const old=existing.get(row.externalId),changedFields=old?profileFields.filter(f=>row[f]!==old[f]):[...profileFields];return {externalId:row.externalId,action:!old?'Create':changedFields.length?'Update':'Unchanged',changedFields}});
  const counts={create:changes.filter(c=>c.action==='Create').length,update:changes.filter(c=>c.action==='Update').length,unchanged:changes.filter(c=>c.action==='Unchanged').length};
  return {rows,errors,changes,counts,revision,digest:errors.length?null:await digest({tenant:u.tenant,revision,rows})};
 };
 const invalidate=c=>{
  for(const x of state().outbox.filter(x=>x.caseId===c.id&&x.status==='Pending review')){
   const task=x.kind==='Case task'?c.actions.find(t=>t.id===x.itemId):null;
   const valid=c.status!=='Closed'&&(x.kind==='Case review'?x.due===c.review&&x.ownerId===(c.ownerId??null):task&&!task.done&&task.due===x.due&&(task.assigneeId??null)===x.ownerId);
   if(!valid)x.status='Superseded';
  }
 };
 const reconcile=(asOf,create)=>{
  const s=state(),r=s.rules,desired=[];
  for(const c of cases().filter(c=>c.status!=='Closed')){
   const add=(kind,itemId,due,ownerId,lead)=>{
    if(!due||asOf<addDays(due,-lead))return;
    const stage=asOf>=addDays(due,r.escalationDays)?'Escalation':'Reminder';
    const key=JSON.stringify([c.id,kind,itemId,due,ownerId??null,stage]);
    desired.push({key,caseId:c.id,kind,itemId,due,ownerId:ownerId??null,stage});
   };
   if(r.reviewsEnabled)add('Case review',null,c.review,c.ownerId,r.reviewLeadDays);
   if(r.tasksEnabled)for(const t of c.actions.filter(t=>!t.done))add('Case task',t.id,t.due,t.assigneeId,r.taskLeadDays);
  }
  const keys=new Set(desired.map(e=>e.key));let added=0,reactivated=0,superseded=0;
  for(const x of s.outbox.filter(x=>x.status==='Pending review'&&!keys.has(x.key))){x.status='Superseded';superseded++}
  if(create)for(const e of desired){const old=s.outbox.find(x=>x.key===e.key);if(!old){s.outbox.push({...e,id:uuid(),status:'Pending review',queuedAt:timestamp(),reviewedAt:null});added++}else if(old.status==='Superseded'){old.status='Pending review';old.queuedAt=timestamp();reactivated++}}
  return {added,reactivated,superseded,eligible:desired.length};
 };
 async function dispatch(path,method='GET',b={}){
  const url=new URL(path,'https://preview.invalid/'),p=url.pathname.slice(1),asOf=url.searchParams.get('asOf')??todayUtc();
  if(p==='demo-login'&&method==='POST'){if(!Object.hasOwn(demoUsers,b.persona))fail('Unknown demo persona');u=demoUsers[b.persona];return u}
  if(p==='logout'&&method==='POST'){u=null;return {}}
  if(!u)fail('Select a synthetic persona',401);
  const s=state();
  if(p==='me'&&method==='GET')return u;
  if(p==='people'&&method==='GET')return u.role==='Specialist'?s.directory.rows.filter(e=>e.status==='Active'):[];
  if(p==='specialists'&&method==='GET')return u.role==='Specialist'?specialistDirectory(u.tenant):[];
  if(p==='cases'&&method==='GET'){const list=cases();append('-','Case register viewed','Read',{count:list.length});return list.map(c=>project(u,c))}
  if(p==='cases'&&method==='POST'){const c=createCase(u,b,(_,id)=>s.directory.rows.find(e=>e.id===id));s.cases.push(c);append(c.id,'Case created','Write',{version:c.version});return project(u,c)}
  const match=p.match(/^cases\/([A-Z0-9-]+)$/);
  if(match&&method==='GET'){const c=get(match[1]);append(c.id,'Case viewed','Read',{version:c.version});return project(u,c)}
  if(match&&method==='PATCH'){
   validateCaseAction(u,b);const before=get(match[1]),c=structuredClone(before);
   const {meta}=applyCaseAction(u,c,b,u.role==='Specialist'?s.policy:null);
   s.cases[s.cases.indexOf(before)]=c;invalidate(c);append(c.id,b.action,'Write',{...meta,version:c.version});return project(u,c)
  }
  if(p==='work-queue'&&method==='GET'){specialist();const q=buildWorkQueue(cases(),u,asOf,s.policy);append('-','Work queue viewed','Read',{count:q.rows.length});return q}
  if(p==='reports/management'&&method==='GET'){reviewer();const r=managementReport(cases(),asOf);append('-','Management report viewed','Read',{count:r.totals.cases});return r}
  if(p==='audit'&&method==='GET'){reviewer();return s.audit}
  if(p==='assessments/policy'){specialist();
   if(method==='GET')return s.policy;
   if(method==='PUT'){
    if(!Number.isInteger(b.version)||typeof b.requireAssessment!=='boolean'||typeof b.independentApproval!=='boolean')fail('Invalid policy settings or revision');
    if(b.independentApproval&&specialistDirectory(u.tenant).length<2)fail('Independent approval requires at least two tenant specialists',409);
    if(b.version!==s.policy.version)fail('Assessment policy changed; refresh first',409);
    s.policy={version:b.version+1,requireAssessment:b.requireAssessment,independentApproval:b.independentApproval};append('-','Assessment policy updated','Write',{version:s.policy.version});return s.policy;
   }
  }
  if(p==='hris/directory'&&method==='GET'){specialist();append('-','HRIS directory viewed','Read',{count:s.directory.rows.length});return s.directory}
  if(p==='hris/history'&&method==='GET'){specialist();return s.imports.slice(0,20)}
  if(p==='hris/preview'&&method==='POST'){specialist();const {rows,...r}=await analyze(b.records,s.directory.revision);return r}
  if(p==='hris/apply'&&method==='POST'){
   specialist();const actor=u;if(!Number.isInteger(b.revision)||b.revision<1||typeof b.digest!=='string'||!/^[0-9a-f]{64}$/.test(b.digest))fail('A valid preview revision and digest are required');
   const check=await analyze(b.records,b.revision);if(u!==actor)fail('Persona changed; preview again',409);
   if(check.errors.length)fail('Import has validation errors; preview again');if(check.digest!==b.digest)fail('Import differs from the preview',409);
   const old=s.imports.find(x=>x.digest===b.digest);if(old)return {...old,replayed:true};
   if(s.directory.revision!==b.revision)fail('Employee directory changed; preview again',409);
   let casesUpdated=0;for(const [i,row] of check.rows.entries()){
    const action=check.changes[i].action;if(action==='Unchanged')continue;
    if(action==='Create'){s.directory.rows.push({...row,id:'EMP-'+uuid(),tenant:u.tenant});continue}
    const employee=s.directory.rows.find(e=>e.externalId===row.externalId);Object.assign(employee,row);
    for(const c of s.cases.filter(c=>c.employeeId===employee.id)){
     Object.assign(c,{employeeName:row.name,department:row.department,site:row.site,employeeStatus:row.status});c.version++;casesUpdated++;append(c.id,'Employee reference synchronized','Write',{version:c.version});
    }
   }
   s.directory.rows.sort((a,b)=>a.externalId.localeCompare(b.externalId));s.directory.revision+=Number(check.counts.create+check.counts.update>0);
   const receipt={digest:b.digest,revision:s.directory.revision,counts:check.counts,casesUpdated,appliedAt:timestamp(),replayed:false};s.imports.unshift(receipt);append('-','HRIS import applied','Write',{count:check.rows.length,version:receipt.revision});return receipt;
  }
  if(p==='reminders/rules'){specialist();
   if(method==='GET')return s.rules;
   if(method==='PUT'){
    if(b.version!==s.rules.version)fail('Reminder rules changed; refresh first',409);
    if(typeof b.reviewsEnabled!=='boolean'||typeof b.tasksEnabled!=='boolean')fail('Reminder switches must be boolean');
    for(const [k,min] of [['reviewLeadDays',0],['taskLeadDays',0],['escalationDays',1]])if(!Number.isInteger(b[k])||b[k]<min||b[k]>30)fail('Reminder day settings are outside allowed range');
    s.rules={version:b.version+1,reviewsEnabled:b.reviewsEnabled,tasksEnabled:b.tasksEnabled,reviewLeadDays:b.reviewLeadDays,taskLeadDays:b.taskLeadDays,escalationDays:b.escalationDays};
    const changes=reconcile(todayUtc(),false);append('-','Reminder rules updated','Write',{version:s.rules.version,count:changes.superseded});return s.rules;
   }
  }
  if(p==='reminders/outbox'&&method==='GET'){specialist();const order={'Pending review':0,Reviewed:1,Superseded:2};return [...s.outbox].sort((a,b)=>order[a.status]-order[b.status]||a.due.localeCompare(b.due)).slice(0,500)}
  if(p==='reminders/generate'&&method==='POST'){specialist();const d=date(b.asOf??todayUtc()),counts=reconcile(d,true);append('-','Reminder outbox generated','Write',{count:counts.added+counts.reactivated});return {asOf:d,...counts}}
  const review=p.match(/^reminders\/outbox\/([a-f0-9-]+)\/review$/);
  if(review&&method==='POST'){specialist();const x=s.outbox.find(x=>x.id===review[1]);if(!x)fail('Reminder not found',404);if(x.status!=='Pending review')fail('Reminder is no longer pending',409);x.status='Reviewed';x.reviewedAt=timestamp();append(x.caseId,'Reminder reviewed','Write',{recordId:x.id,to:'Reviewed'});return {id:x.id,status:x.status}}
  fail('Not available in this browser-only preview',404);
 }
 return async (...args)=>structuredClone(await dispatch(...args));
}
