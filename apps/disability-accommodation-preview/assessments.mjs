const randomUUID=()=>globalThis.crypto.randomUUID();
import {date,fail,str} from './domain.mjs';
import {specialistDirectory} from './operations.mjs';

const defaultPolicy={requireAssessment:false,independentApproval:false};
const fields=[
 ['essentialDuties',1200],['functionalBarriers',1200],['employeeInput',1200],
 ['optionsConsidered',1500],['recommendedAdjustment',1200],['reviewCriteria',1200]
];
const sections=(d,required)=>Object.fromEntries(fields.map(([key,max])=>[key,str(d[key]??'',max,required)]));
function dates(c,d){
 const assessedOn=date(d.assessedOn),reviewOn=date(d.reviewOn);
 if(assessedOn<c.opened||reviewOn<assessedOn)fail('Assessment must follow intake and review must follow assessment');
 return {assessedOn,reviewOn};
}
export function createAssessmentPolicy(db,append){
 db.exec('CREATE TABLE IF NOT EXISTS assessment_policy(tenant TEXT PRIMARY KEY,version INTEGER NOT NULL,body TEXT NOT NULL)');
 const specialist=u=>{if(u.role!=='Specialist')fail('Not permitted',403)};
 function get(u){
  specialist(u);const row=db.prepare('SELECT version,body FROM assessment_policy WHERE tenant=?').get(u.tenant);
  return row?{version:row.version,...JSON.parse(row.body)}:{version:0,...defaultPolicy};
 }
 function set(u,b){
  specialist(u);
  if(!Number.isInteger(b.version)||typeof b.requireAssessment!=='boolean'||typeof b.independentApproval!=='boolean')fail('Invalid policy settings or revision');
  if(b.independentApproval&&specialistDirectory(u.tenant).length<2)fail('Independent approval requires at least two tenant specialists',409);
  db.exec('BEGIN IMMEDIATE');
  try{
   const current=get(u);if(current.version!==b.version)fail('Assessment policy changed; refresh first',409);
   const version=current.version+1,body={requireAssessment:b.requireAssessment,independentApproval:b.independentApproval};
   db.prepare('INSERT INTO assessment_policy VALUES(?,?,?) ON CONFLICT(tenant) DO UPDATE SET version=excluded.version,body=excluded.body')
      .run(u.tenant,version,JSON.stringify(body));
   append(u,'-','Assessment policy updated','Write',{version});db.exec('COMMIT');return {version,...body};
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 return {get,set};
}
export function currentAssessment(c){return c.assessments?.find(a=>a.status==='Completed')??null}
export function requireAssessment(c,policy){
 if(policy.requireAssessment&&!currentAssessment(c))fail('Complete a structured accommodation assessment before planning or approving',409);
}
export function ensureApproval(c,proposal,actor,policy){
 requireAssessment(c,policy);
 if(policy.independentApproval){
  if(!proposal.proposedBy)fail('Confirm the legacy proposal owner before independent approval',409);
  if(proposal.proposedBy===actor.id)fail('Independent approval requires a different specialist from the proposal author',403);
 }
}
export function createDraft(c,d,u,at){
 if(c.assessments.some(a=>a.status==='Draft'))fail('Complete the existing draft before starting a new assessment',409);
 const previous=currentAssessment(c);
 const item={id:randomUUID(),revision:Math.max(0,...c.assessments.map(a=>a.revision))+1,status:'Draft',
  replacesId:previous?.id??null,...dates(c,d),...sections(d,false),
  createdBy:u.id,createdByName:u.name,createdAt:at,updatedAt:at};
 c.assessments.push(item);return item;
}
export function editDraft(c,d,u,at){
 const a=c.assessments.find(x=>x.id===d.id);if(!a)fail('Assessment not found',404);
 if(a.status!=='Draft')fail('Completed assessments are immutable; create a new revision',409);
 // Any authorized specialist in the current demo tenant can revise a draft;
 // production assignment and role policy will be checked by the host.
 Object.assign(a,dates(c,d),sections(d,false),{updatedAt:at,updatedBy:u.id});
 return a;
}
export function completeDraft(c,d,u,at,policy){
 const a=c.assessments.find(x=>x.id===d.id);if(!a)fail('Assessment not found',404);
 if(a.status!=='Draft')fail('Assessment already completed or superseded',409);
 sections(a,true);dates(c,a);
 const reason=str(d.reason,1500);
 const prior=currentAssessment(c);if(prior){prior.status='Superseded';prior.supersededBy=a.id;prior.supersededAt=at}
 Object.assign(a,{status:'Completed',completedBy:u.id,completedByName:u.name,completedAt:at,completionReason:reason,policyVersion:policy.version});
 return a;
}
export function abandonDraft(c,d,u,at){
 const a=c.assessments.find(x=>x.id===d.id);if(!a)fail('Assessment not found',404);
 if(a.status!=='Draft')fail('Only a draft may be withdrawn',409);
 a.status='Withdrawn';a.withdrawnAt=at;a.withdrawnBy=u.id;a.withdrawalReason=str(d.reason,1500);return a;
}
