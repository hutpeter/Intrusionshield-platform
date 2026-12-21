import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {IncidentService,MemoryIncidentRepository,verifyTimeline,type Incident} from '../../src/privacy-incidents/index.js';
import {SqlIncidentRepository} from '../../src/privacy-incidents/sql/repository.js';
import {createIncidentHttpHandler} from '../../src/privacy-incidents/http-api.js';
import type {SqlParameter} from '../../src/database/SqlParameter.js';
const tenant=randomUUID(), other=randomUUID(), a={tenantId:tenant,identityId:randomUUID()}, officer={tenantId:tenant,identityId:randomUUID()}, outsider={tenantId:other,identityId:randomUUID()};
const input={title:'Synthetic disclosure',description:'No personal data',category:'PRIVACY' as const,discoveryAt:'2026-12-21T11:00:00Z',severity:'HIGH'};
const clock=()=>new Date('2026-12-21T12:00:00Z');
const auth={allowed:async (actor:typeof a,action:string)=>actor.identityId!==outsider.identityId||action!=='approve'};
const compliance={evaluate:async()=>[{framework:'SYNTHETIC',ruleVersion:'test',recipient:'Privacy office',deadline:null,basis:'Demo only'}]};
const root='https://ruby.test/api/v1/privacy/incidents';
/** A functional fake for procedure contract testing, not a SQL engine. */
class ProcedureDouble {
 records=new Map<string,Incident>();
 calls:{sql:string;parameters:SqlParameter[]}[]=[];
 corruptHead=false;wrongTenant=false;badAudit=false;
 async query<T>(sql:string,parameters:SqlParameter[]=[]){
  this.calls.push({sql,parameters});
  const p=Object.fromEntries(parameters.map(x=>[x.name,x.value]));const key=p.tenantId+'/'+String(p.incidentId);
  let rows:unknown[];
  const row=(i:Incident)=>({TenantId:this.wrongTenant?other:i.tenantId,IncidentId:i.id,Version:i.version,Snapshot:JSON.stringify(i),HeadHash:this.corruptHead?'a'.repeat(64):i.timeline.at(-1)?.hash,EventCount:i.timeline.length,AuditMatches:!this.badAudit});
  if(sql.startsWith('EXEC privacy.PutIncident')){
   const existing=this.records.get(key),expected=Number(p.expectedVersion);
   if((existing?.version??0)!==expected)rows=[{Applied:false}];
   else{const i=JSON.parse(String(p.snapshot)) as Incident;assert.equal(JSON.stringify(i.timeline.at(-1)),p.eventJson);this.records.set(key,i);rows=[{Applied:true}]}
  }else if(sql.startsWith('EXEC privacy.GetIncident')){const i=this.records.get(key);rows=i?[row(i)]:[]}
  else if(sql.startsWith('EXEC privacy.PageIncidents')){rows=[...this.records.values()].filter(i=>i.tenantId===p.tenantId&&(p.after===null||i.id>String(p.after))).sort((a,b)=>a.id.localeCompare(b.id)).slice(0,Number(p.limit)).map(row)}
  else throw Error('Unexpected SQL');
  return {rows:rows as T[],rowCount:rows.length};
 }
}
test('SQL adapter parameterizes writes, reads and scoped pages; new adapter reads persisted state',async()=>{
 const db=new ProcedureDouble(),repo=new SqlIncidentRepository(db),s=new IncidentService(repo,auth,compliance,clock);
 const i=await s.create(a,{...input,title:"Synthetic '; DROP TABLE x; --"});
 assert.equal(db.calls[0].sql.includes('DROP'),false);assert.equal(db.calls[0].parameters.some(p=>String(p.value).includes('DROP')),true);
 await s.create(outsider,input);const reopened=new SqlIncidentRepository(db);
 assert.equal((await reopened.find(tenant,i.id))?.id,i.id);assert.equal(await reopened.find(other,i.id),undefined);
 assert.equal((await reopened.page(tenant,null,10)).length,1);
 await assert.rejects(reopened.page("x' OR 1=1",null,10),{code:'INVALID'});
 db.wrongTenant=true;await assert.rejects(reopened.find(tenant,i.id),{code:'INTEGRITY'});db.wrongTenant=false;
 db.corruptHead=true;await assert.rejects(reopened.find(tenant,i.id),{code:'INTEGRITY'});db.corruptHead=false;
 db.badAudit=true;await assert.rejects(reopened.find(tenant,i.id),{code:'INTEGRITY'});
});
test('SQL adapter stale concurrent write loses and invalid hashes never reach DB',async()=>{
 const db=new ProcedureDouble(),repo=new SqlIncidentRepository(db),s=new IncidentService(repo,auth,compliance,clock);
 const i=await s.create(a,input);
 const outcomes=await Promise.allSettled([s.comment(a,i.id,1,'A'),s.comment(a,i.id,1,'B')]);
 assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);
 const saved=(await repo.find(tenant,i.id))!;assert.equal(saved.version,2);assert.ok(verifyTimeline(saved.timeline));
 saved.timeline[0].actorId=officer.identityId;
 const before=db.calls.length;await assert.rejects(repo.replace(saved,1),{code:'INTEGRITY'});assert.equal(db.calls.length,before);
});
function setup(){
 const repo=new MemoryIncidentRepository(),service=new IncidentService(repo,auth,compliance,clock);
 let evidenceCalls=0;
 const handler=createIncidentHttpHandler(service,{authenticate:async(token)=>token==='investigator'?a:token==='officer'?officer:token==='outsider'?outsider:null},{
 resolve:async(actor,id,document)=>{evidenceCalls++;return actor.tenantId===tenant&&document==='doc-version'?{documentId:'verified-version',sha256:'a'.repeat(64)}:null}
 });
 const request=(path='',method='GET',body?:unknown,token='investigator',version?:number,override:Record<string,string>={})=>handler(new Request(root+path,{method,
  headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{}),...(version!==undefined?{'If-Match':'"'+version+'"'}:{}),...override},
  ...(body!==undefined?{body:JSON.stringify(body)}:{})}));
 return {request,service,repo,evidenceCalls:()=>evidenceCalls};
}
test('API rejects anonymous or spoofed identity and hides other tenant cases',async()=>{
 const {request}=setup();
 assert.equal((await request('','GET',undefined,'')).status,401);
 assert.equal((await request('','GET',undefined,'unknown')).status,401);
 assert.equal((await request('','POST',{...input,tenantId:other})).status,422);
 let r=await request('','POST',input);assert.equal(r.status,201);assert.equal(r.headers.get('etag'),'"1"');assert.equal(r.headers.get('cache-control'),'no-store');const i=await r.json();
 assert.equal(i.tenantId,tenant);
 assert.equal((await request('/'+i.id,'GET',undefined,'outsider')).status,404);
 r=await request('?limit=1','GET',undefined,'outsider');assert.deepEqual((await r.json()).items,[]);
 r=await request('?limit=1');const page=await r.json();assert.equal(page.items.length,1);assert.equal(page.items[0].description,undefined);assert.equal(page.items[0].timeline,undefined);
 assert.equal(page.nextCursor,i.id);assert.deepEqual((await(await request('?after='+i.id)).json()).items,[]);
});
test('API requires version precondition and rejects stale, malformed and oversize requests',async()=>{
 const {request}=setup(),i=await(await request('','POST',input)).json();const path='/'+i.id+'/transition',b={next:'TRIAGE',reason:'Documented'};
 assert.equal((await request(path,'POST',b)).status,428);
 assert.equal((await request(path,'POST',b,'investigator',1)).status,200);
 assert.equal((await request(path,'POST',b,'investigator',1)).status,412);
 assert.equal((await request('','POST',{...input,description:'x'.repeat(65536)})).status,413);
 assert.equal((await request('','POST',input,'investigator',undefined,{'Content-Type':'text/plain'})).status,415);
 assert.equal((await request('?limit=1000')).status,422);
});
test('evidence digest must come from verified DMS, not client; resolver not called for cross-tenant case',async()=>{
 const {request,evidenceCalls}=setup(),i=await(await request('','POST',input)).json(),path='/'+i.id+'/evidence';
 assert.equal((await request(path,'POST',{documentId:'doc-version',description:'Synthetic',sha256:'b'.repeat(64)},'investigator',1)).status,422);
 assert.equal((await request(path,'POST',{documentId:'doc-version',description:'Synthetic'},'outsider',1)).status,404);assert.equal(evidenceCalls(),0);
 assert.equal((await request(path,'POST',{documentId:'unknown',description:'Synthetic'},'investigator',1)).status,404);
 const r=await request(path,'POST',{documentId:'doc-version',description:'Synthetic'},'investigator',1);assert.equal(r.status,200);
 const result=await r.json();assert.equal(result.evidence[0].sha256,'a'.repeat(64));assert.equal(result.evidence[0].documentId,'verified-version');
});
test('register pagination never leaks denied case fields; empty authorized page can have cursor',async()=>{
 const repo=new MemoryIncidentRepository(),s=new IncidentService(repo,{allowed:async(actor,action,resource)=>action!=='read'||!resource.incidentId},compliance,clock);
 const i=await s.create(a,input);
 const page=await s.registerPage(a,null,1);assert.deepEqual(page,{items:[],nextCursor:i.id});
});

