// Persistence-independent workflow engine. Both the server and synthetic browser preview use it.
import {types,states,priorities,transition,fail,str,date,choice} from './domain.mjs';
import {specialistDirectory,resolveOwner,recordHistory} from './operations.mjs';
import {requireAssessment,ensureApproval,createDraft,editDraft,completeDraft,abandonDraft} from './assessments.mjs';
const randomUUID=()=>globalThis.crypto.randomUUID();
export function baseCase(p,type,priority='Normal',opened='2026-12-01',review='2027-01-05'){
  const owner=specialistDirectory(p.tenant)[0];
  return {id:'DA-'+randomUUID().slice(0,8).toUpperCase(),tenant:p.tenant,employeeId:p.id,employeeName:p.name,department:p.department,site:p.site,employeeStatus:p.status??'Active',type,status:'Intake',priority,opened,review,owner:owner?.name??'Unassigned specialist',ownerId:owner?.id??null,summary:'',claimRef:'',absence:[],restrictions:[],actions:[],accommodations:[],plan:[],notes:[],documents:[],messages:[],history:[],assessments:[],hold:null,version:1};
 }
export function createCase(u,b,getPerson){if(!['Specialist','Employee'].includes(u.role))fail('Not permitted',403);
  let p=getPerson(u.tenant,u.role==='Employee'?u.id:b.employeeId);if(!p)fail('Employee not found',404);if(p.status!=='Active')fail('Inactive employee cannot open a new case',409);
  const type=choice(b.type,types);if(u.role==='Employee'&&!['Workplace accommodation','Leave / absence'].includes(type))fail('Employee portal supports accommodation and leave requests only');
  const c=baseCase(p,type,u.role==='Employee'?'Normal':choice(b.priority,priorities),date(b.opened),date(b.review));
  if(c.review<c.opened)fail('Review date cannot precede intake');c.summary=str(b.summary??'',1000,false);
  const owner=u.role==='Employee'?resolveOwner(u.tenant,null):resolveOwner(u.tenant,b.ownerId??u.id);
  c.ownerId=owner.id;c.owner=owner.name;return c}

export function validateCaseAction(u,b){
 const a=b.action,d=b.data??{};
 if(u.role!=='Specialist'&&!(u.role==='Employee'&&['message','acknowledge'].includes(a)))fail('Not permitted',403);
 if(!d||typeof d!=='object'||Array.isArray(d))fail('Action data must be an object');
}
export function applyCaseAction(u,c,b,policy){
 validateCaseAction(u,b);
 const a=b.action,d=b.data??{};
   if(b.version!==c.version)fail('Case changed. Refresh before editing.',409);
   const uid=()=>randomUUID(),at=new Date().toISOString();
   let meta={};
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
   c.version++;
   return {case:c, meta};
}
