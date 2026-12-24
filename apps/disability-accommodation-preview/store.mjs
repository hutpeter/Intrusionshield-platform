import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {people,demoUsers,types,states,priorities,canSee,project,transition,fail,str,date,choice} from './domain.mjs';
import {specialistDirectory,normalizeCase,resolveOwner,recordHistory,buildWorkQueue,todayUtc} from './operations.mjs';
import {createHris} from './hris.mjs';
import {createReminders} from './reminders.mjs';
import {managementReport} from './reporting.mjs';
import {createAssessmentPolicy,requireAssessment,ensureApproval,createDraft,editDraft,completeDraft,abandonDraft} from './assessments.mjs';
import {createSyntheticVault} from './synthetic-vault.mjs';

export function openStore(filename='ruby-demo.sqlite'){
 const db=new DatabaseSync(filename);
 db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS cases(tenant TEXT NOT NULL,id TEXT NOT NULL,version INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(tenant,id));
 CREATE TABLE IF NOT EXISTS audit(tenant TEXT NOT NULL,seq INTEGER PRIMARY KEY AUTOINCREMENT,case_id TEXT NOT NULL,actor TEXT NOT NULL,event TEXT NOT NULL,at TEXT NOT NULL);`);
 // Additive, restart-safe migration of the local demo audit table.
 const cols=new Set(db.prepare('PRAGMA table_info(audit)').all().map(c=>c.name));
 if(!cols.has('kind')) db.exec("ALTER TABLE audit ADD COLUMN kind TEXT NOT NULL DEFAULT 'Write'");
 if(!cols.has('details')) db.exec("ALTER TABLE audit ADD COLUMN details TEXT NOT NULL DEFAULT '{}'");
 const get=(t,id)=>{const r=db.prepare('SELECT body FROM cases WHERE tenant=? AND id=?').get(t,id);return r&&normalizeCase(JSON.parse(r.body))};
 function append(u,id,event,kind='Write',details={}){
  // Only allow structural metadata; no message, reason or note body.
  const safe={}; for(const k of ['recordId','from','to','count','version','ownerId','visibility','policyVersion']) {
   if(Object.hasOwn(details,k)) safe[k]=details[k];
  }
  db.prepare('INSERT INTO audit(tenant,case_id,actor,event,at,kind,details) VALUES(?,?,?,?,?,?,?)')
    .run(u.tenant,id,u.id,event,new Date().toISOString(),kind,JSON.stringify(safe));
 }
 // Employee reference changes follow the authoritative roster, without
 // rewriting case evidence or decision history. Manager department access
 // follows the refreshed department even for historical cases.
 function syncCases(u,employee){
  let count=0;
  for(const row of db.prepare('SELECT body FROM cases WHERE tenant=?').all(u.tenant)){
   const c=normalizeCase(JSON.parse(row.body));
   if(c.employeeId!==employee.id)continue;
   if(c.employeeName===employee.name&&c.department===employee.department&&c.site===employee.site&&(c.employeeStatus??'Active')===employee.status)continue;
   c.employeeName=employee.name;c.department=employee.department;c.site=employee.site;c.employeeStatus=employee.status;c.version++;
   db.prepare('UPDATE cases SET version=?,body=? WHERE tenant=? AND id=?').run(c.version,JSON.stringify(c),u.tenant,c.id);
   append(u,c.id,'Employee reference synchronized','Write',{version:c.version});count++;
  }
  return count;
 }
 const hris=createHris(db,people,append,syncCases);
 const reminders=createReminders(db,append,rawCases);
 const assessmentPolicy=createAssessmentPolicy(db,append);
 const vault=createSyntheticVault(db,{getCase:get,append,saveCase(u,c){
  db.prepare('UPDATE cases SET version=?,body=? WHERE tenant=? AND id=?').run(c.version,JSON.stringify(c),u.tenant,c.id);
 }});
 function insert(u,c){db.exec('BEGIN IMMEDIATE');try{db.prepare('INSERT INTO cases VALUES(?,?,?,?)').run(c.tenant,c.id,c.version,JSON.stringify(c));append(u,c.id,'Case created','Write',{version:c.version});db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}return c}
 function base(p,type,priority='Normal',opened='2026-12-01',review='2027-01-05'){
  const owner=specialistDirectory(p.tenant)[0];
  return {id:'DA-'+randomUUID().slice(0,8).toUpperCase(),tenant:p.tenant,employeeId:p.id,employeeName:p.name,department:p.department,site:p.site,employeeStatus:p.status??'Active',type,status:'Intake',priority,opened,review,owner:owner?.name??'Unassigned specialist',ownerId:owner?.id??null,summary:'',claimRef:'',absence:[],restrictions:[],actions:[],accommodations:[],plan:[],notes:[],documents:[],messages:[],history:[],assessments:[],hold:null,version:1};
 }
 const fixtures=[
 ['DA-1024','e1',types[2],'Planning','High','2026-12-03','2026-12-28'],
 ['DA-1025','e2',types[0],'Assessment','Normal','2026-12-09','2026-12-29'],
 ['DA-1026','e3',types[3],'Active','High','2026-11-24','2027-01-04'],
 ['DA-1027','e4',types[1],'Monitoring','Normal','2026-10-15','2027-01-05'],
 ['DA-1028','e5',types[4],'Intake','Normal','2026-12-21','2026-12-30'],
 ['DA-2024','e6',types[2],'Assessment','Normal','2026-12-18','2027-01-05']];
 if(!db.prepare('SELECT COUNT(*) AS n FROM cases').get().n){
  for(const [id,eid,t,s,p,o,r] of fixtures){const seed=people.find(x=>x.id===eid),person=hris.get(seed.tenant,eid),c=base(person,t,p,o,r);Object.assign(c,{id,status:s,summary:'Synthetic example for workflow testing only.'});
   if(s==='Planning'||s==='Active'||s==='Monitoring'){c.accommodations.push({id:randomUUID(),title:'Adjusted schedule',start:'2026-12-15',end:'2027-01-31',status:s==='Planning'?'Proposed':'Implemented'});c.plan.push({id:randomUUID(),start:'2026-12-15',end:'2027-01-05',percent:50,status:s==='Planning'?'Proposed':s==='Active'?'Approved':'Completed'});}
   if(id==='DA-1025'){c.ownerId='s3';c.owner='Jamie Park'}
   if(id==='DA-1028'){c.ownerId=null;c.owner='Unassigned specialist'}
   c.actions.push({id:randomUUID(),title:'Review progress with employee',due:r,done:false,visibility:'Employee',assigneeId:c.ownerId,assigneeName:c.owner});
   if(eid==='e1'){c.restrictions.push({id:randomUUID(),text:'Functional limits recorded by specialist (synthetic)',review:r});c.notes.push({id:randomUUID(),text:'Restricted synthetic specialist note',at:o,author:'Morgan Ellis'});c.documents.push({id:randomUUID(),title:'Functional abilities form',classification:'Restricted medical',date:o});}
   insert(person.tenant==='north'?demoUsers.specialist:demoUsers.other,c);
  }
 }
 function rawCases(u){return db.prepare('SELECT body FROM cases WHERE tenant=? ORDER BY id').all(u.tenant).map(r=>normalizeCase(JSON.parse(r.body))).filter(c=>canSee(u,c))}
 function list(u){const rows=rawCases(u);append(u,'-','Case register viewed','Read',{count:rows.length});return rows.map(c=>project(u,c))}
 function detail(u,id){let c=get(u.tenant,id);if(!c||!canSee(u,c))fail('Case not found',404);append(u,id,'Case viewed','Read',{version:c.version});return project(u,c)}
 function create(u,b){if(!['Specialist','Employee'].includes(u.role))fail('Not permitted',403);
  let p=hris.get(u.tenant,u.role==='Employee'?u.id:b.employeeId);if(!p)fail('Employee not found',404);if(p.status!=='Active')fail('Inactive employee cannot open a new case',409);
  const type=choice(b.type,types);if(u.role==='Employee'&&!['Workplace accommodation','Leave / absence'].includes(type))fail('Employee portal supports accommodation and leave requests only');
  const c=base(p,type,u.role==='Employee'?'Normal':choice(b.priority,priorities),date(b.opened),date(b.review));
  if(c.review<c.opened)fail('Review date cannot precede intake');c.summary=str(b.summary??'',1000,false);
  const owner=u.role==='Employee'?resolveOwner(u.tenant,null):resolveOwner(u.tenant,b.ownerId??u.id);
  c.ownerId=owner.id;c.owner=owner.name;return project(u,insert(u,c))}
 function update(u,id,b){
  const a=b.action,d=b.data??{};
  if(u.role!=='Specialist'&&!(u.role==='Employee'&&['message','acknowledge'].includes(a)))fail('Not permitted',403);
  if(!d||typeof d!=='object'||Array.isArray(d))fail('Action data must be an object');
  db.exec('BEGIN IMMEDIATE');
  try{
   let c=get(u.tenant,id);if(!c||!canSee(u,c))fail('Case not found',404);
   if(b.version!==c.version)fail('Case changed. Refresh before editing.',409);
   const uid=()=>randomUUID(),at=new Date().toISOString();
   let meta={};
   const policy=u.role==='Specialist'?assessmentPolicy.get(u):null;
   if(c.status==='Closed'&&!(a==='transition'&&d.status==='Assessment'))fail('Closed case must be reopened before editing',409);
   if(c.hold&&['transition','accommodationStatus','phaseStatus','completeAssessment'].includes(a))fail('Resume the case before making workflow decisions',409);
   const item=(arr)=>{let x=arr.find(x=>x.id===d.id);if(!x)fail('Record not found',404);return x};
   const history=(kind,x,from,to,reason)=>{recordHistory(c,u,kind,x?.id,from,to,reason,at);meta={recordId:x?.id??null,from,to}};
   switch(a){
    case 'transition': {const from=c.status;const to=choice(d.status,states);if(['Planning','Active'].includes(to))requireAssessment(c,policy);transition(c,to);history('Case stage',null,from,c.status,d.reason);c.history.at(-1).policyVersion=policy.version;meta.policyVersion=policy.version;break}
    case 'review':{const review=date(d.review);if(review<c.opened)fail('Review date cannot precede intake');
     const oldReview=c.review,oldPriority=c.priority;c.review=review;c.priority=choice(d.priority,priorities);
     if(oldReview!==c.review||oldPriority!==c.priority)history('Review changed',null,oldReview+' / '+oldPriority,c.review+' / '+c.priority,d.reason);break}
    case 'assign':{const from=c.ownerId;const newOwner=resolveOwner(u.tenant,d.ownerId);if(from===newOwner.id)fail('Case already assigned to that owner',409);
     history('Case assignment',null,from,newOwner.id,d.reason);c.ownerId=newOwner.id;c.owner=newOwner.name;meta.ownerId=c.ownerId;break}
    case 'hold':{if(c.hold)fail('Case is already on hold',409);const reason=str(d.reason,1500);c.hold={reason,at,actorId:u.id,actorName:u.name};history('Case hold',null,'Working','On hold',reason);break}
    case 'resume':{if(!c.hold)fail('Case is not on hold',409);history('Case hold',null,'On hold','Working',d.reason);c.hold=null;break}
    case 'task':{const who=resolveOwner(u.tenant,d.assigneeId??c.ownerId);const x={id:uid(),title:str(d.title),due:date(d.due),done:false,visibility:choice(d.visibility,['Employee','Internal']),assigneeId:who.id,assigneeName:who.name};c.actions.push(x);meta={recordId:x.id,visibility:x.visibility,ownerId:x.assigneeId};break}
    case 'completeTask':{const x=item(c.actions);if(x.done)fail('Task already completed',409);x.done=true;x.completedAt=at;x.completedBy=u.id;meta={recordId:x.id,from:'Open',to:'Completed'};break}
    case 'taskAssign':{const x=item(c.actions);if(x.done)fail('Completed task cannot be reassigned',409);const owner=resolveOwner(u.tenant,d.assigneeId);if(owner.id===x.assigneeId)fail('Task already assigned',409);history('Task assignment',x,x.assigneeId,owner.id,d.reason);x.assigneeId=owner.id;x.assigneeName=owner.name;meta.ownerId=owner.id;break}
    case 'assessmentDraft':{const x=createDraft(c,d,u,at);meta={recordId:x.id,to:x.status};break}
    case 'assessmentEdit':{const x=editDraft(c,d,u,at);meta={recordId:x.id};break}
    case 'completeAssessment':{const x=completeDraft(c,d,u,at,policy);history('Structured assessment',x,'Draft','Completed',d.reason);meta.policyVersion=policy.version;break}
    case 'withdrawAssessment':{const x=abandonDraft(c,d,u,at);history('Structured assessment',x,'Draft','Withdrawn',d.reason);break}
    case 'confirmProposalOwner':{const arr=choice(d.kind,['accommodation','phase'])==='accommodation'?c.accommodations:c.plan;const x=item(arr);
     if(x.status!=='Proposed'||x.proposedBy)fail('Only an unattributed legacy proposal can have its owner confirmed',409);
     history('Legacy proposal ownership confirmed',x,null,u.id,d.reason);x.proposedBy=u.id;x.proposedByName=u.name;x.proposalOwnerConfirmedAt=at;break}
    case 'accommodation':{const start=date(d.start),end=date(d.end);if(end<start)fail('End must not precede start');const x={id:uid(),title:str(d.title),start,end,status:'Proposed',proposedBy:u.id,proposedByName:u.name,proposedAt:at};c.accommodations.push(x);meta={recordId:x.id,to:x.status};break}
    case 'accommodationStatus':{const x=item(c.accommodations),next={Proposed:['Approved','Declined'],Approved:['Implemented','Declined'],Implemented:[],Declined:[]};if(!next[x.status].includes(d.status))fail('Invalid accommodation decision',409);if(d.status==='Approved')ensureApproval(c,x,u,policy);history('Accommodation',x,x.status,d.status,d.reason);c.history.at(-1).policyVersion=policy.version;meta.policyVersion=policy.version;x.status=d.status;break}
    case 'phase':{const start=date(d.start),end=date(d.end),percent=Number(d.percent);if(end<start||!Number.isInteger(percent)||percent<1||percent>100)fail('Invalid phase dates or work percentage');if(c.plan.some(x=>x.status!=='Cancelled'&&x.start<=end&&x.end>=start))fail('Return-to-work phases cannot overlap',409);const x={id:uid(),start,end,percent,status:'Proposed',proposedBy:u.id,proposedByName:u.name,proposedAt:at};c.plan.push(x);meta={recordId:x.id,to:x.status};break}
    case 'phaseStatus':{const x=item(c.plan),next={Proposed:['Approved','Cancelled'],Approved:['Completed','Cancelled'],Completed:[],Cancelled:[]};if(!next[x.status].includes(d.status))fail('Invalid phase decision',409);if(d.status==='Approved')ensureApproval(c,x,u,policy);history('Return-to-work phase',x,x.status,d.status,d.reason);c.history.at(-1).policyVersion=policy.version;meta.policyVersion=policy.version;x.status=d.status;break}
    case 'acknowledge':{if(u.role!=='Employee')fail('Only the employee may acknowledge an arrangement',403);
     const arr=choice(d.kind,['accommodation','phase'])==='accommodation'?c.accommodations:c.plan;const x=item(arr);
     if(!['Approved','Implemented','Completed'].includes(x.status)||x.acknowledgement)fail('Arrangement cannot be acknowledged',409);
     x.acknowledgement={actorId:u.id,at};meta={recordId:x.id,to:'Acknowledged'};break}
    case 'message':{const visibility=u.role==='Employee'?'Employee':choice(d.visibility,['Employee','Internal']);
     const x={id:uid(),text:str(d.text,2000),visibility,authorId:u.id,authorName:u.name,at};c.messages.push(x);meta={recordId:x.id,visibility};break}
    case 'note':{const x={id:uid(),text:str(d.text,3000),at,author:u.name};c.notes.push(x);meta={recordId:x.id};break}
    case 'restriction':{const x={id:uid(),text:str(d.text,500),review:date(d.review)};c.restrictions.push(x);meta={recordId:x.id};break}
    case 'absence':{const start=date(d.start),end=date(d.end);if(end<start)fail('Invalid absence period');const x={id:uid(),start,end,kind:choice(d.kind,['Disability leave','Workplace injury','Other leave'])};c.absence.push(x);meta={recordId:x.id};break}
    case 'claim':c.claimRef=str(d.reference,100,false);break;
    case 'document':{const x={id:uid(),title:str(d.title,180),classification:choice(d.classification,['Restricted medical','Administrative']),date:date(d.date)};c.documents.push(x);meta={recordId:x.id};break}
    default:fail('Unknown action');
   }
   c.version++;db.prepare('UPDATE cases SET version=?,body=? WHERE tenant=? AND id=?').run(c.version,JSON.stringify(c),u.tenant,id);
   reminders.invalidate(u,c);append(u,id,a,'Write',{...meta,version:c.version});db.exec('COMMIT');return project(u,c);
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 function audit(u){if(!['Specialist','Auditor'].includes(u.role))fail('Not permitted',403);return db.prepare('SELECT seq,case_id,actor,event,at,kind,details FROM audit WHERE tenant=? ORDER BY seq DESC LIMIT 300').all(u.tenant).map(r=>({...r,details:JSON.parse(r.details)}))}
 function queue(u,asOf=todayUtc()){if(u.role!=='Specialist')fail('Not permitted',403);const q=buildWorkQueue(rawCases(u),u,asOf,assessmentPolicy.get(u));append(u,'-','Work queue viewed','Read',{count:q.rows.length});return q;}
 function report(u,asOf=todayUtc()){if(!['Specialist','Auditor'].includes(u.role))fail('Not permitted',403);const data=managementReport(rawCases(u),asOf);append(u,'-','Management report viewed','Read',{count:data.totals.cases});return data;}
 return {list,detail,create,update,audit,queue,report,hris,reminders,assessmentPolicy,vault,close:()=>db.close(),
  people:u=>u.role==='Specialist'?hris.list(u.tenant).filter(p=>p.status==='Active'):[],specialists:u=>u.role==='Specialist'?specialistDirectory(u.tenant):[]};
}