import { SqlIncidentOutboxWorker } from '../../src/privacy-incidents/sql/outbox.js';
test('outbox worker publishes only approved envelope fields; retries failure and detects stale lease',async()=>{
 const one={EventId:randomUUID(),TenantId:tenant,IncidentId:randomUUID(),Sequence:1,EventType:'REPORTED',Payload:'{"private":"do not forward"}',LeaseId:randomUUID(),Attempts:1};
 const two={...one,EventId:randomUUID(),LeaseId:randomUUID(),Sequence:2};
 const three={...one,EventId:randomUUID(),LeaseId:randomUUID(),Sequence:3};
 const calls:{sql:string;params:SqlParameter[]}[]=[];
 const db={async query<T>(sql:string,params:SqlParameter[]=[]){calls.push({sql,params});const rows=sql.includes('ClaimOutbox')?[one,two,three]:[{Applied:params.find(p=>p.name==='event')?.value!==three.EventId}];return {rows:rows as T[],rowCount:rows.length}}};
 const sent:unknown[]=[];
 const worker=new SqlIncidentOutboxWorker(db,{publish:async event=>{sent.push(event);if(event.eventId===two.EventId)throw Error('synthetic unavailable')}});
 assert.deepEqual(await worker.runTenant(tenant),{claimed:3,delivered:1,failed:1,lostLease:1});
 assert.deepEqual(sent[0],{eventId:one.EventId,tenantId:tenant,incidentId:one.IncidentId,version:1,eventType:'REPORTED'});
 assert.equal(calls[2].params.find(p=>p.name==='delivered')?.value,false);
});
test('foreign tenant outbox claim is rejected before publish',async()=>{
 const db={async query<T>(){return {rows:[{EventId:randomUUID(),TenantId:other,IncidentId:randomUUID(),Sequence:1,EventType:'REPORTED',Payload:'{}',LeaseId:randomUUID(),Attempts:1}] as T[],rowCount:1}}};
 let sent=0;const worker=new SqlIncidentOutboxWorker(db,{publish:async()=>{sent++}});
 await assert.rejects(worker.runTenant(tenant),{code:'INTEGRITY'});assert.equal(sent,0);
});
