import {createHash, randomUUID} from 'node:crypto';
import {fail} from './domain.mjs';

const fields=['externalId','name','department','site','status'];
const profileFields=['name','department','site','status'];
const allowedStatus=['Active','Inactive'];
const token=(tenant,revision,rows)=>createHash('sha256').update(JSON.stringify({tenant,revision,rows})).digest('hex');

function validateRows(input){
 if(!Array.isArray(input)||input.length<1||input.length>100)fail('Provide between 1 and 100 employee records');
 const rows=[],errors=[],seen=new Set();
 for(const [index,rec] of input.entries()){
  const n=index+1,err=(field,message)=>errors.push({row:n,field,message});
  if(!rec||typeof rec!=='object'||Array.isArray(rec)){err('row','Expected an employee object');continue}
  if(Object.keys(rec).some(k=>!fields.includes(k))){err('row','Unsupported fields; provide only external ID, name, department, site and status');continue}
  let row={},valid=true;
  for(const f of fields){
   const v=rec[f];
   if(typeof v!=='string'||!v.trim()||v.trim().length>({externalId:64,name:150,department:100,site:100,status:20}[f])||/[\u0000-\u001f\u007f]/.test(v)){
    err(f,'Required text field, within allowed length and without control characters');valid=false;continue;
   }
   row[f]=v.trim();
  }
  if(!valid)continue;
  row.externalId=row.externalId.toUpperCase();
  if(!/^[A-Z0-9][A-Z0-9._-]{0,63}$/.test(row.externalId)){err('externalId','Use letters, numbers, period, underscore or dash');continue}
  if(seen.has(row.externalId)){err('externalId','Duplicate normalized external ID in this batch');continue}
  seen.add(row.externalId);
  if(!allowedStatus.includes(row.status)){err('status','Use Active or Inactive');continue}
  rows.push(row);
 }
 return {rows,errors};
}

export function createHris(db,seedEmployees,append,syncCases){
 db.exec(`
 CREATE TABLE IF NOT EXISTS hris_revision(tenant TEXT PRIMARY KEY, revision INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS hris_people(tenant TEXT NOT NULL,id TEXT NOT NULL,external_id TEXT NOT NULL,name TEXT NOT NULL,department TEXT NOT NULL,site TEXT NOT NULL,status TEXT NOT NULL,PRIMARY KEY(tenant,id),UNIQUE(tenant,external_id));
 CREATE TABLE IF NOT EXISTS hris_imports(tenant TEXT NOT NULL,digest TEXT NOT NULL,at TEXT NOT NULL,receipt TEXT NOT NULL,PRIMARY KEY(tenant,digest));
 `);
 // Seed known synthetic identities once. Existing cases keep their e1..e6 IDs.
 for(const tenant of new Set(seedEmployees.map(p=>p.tenant))){
  db.exec('BEGIN IMMEDIATE');
  try{
   if(!db.prepare('SELECT revision FROM hris_revision WHERE tenant=?').get(tenant)){
    db.prepare('INSERT INTO hris_revision VALUES(?,1)').run(tenant);
    for(const p of seedEmployees.filter(p=>p.tenant===tenant))
     db.prepare('INSERT INTO hris_people VALUES(?,?,?,?,?,?,?)').run(tenant,p.id,'EMP-'+p.id.slice(1).padStart(4,'0'),p.name,p.department,p.site,'Active');
   }
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 const revision=tenant=>db.prepare('SELECT revision FROM hris_revision WHERE tenant=?').get(tenant)?.revision??0;
 const list=tenant=>db.prepare('SELECT tenant,id,external_id AS externalId,name,department,site,status FROM hris_people WHERE tenant=? ORDER BY external_id').all(tenant);
 const get=(tenant,id)=>typeof id==='string'?db.prepare('SELECT tenant,id,external_id AS externalId,name,department,site,status FROM hris_people WHERE tenant=? AND id=?').get(tenant,id):undefined;
 function specialist(u){if(u.role!=='Specialist')fail('Not permitted',403)}
 function directory(u){specialist(u);const rows=list(u.tenant);append(u,'-','HRIS directory viewed','Read',{count:rows.length});return {revision:revision(u.tenant),rows}}
 function analyze(u,records,rev=revision(u.tenant)){
  const {rows,errors}=validateRows(records);
  const current=new Map(list(u.tenant).map(e=>[e.externalId,e]));
  const changes=rows.map(row=>{
   const old=current.get(row.externalId);
   const changed=old?profileFields.filter(f=>row[f]!==old[f]):profileFields;
   return {externalId:row.externalId,action:!old?'Create':changed.length?'Update':'Unchanged',changedFields:changed};
  });
  const counts={create:changes.filter(c=>c.action==='Create').length,update:changes.filter(c=>c.action==='Update').length,unchanged:changes.filter(c=>c.action==='Unchanged').length};
  return {rows,errors,changes,counts,revision:rev,digest:errors.length?null:token(u.tenant,rev,rows)};
 }
 function preview(u,records){specialist(u);const {rows,...result}=analyze(u,records);return result}
 function apply(u,input){
  specialist(u);
  const {records,digest,revision:expected}=input??{};
  if(!Number.isInteger(expected)||expected<1||typeof digest!=='string'||!/^[0-9a-f]{64}$/.test(digest))fail('A valid preview revision and digest are required');
  db.exec('BEGIN IMMEDIATE');
  try{
   // Verify normalized request and digest independent of the current roster revision.
   const check=analyze(u,records,expected);
   if(check.errors.length)fail('Import has validation errors; preview again');
   if(check.digest!==digest)fail('Import differs from the preview',409);
   const existing=db.prepare('SELECT receipt FROM hris_imports WHERE tenant=? AND digest=?').get(u.tenant,digest);
   if(existing){db.exec('COMMIT');return {...JSON.parse(existing.receipt),replayed:true}}
   const current=revision(u.tenant);
   if(current!==expected)fail('Employee directory changed; preview again',409);
   let casesUpdated=0;
   for(const [i,row] of check.rows.entries()){
    const change=check.changes[i];
    if(change.action==='Unchanged')continue;
    if(change.action==='Create'){
     db.prepare('INSERT INTO hris_people VALUES(?,?,?,?,?,?,?)').run(u.tenant,'EMP-'+randomUUID(),row.externalId,row.name,row.department,row.site,row.status);
    }else{
     const old=db.prepare('SELECT id FROM hris_people WHERE tenant=? AND external_id=?').get(u.tenant,row.externalId);
     db.prepare('UPDATE hris_people SET name=?,department=?,site=?,status=? WHERE tenant=? AND id=?').run(row.name,row.department,row.site,row.status,u.tenant,old.id);
     casesUpdated+=syncCases(u,get(u.tenant,old.id));
    }
   }
   const next=current+(check.counts.create+check.counts.update>0?1:0);
   db.prepare('UPDATE hris_revision SET revision=? WHERE tenant=?').run(next,u.tenant);
   const receipt={digest,revision:next,counts:check.counts,casesUpdated,appliedAt:new Date().toISOString(),replayed:false};
   db.prepare('INSERT INTO hris_imports VALUES(?,?,?,?)').run(u.tenant,digest,receipt.appliedAt,JSON.stringify(receipt));
   append(u,'-','HRIS import applied','Write',{count:check.rows.length,version:next});
   db.exec('COMMIT');return receipt;
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 function history(u){
  specialist(u);return db.prepare('SELECT receipt FROM hris_imports WHERE tenant=? ORDER BY at DESC LIMIT 20').all(u.tenant).map(r=>JSON.parse(r.receipt));
 }
 return {directory,list,get,preview,apply,history};
}
