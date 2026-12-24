import {randomUUID,createHash} from 'node:crypto';
import {fail,choice,str} from './domain.mjs';
const maxBytes=12288;
const classes=['Restricted medical','Administrative'];
const prefix='SYNTHETIC DEMO';
function decodeFixture(input){
 if(typeof input!=='string'||input.length>Math.ceil(maxBytes/3)*4||!(/^[A-Za-z0-9+/]+={0,2}$/.test(input))||input.length%4!==0)fail('Use a small base64-encoded synthetic text fixture');
 const buffer=Buffer.from(input,'base64');
 if(buffer.length<1||buffer.length>maxBytes||buffer.toString('base64')!==input)fail('Invalid or oversized fixture');
 let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(buffer)}catch{fail('Only UTF-8 text fixtures are supported')}
 if(text.split(/\r?\n/,1)[0]!==prefix||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))fail('Fixture must start with SYNTHETIC DEMO on its first line and contain plain text only');
 // A fixture format guard is not antivirus, real DMS clearance, or DLP.
 return buffer;
}
export function createSyntheticVault(db,{getCase,append,saveCase}){
 db.exec(`CREATE TABLE IF NOT EXISTS synthetic_attachments(
 tenant TEXT NOT NULL,case_id TEXT NOT NULL,id TEXT NOT NULL,filename TEXT NOT NULL,classification TEXT NOT NULL,
 hash TEXT NOT NULL,bytes INTEGER NOT NULL,content BLOB NOT NULL,created_at TEXT NOT NULL,created_by TEXT NOT NULL,
 PRIMARY KEY(tenant,case_id,id));`);
 const specialist=u=>{if(u.role!=='Specialist')fail('Not permitted',403)};
 function upload(u,id,input){
  specialist(u);
  const {filename,data,version}=input??{};
  if(typeof filename!=='string'||!(/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}\.txt$/i.test(filename))||filename.includes('..'))fail('Use a plain .txt filename with safe characters');
  const title=str(input.title,180),classification=choice(input.classification,classes),content=decodeFixture(data);
  db.exec('BEGIN IMMEDIATE');
  try{
   const c=getCase(u.tenant,id);if(!c)fail('Case not found',404);
   if(c.version!==version)fail('Case changed; refresh before uploading',409);
   if(c.status==='Closed')fail('Closed case must be reopened before uploading',409);
   const hash=createHash('sha256').update(content).digest('hex');
   const existing=db.prepare('SELECT id FROM synthetic_attachments WHERE tenant=? AND case_id=? AND hash=? AND classification=?').get(u.tenant,id,hash,classification);
   if(existing)fail('This synthetic file is already registered for the case',409);
   const attachmentId=randomUUID(),at=new Date().toISOString();
   db.prepare('INSERT INTO synthetic_attachments VALUES(?,?,?,?,?,?,?,?,?,?)').run(u.tenant,id,attachmentId,filename,classification,hash,content.length,content,at,u.id);
   c.documents.push({id:randomUUID(),attachmentId,title,filename,classification,date:at.slice(0,10),size:content.length,sha256:hash,storage:'Synthetic text vault',fileStatus:'Fixture format accepted'});
   c.version++;saveCase(u,c);append(u,id,'Synthetic document attached','Write',{recordId:attachmentId,version:c.version});db.exec('COMMIT');return c;
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 function download(u,id,attachmentId){
  specialist(u);const c=getCase(u.tenant,id);if(!c)fail('Case not found',404);
  const linked=c.documents.find(d=>d.attachmentId===attachmentId);
  const row=linked&&db.prepare('SELECT filename,hash,bytes,content FROM synthetic_attachments WHERE tenant=? AND case_id=? AND id=?').get(u.tenant,id,attachmentId);
  if(!row)fail('Attachment not found',404);
  const content=Buffer.from(row.content);
  if(content.length!==row.bytes||createHash('sha256').update(content).digest('hex')!==row.hash||linked.sha256!==row.hash)fail('Attachment integrity check failed',500);
  append(u,id,'Synthetic document downloaded','Read',{recordId:attachmentId,version:c.version});
  return {filename:row.filename,content,size:row.bytes};
 }
 return {upload,download};
}
