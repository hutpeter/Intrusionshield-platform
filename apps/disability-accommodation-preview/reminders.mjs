import {createHash,randomUUID} from 'node:crypto';
import {date,fail} from './domain.mjs';
import {addDays,todayUtc} from './operations.mjs';

const defaults={reviewsEnabled:true,tasksEnabled:true,reviewLeadDays:7,taskLeadDays:3,escalationDays:3};
function validateRules(input){
 const out={};
 for(const k of ['reviewsEnabled','tasksEnabled']){
  if(typeof input[k]!=='boolean')fail('Reminder switches must be boolean');
  out[k]=input[k];
 }
 for(const [k,min,max] of [['reviewLeadDays',0,30],['taskLeadDays',0,30],['escalationDays',1,30]]){
  if(!Number.isInteger(input[k])||input[k]<min||input[k]>max)fail('Reminder day settings are outside allowed range');
  out[k]=input[k];
 }
 return out;
}
function planned(cases,rules,asOf){
 const entries=[];
 for(const c of cases.filter(c=>c.status!=='Closed')){
  const add=(kind,itemId,due,ownerId,lead)=>{
   if(!due||asOf<addDays(due,-lead))return;
   const stage=asOf>=addDays(due,rules.escalationDays)?'Escalation':'Reminder';
   const key=createHash('sha256').update(JSON.stringify([c.id,kind,itemId,due,ownerId??null,stage])).digest('hex');
   entries.push({key,caseId:c.id,kind,itemId,due,ownerId:ownerId??null,stage});
  };
  if(rules.reviewsEnabled)add('Case review',null,c.review,c.ownerId,rules.reviewLeadDays);
  if(rules.tasksEnabled)for(const task of c.actions.filter(t=>!t.done))add('Case task',task.id,task.due,task.assigneeId,rules.taskLeadDays);
 }
 return entries;
}

