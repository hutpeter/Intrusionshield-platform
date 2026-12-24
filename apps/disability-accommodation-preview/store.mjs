import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {people,demoUsers,types,states,priorities,canSee,project,transition,fail,str,date,choice} from './domain.mjs';
export function openStore(filename='ruby-demo.sqlite'){
 const db=new DatabaseSync(filename);
 db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS cases(tenant TEXT NOT NULL,id TEXT NOT NULL,version INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(tenant,id)); CREATE TABLE IF NOT EXISTS audit(tenant TEXT NOT NULL,seq INTEGER PRIMARY KEY AUTOINCREMENT,case_id TEXT NOT NULL,actor TEXT NOT NULL,event TEXT NOT NULL,at TEXT NOT NULL);');
 const get=(t,id)=>{let r=db.prepare('SELECT body FROM cases WHERE tenant=? AND id=?').get(t,id);return r&&JSON.parse(r.body)};
 function append(u,id,event){db.prepare('INSERT INTO audit(tenant,case_id,actor,event,at) VALUES(?,?,?,?,?)').run(u.tenant,id,u.id,event,new Date().toISOString())}
 function insert(u,c){db.exec('BEGIN IMMEDIATE');try{db.prepare('INSERT INTO cases VALUES(?,?,?,?)').run(c.tenant,c.id,c.version,JSON.stringify(c));append(u,c.id,'Case created');db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}return c}
 function base(p,type,priority='Normal',opened='2026-12-01',review='2027-01-05'){return {id:'DA-'+randomUUID().slice(0,8).toUpperCase(),tenant:p.tenant,employeeId:p.id,employeeName:p.name,department:p.department,site:p.site,type,status:'Intake',priority,opened,review,owner:'Morgan Ellis',summary:'',claimRef:'',absence:[],restrictions:[],actions:[],accommodations:[],plan:[],notes:[],documents:[],version:1}}
 const fixtures=[
 ['DA-1024','e1',types[2],'Planning','High','2026-12-03','2026-12-28'],
 ['DA-1025','e2',types[0],'Assessment','Normal','2026-12-09','2026-12-29'],
 ['DA-1026','e3',types[3],'Active','High','2026-11-24','2027-01-04'],
 ['DA-1027','e4',types[1],'Monitoring','Normal','2026-10-15','2027-01-05'],
 ['DA-1028','e5',types[4],'Intake','Normal','2026-12-21','2026-12-30'],
 ['DA-2024','e6',types[2],'Assessment','Normal','2026-12-18','2027-01-05']];
 if(!db.prepare('SELECT COUNT(*) AS n FROM cases').get().n){
  for(const [id,eid,t,s,p,o,r] of fixtures){const person=people.find(x=>x.id===eid),c=base(person,t,p,o,r);Object.assign(c,{id,status:s,summary:'Synthetic example for workflow testing only.'});
   if(s==='Planning'||s==='Active'||s==='Monitoring'){c.accommodations.push({id:randomUUID(),title:'Adjusted schedule',start:'2026-12-15',end:'2027-01-31',status:s==='Planning'?'Proposed':'Implemented'});c.plan.push({id:randomUUID(),start:'2026-12-15',end:'2027-01-05',percent:50,status:s==='Planning'?'Proposed':s==='Active'?'Approved':'Completed'});}
   c.actions.push({id:randomUUID(),title:'Review progress with employee',due:r,done:false,visibility:'Employee'});
   if(eid==='e1'){c.restrictions.push({id:randomUUID(),text:'Functional limits recorded by specialist (synthetic)',review:r});c.notes.push({id:randomUUID(),text:'Restricted synthetic specialist note',at:o,author:'Morgan Ellis'});c.documents.push({id:randomUUID(),title:'Functional abilities form',classification:'Restricted medical',date:o});}
   insert(person.tenant==='north'?demoUsers.specialist:demoUsers.other,c);
  }
 }
 function list(u){return db.prepare('SELECT body FROM cases WHERE tenant=? ORDER BY id').all(u.tenant).map(r=>JSON.parse(r.body)).filter(c=>canSee(u,c)).map(c=>project(u,c))}
 function detail(u,id){let c=get(u.tenant,id);if(!c||!canSee(u,c))fail('Case not found',404);return project(u,c)}
 function create(u,b){if(!['Specialist','Employee'].includes(u.role))fail('Not permitted',403);
  let p=people.find(x=>x.id===(u.role==='Employee'?u.id:b.employeeId)&&x.tenant===u.tenant);if(!p)fail('Employee not found',404);
  const type=choice(b.type,types);if(u.role==='Employee'&&!['Workplace accommodation','Leave / absence'].includes(type))fail('Employee portal supports accommodation and leave requests only');
  const c=base(p,type,u.role==='Employee'?'Normal':choice(b.priority,priorities),date(b.opened),date(b.review));
  if(c.review<c.opened)fail('Review date cannot precede intake'); c.summary=str(b.summary??'',1000,false);if(u.role==='Employee')c.owner='Unassigned specialist'; return project(u,insert(u,c))}
 function update(u,id,b){
  if(u.role!=='Specialist')fail('Not permitted',403);
  db.exec('BEGIN IMMEDIATE');
  try{
   let c=get(u.tenant,id);if(!c||!canSee(u,c))fail('Case not found',404);
   if(b.version!==c.version)fail('Case changed. Refresh before editing.',409);
   const a=b.action, d=b.data??{}, uid=()=>randomUUID();
   if(c.status==='Closed'&&!(a==='transition'&&d.status==='Assessment'))fail('Closed case must be reopened before editing',409);
   const item=(arr)=>{let x=arr.find(x=>x.id===d.id);if(!x)fail('Record not found',404);return x};
   switch(a){
    case 'transition': transition(c,choice(d.status,states));break;
    case 'review':{const review=date(d.review);if(review<c.opened)fail('Review date cannot precede intake');c.review=review;c.priority=choice(d.priority,priorities);c.owner=str(d.owner,100);break}
    case 'task':c.actions.push({id:uid(),title:str(d.title),due:date(d.due),done:false,visibility:choice(d.visibility,['Employee','Internal'])});break;
    case 'completeTask':item(c.actions).done=true;break;
    case 'accommodation':{const start=date(d.start),end=date(d.end);if(end<start)fail('End must not precede start');c.accommodations.push({id:uid(),title:str(d.title),start,end,status:'Proposed'});break}
    case 'accommodationStatus':{const x=item(c.accommodations),next={Proposed:['Approved','Declined'],Approved:['Implemented','Declined'],Implemented:[],Declined:[]};if(!next[x.status].includes(d.status))fail('Invalid accommodation decision',409);x.status=d.status;break}
    case 'phase':{const start=date(d.start),end=date(d.end),percent=Number(d.percent);if(end<start||!Number.isInteger(percent)||percent<1||percent>100)fail('Invalid phase dates or work percentage');if(c.plan.some(x=>x.status!=='Cancelled'&&x.start<=end&&x.end>=start))fail('Return-to-work phases cannot overlap',409);c.plan.push({id:uid(),start,end,percent,status:'Proposed'});break}
    case 'phaseStatus':{const x=item(c.plan),next={Proposed:['Approved','Cancelled'],Approved:['Completed','Cancelled'],Completed:[],Cancelled:[]};if(!next[x.status].includes(d.status))fail('Invalid phase decision',409);x.status=d.status;break}
    case 'note':c.notes.push({id:uid(),text:str(d.text,3000),at:new Date().toISOString(),author:u.name});break;
    case 'restriction':c.restrictions.push({id:uid(),text:str(d.text,500),review:date(d.review)});break;
    case 'absence':{const start=date(d.start),end=date(d.end);if(end<start)fail('Invalid absence period');c.absence.push({id:uid(),start,end,kind:choice(d.kind,['Disability leave','Workplace injury','Other leave'])});break}
    case 'claim':c.claimRef=str(d.reference,100,false);break;
    case 'document':c.documents.push({id:uid(),title:str(d.title,180),classification:choice(d.classification,['Restricted medical','Administrative']),date:date(d.date)});break;
    default:fail('Unknown action');
   }
   c.version++;db.prepare('UPDATE cases SET version=?,body=? WHERE tenant=? AND id=?').run(c.version,JSON.stringify(c),u.tenant,id);append(u,id,a);db.exec('COMMIT');return project(u,c);
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 function audit(u){if(!['Specialist','Auditor'].includes(u.role))fail('Not permitted',403);return db.prepare('SELECT seq,case_id,actor,event,at FROM audit WHERE tenant=? ORDER BY seq DESC LIMIT 300').all(u.tenant)}
 return {list,detail,create,update,audit,close:()=>db.close(),people:u=>u.role==='Specialist'?people.filter(p=>p.tenant===u.tenant):[]};
}
