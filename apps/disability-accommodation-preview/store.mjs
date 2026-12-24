import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {people,demoUsers,types,states,priorities,canSee,project,transition,fail,str,date,choice} from './domain.mjs';
import {specialistDirectory,normalizeCase,resolveOwner,recordHistory,buildWorkQueue,todayUtc} from './operations.mjs';
import {createHris} from './hris.mjs';
import {createReminders} from './reminders.mjs';
import {managementReport} from './reporting.mjs';
import {createAssessmentPolicy} from './assessments.mjs';
import {baseCase,createCase,validateCaseAction,applyCaseAction} from './case-engine.mjs';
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
 const fixtures=[
 ['DA-1024','e1',types[2],'Planning','High','2026-12-03','2026-12-28'],
 ['DA-1025','e2',types[0],'Assessment','Normal','2026-12-09','2026-12-29'],
 ['DA-1026','e3',types[3],'Active','High','2026-11-24','2027-01-04'],
 ['DA-1027','e4',types[1],'Monitoring','Normal','2026-10-15','2027-01-05'],
 ['DA-1028','e5',types[4],'Intake','Normal','2026-12-21','2026-12-30'],
 ['DA-2024','e6',types[2],'Assessment','Normal','2026-12-18','2027-01-05']];
 if(!db.prepare('SELECT COUNT(*) AS n FROM cases').get().n){
  for(const [id,eid,t,s,p,o,r] of fixtures){const seed=people.find(x=>x.id===eid),person=hris.get(seed.tenant,eid),c=baseCase(person,t,p,o,r);Object.assign(c,{id,status:s,summary:'Synthetic example for workflow testing only.'});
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
 function create(u,b){return project(u,insert(u,createCase(u,b,hris.get)))}
 function update(u,id,b){
  const a=b.action;validateCaseAction(u,b);
  db.exec('BEGIN IMMEDIATE');
  try{
   let c=get(u.tenant,id);if(!c||!canSee(u,c))fail('Case not found',404);
   const {meta}=applyCaseAction(u,c,b,u.role==='Specialist'?assessmentPolicy.get(u):null);
   db.prepare('UPDATE cases SET version=?,body=? WHERE tenant=? AND id=?').run(c.version,JSON.stringify(c),u.tenant,id);
   reminders.invalidate(u,c);append(u,id,a,'Write',{...meta,version:c.version});db.exec('COMMIT');return project(u,c);
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 function audit(u){if(!['Specialist','Auditor'].includes(u.role))fail('Not permitted',403);return db.prepare('SELECT seq,case_id,actor,event,at,kind,details FROM audit WHERE tenant=? ORDER BY seq DESC LIMIT 300').all(u.tenant).map(r=>({...r,details:JSON.parse(r.details)}))}
 function queue(u,asOf=todayUtc()){if(u.role!=='Specialist')fail('Not permitted',403);const q=buildWorkQueue(rawCases(u),u,asOf,assessmentPolicy.get(u));append(u,'-','Work queue viewed','Read',{count:q.rows.length});return q;}
 function report(u,asOf=todayUtc()){if(!['Specialist','Auditor'].includes(u.role))fail('Not permitted',403);const data=managementReport(rawCases(u),asOf);append(u,'-','Management report viewed','Read',{count:data.totals.cases});return data;}
 return {list,detail,create,update,audit,queue,report,hris,reminders,assessmentPolicy,vault,close:()=>db.close(),
  people:u=>u.role==='Specialist'?hris.list(u.tenant).filter(p=>p.status==='Active'):[],specialists:u=>u.role==='Specialist'?specialistDirectory(u.tenant):[]};
}