export function createReminders(db,append,rawCases){
 db.exec(`
 CREATE TABLE IF NOT EXISTS reminder_rules(tenant TEXT PRIMARY KEY,version INTEGER NOT NULL,body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS reminder_outbox(tenant TEXT NOT NULL,key TEXT NOT NULL,id TEXT NOT NULL,case_id TEXT NOT NULL,kind TEXT NOT NULL,item_id TEXT,due TEXT NOT NULL,owner_id TEXT,stage TEXT NOT NULL,status TEXT NOT NULL,queued_at TEXT NOT NULL,reviewed_at TEXT,reviewed_by TEXT,PRIMARY KEY(tenant,key),UNIQUE(tenant,id));
 `);
 const specialist=u=>{if(u.role!=='Specialist')fail('Not permitted',403)};
 function rules(u){
  specialist(u);let r=db.prepare('SELECT version,body FROM reminder_rules WHERE tenant=?').get(u.tenant);
  return r?{version:r.version,...JSON.parse(r.body)}:{version:0,...defaults};
 }
 function setRules(u,input){
  specialist(u);if(!Number.isInteger(input.version))fail('Rule version is required');
  const body=validateRules(input);
  db.exec('BEGIN IMMEDIATE');
  try{
   const before=rules(u);
   if(before.version!==input.version)fail('Reminder rules changed; refresh first',409);
   const version=before.version+1;
   db.prepare('INSERT INTO reminder_rules VALUES(?,?,?) ON CONFLICT(tenant) DO UPDATE SET version=excluded.version,body=excluded.body')
     .run(u.tenant,version,JSON.stringify(body));
   // Recompute from current case obligations so disabled rules or shortened
   // lead windows cannot leave obsolete pending entries.
   const newRules={version,...body};
   const changes=reconcile(u,newRules,todayUtc(),false);
   append(u,'-','Reminder rules updated','Write',{version,count:changes.superseded});
   db.exec('COMMIT');return newRules;
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 function reconcile(u,r,asOf,create){
  const desired=planned(rawCases(u),r,asOf),keys=new Set(desired.map(e=>e.key));
  const pending=db.prepare("SELECT key FROM reminder_outbox WHERE tenant=? AND status='Pending review'").all(u.tenant);
  let superseded=0,added=0,reactivated=0;
  for(const x of pending.filter(x=>!keys.has(x.key))){
   db.prepare("UPDATE reminder_outbox SET status='Superseded' WHERE tenant=? AND key=?").run(u.tenant,x.key);superseded++;
  }
  if(create)for(const e of desired){
   const old=db.prepare('SELECT status FROM reminder_outbox WHERE tenant=? AND key=?').get(u.tenant,e.key);
   if(!old){
    db.prepare('INSERT INTO reminder_outbox(tenant,key,id,case_id,kind,item_id,due,owner_id,stage,status,queued_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
     .run(u.tenant,e.key,randomUUID(),e.caseId,e.kind,e.itemId,e.due,e.ownerId,e.stage,'Pending review',new Date().toISOString());added++;
   } else if(old.status==='Superseded'){
    db.prepare("UPDATE reminder_outbox SET status='Pending review',queued_at=? WHERE tenant=? AND key=?").run(new Date().toISOString(),u.tenant,e.key);reactivated++;
   }
  }
  return {added,reactivated,superseded,eligible:desired.length};
 }
 function generate(u,input={}){
  specialist(u);const asOf=date(input.asOf??todayUtc());
  db.exec('BEGIN IMMEDIATE');
  try{
   const counts=reconcile(u,rules(u),asOf,true);
   append(u,'-','Reminder outbox generated','Write',{count:counts.added+counts.reactivated});
   db.exec('COMMIT');return {asOf,...counts};
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 // Called inside the case transaction: suppress pending reminders when the
 // associated obligation is completed, reassigned, rescheduled or closed.
 function invalidate(u,c){
  const pending=db.prepare("SELECT key,kind,item_id,due,owner_id FROM reminder_outbox WHERE tenant=? AND case_id=? AND status='Pending review'").all(u.tenant,c.id);
  for(const r of pending){
   const t=r.kind==='Case task'?c.actions.find(x=>x.id===r.item_id):null;
   const valid=c.status!=='Closed'&&(r.kind==='Case review'?c.review===r.due&&(c.ownerId??null)===r.owner_id:
     t&&!t.done&&t.due===r.due&&(t.assigneeId??null)===r.owner_id);
   if(!valid)db.prepare("UPDATE reminder_outbox SET status='Superseded' WHERE tenant=? AND key=?").run(u.tenant,r.key);
  }
 }
 function list(u){
  specialist(u);
  return db.prepare('SELECT id,case_id AS caseId,kind,item_id AS itemId,due,owner_id AS ownerId,stage,status,queued_at AS queuedAt,reviewed_at AS reviewedAt FROM reminder_outbox WHERE tenant=? ORDER BY CASE status WHEN \'Pending review\' THEN 0 WHEN \'Reviewed\' THEN 1 ELSE 2 END, due, queued_at DESC LIMIT 500').all(u.tenant);
 }
 function reviewed(u,id){
  specialist(u);
  db.exec('BEGIN IMMEDIATE');
  try{
   const entry=db.prepare('SELECT case_id,status FROM reminder_outbox WHERE tenant=? AND id=?').get(u.tenant,id);
   if(!entry)fail('Reminder not found',404);
   if(entry.status!=='Pending review')fail('Reminder is no longer pending',409);
   db.prepare("UPDATE reminder_outbox SET status='Reviewed',reviewed_at=?,reviewed_by=? WHERE tenant=? AND id=?").run(new Date().toISOString(),u.id,u.tenant,id);
   append(u,entry.case_id,'Reminder reviewed','Write',{recordId:id,to:'Reviewed'});
   db.exec('COMMIT');return {id,status:'Reviewed'};
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 return {rules,setRules,generate,list,reviewed,invalidate};
}
