import {fail} from './domain.mjs';
const fields=['externalId','name','department','site','status'];
export const profileFields=['name','department','site','status'];
const allowedStatus=['Active','Inactive'];

export function validateRows(input){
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

