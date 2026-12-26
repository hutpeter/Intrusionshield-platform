import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {FMError,type Context,type Role} from '../src/fm.ts';
import {type EstateProvider,type Parameter} from '../src/estate-sql.ts';
import {SqlReactivePilot,type PilotPolicy} from '../src/reactive-pilot.ts';
import {FmsAccessBoundary} from '../src/platform-access.ts';
import {rubyHost,rubyCapabilityCheck} from '../src/ruby-host.ts';
import {createReactiveHandler} from '../src/reactive-http.ts';
const U=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const site=U(1),otherSite=U(2),room=U(3),asset=U(4),retired=U(5),otherAsset=U(6),t='tenant-A',other='tenant-B';
const ctx=(role:Role,actorId=role.toLowerCase(),tenantId=t,sites:Context['sites']=[site]):Context=>({role,actorId,tenantId,sites});
const requester=ctx('REQUESTER','r1'),requester2=ctx('REQUESTER','r2'),dispatcher=ctx('DISPATCHER','d1'),supervisor=ctx('SUPERVISOR','s1'),tech=ctx('TECHNICIAN','a1'),tech2=ctx('TECHNICIAN','a2'),auditor=ctx('AUDITOR','auditor');
const fail=(code:string)=>(e:unknown)=>e instanceof FMError&&e.code===code;
const policy: PilotPolicy={id:'p3-policy',version:1,responseMinutes:30,resolutionMinutes:90,calendarVersion:1,calendar:{weekdays:[1,2,3,4,5],opens:'09:00',closes:'17:00',holidays:['2026-12-28']}};

// This is an actual SQLite transaction/query harness, NOT SQL Server. SQL syntax
// differences are translated narrowly; the SQL Server migration is not executed.
// Tenant/site/owner predicates, joins, optimistic WHERE clauses and row writes run
// on a relational engine. Application-lock/SQL Server commit ambiguity is modeled.
function fixture(){
 const dir=mkdtempSync(join(tmpdir(),'fmpilot19-')),file=join(dir,'pilot.sqlite');
 const seed=new DatabaseSync(file);seed.exec(`
 PRAGMA foreign_keys=ON;
 CREATE TABLE EstateLocation(TenantId TEXT,SiteId TEXT,Id TEXT,Kind TEXT,TimeZone TEXT,PRIMARY KEY(TenantId,SiteId,Id));
 CREATE TABLE EstateAsset(TenantId TEXT,SiteId TEXT,LocationId TEXT,Id TEXT,Status TEXT,PRIMARY KEY(TenantId,SiteId,LocationId,Id),FOREIGN KEY(TenantId,SiteId,LocationId) REFERENCES EstateLocation(TenantId,SiteId,Id));
 CREATE TABLE PilotRequest(TenantId TEXT,SiteId TEXT,Id TEXT,LocationId TEXT,AssetId TEXT,Requester TEXT,Description TEXT,Status TEXT,CreatedUtc TEXT,Version INTEGER,PRIMARY KEY(TenantId,SiteId,Id),FOREIGN KEY(TenantId,SiteId,LocationId) REFERENCES EstateLocation(TenantId,SiteId,Id),FOREIGN KEY(TenantId,SiteId,LocationId,AssetId) REFERENCES EstateAsset(TenantId,SiteId,LocationId,Id));
 CREATE TABLE PilotWork(TenantId TEXT,SiteId TEXT,Id TEXT,RequestId TEXT,Assignee TEXT,Priority TEXT,Status TEXT,CreatedUtc TEXT,ResponseDueUtc TEXT,ResolutionDueUtc TEXT,PolicySnapshot TEXT,RespondedUtc TEXT,CompletedBy TEXT,CompletedUtc TEXT,ClosedUtc TEXT,Version INTEGER,PRIMARY KEY(TenantId,SiteId,Id),UNIQUE(TenantId,SiteId,RequestId),FOREIGN KEY(TenantId,SiteId,RequestId) REFERENCES PilotRequest(TenantId,SiteId,Id));
 CREATE TABLE PilotEvent(Sequence INTEGER PRIMARY KEY AUTOINCREMENT,TenantId TEXT,SiteId TEXT,RecordId TEXT,RecordType TEXT,Actor TEXT,Action TEXT,AtUtc TEXT,Detail TEXT);
 CREATE TABLE PilotCommand(TenantId TEXT,SiteId TEXT,Actor TEXT,CommandId TEXT,Digest TEXT,RecordId TEXT,RecordType TEXT,ResultVersion INTEGER,ResultStatus TEXT,AtUtc TEXT,PRIMARY KEY(TenantId,SiteId,Actor,CommandId));
 `);
 for(const tenant of [t,other]){
  for(const [s,l,kind,zone] of [[site,site,'SITE','America/Toronto'],[site,room,'SPACE',null],[otherSite,otherSite,'SITE','UTC']])seed.prepare('INSERT INTO EstateLocation VALUES(?,?,?,?,?)').run(tenant,s,l,kind,zone);
  for(const [s,l,a,status] of [[site,room,asset,'ACTIVE'],[site,room,retired,'RETIRED'],[otherSite,otherSite,otherAsset,'ACTIVE']])seed.prepare('INSERT INTO EstateAsset VALUES(?,?,?,?,?)').run(tenant,s,l,a,status);
 }seed.close();
 let now='2026-12-25T21:30:00.000Z',currentPolicy:PilotPolicy|null=structuredClone(policy),eligible=true,failEvent=false,failReceipt=false,lost=false,lockDenied=false;
 let queue=Promise.resolve(),opens=0,closes=0,rollbacks=0,commits=0;
 const factory=():EstateProvider=>{
  let db:DatabaseSync;let release:(()=>void)|null=null;let inTx=false;
  const translate=(source:string)=>{
   let s=source.replace(/FMS\./g,'').replace(/LOWER\(CONVERT\(varchar\(36\),([\w.]+)\)\)/g,'LOWER($1)').replace(/STUFF\(CONVERT\(char\(23\),([\w.]+),121\),11,1,'T'\)\+'Z'/g,"$1||'Z'").replace(/CONVERT\(varchar\(20\),Sequence\)/g,"CAST(Sequence AS TEXT)").replace(/CONVERT\(uniqueidentifier,(@\w+)\)/g,'$1').replace(/CONVERT\(datetime2\(3\),(@\w+),126\)/g,'$1').replace(/^INSERT (Pilot\w+)/,'INSERT INTO $1');
   if(s.startsWith('SELECT TOP (@take) '))s=s.replace('SELECT TOP (@take) ','SELECT ')+' LIMIT @take';
   assert.doesNotMatch(s,/CONVERT\(|TOP \(/,'Unsupported translation');return s;
  };
  const bind=(s:string,params:Parameter[])=>Object.fromEntries(params.filter(x=>new RegExp('@'+x.name+'(?![A-Za-z0-9_])').test(s)).map(x=>[x.name,x.value]));
  return {
   async connect(){db=new DatabaseSync(file);db.exec('PRAGMA foreign_keys=ON');opens++},
   async disconnect(){db.close();closes++},
   async beginTransaction(){const prior=queue;queue=new Promise<void>(r=>release=r);await prior;db.exec('BEGIN IMMEDIATE');inTx=true},
   async commitTransaction(){db.exec('COMMIT');inTx=false;commits++;release!();release=null;if(lost)throw Error('simulated lost response')},
   async rollbackTransaction(){if(inTx){db.exec('ROLLBACK');inTx=false;rollbacks++;release!();release=null}},
   async query<T>(sql:string,params:Parameter[]=[]){if(sql.includes('sp_getapplock')){assert.ok(inTx);assert.match(String(params[0].value),/^Ruby\.FMS\.Pilot:[a-f0-9]{64}$/);return {rows:[{result:lockDenied?-1:0}] as T[],rowCount:1}}
    const s=translate(sql),rows=db.prepare(s).all(bind(s,params) as any) as T[];
    return {rows,rowCount:rows.length}},
   async execute(sql:string,params:Parameter[]=[]){assert.ok(inTx);if(failEvent&&sql.includes('INSERT FMS.PilotEvent'))throw Error('injected audit failure');if(failReceipt&&sql.includes('INSERT FMS.PilotCommand'))throw Error('injected receipt failure');const s=translate(sql);return Number(db.prepare(s).run(bind(s,params) as any).changes)}
  }
 };
 const pilot=new SqlReactivePilot(factory,{canAssign:async(tenant,s,a)=>eligible&&tenant===t&&s===site&&['a1','a2'].includes(a),policy:async()=>currentPolicy},()=>new Date(now));
 function counts(){const db=new DatabaseSync(file,{readOnly:true});try{return Object.fromEntries(['PilotRequest','PilotWork','PilotEvent','PilotCommand'].map(name=>[name,db.prepare('SELECT COUNT(*) AS n FROM '+name).get()!.n]))}finally{db.close()}}
 return {pilot,counts,factory,close:()=>rmSync(dir,{recursive:true,force:true}),now:(x:string)=>now=x,policy:(x:PilotPolicy|null)=>currentPolicy=x,eligible:(x:boolean)=>eligible=x,failEvent:(x:boolean)=>failEvent=x,failReceipt:(x:boolean)=>failReceipt=x,lost:(x:boolean)=>lost=x,lockDenied:(x:boolean)=>lockDenied=x,get stats(){return {opens,closes,rollbacks,commits}}};
}
const requestInput=(commandId=randomUUID())=>({commandId,location:room,asset,description:'Pump vibration'});
const command=(id:string,version:number)=>({commandId:randomUUID(),id,version});
async function assigned(f:ReturnType<typeof fixture>){
 const r=await f.pilot.submit(requester,site,requestInput());
 const w=await f.pilot.assign(dispatcher,site,{...command(r.id,1),assignee:'a1',priority:'P3'});
 return {r,w};
}
test('SQLite-executed pilot submission and triage: exact replay, conflicting digest, tenant/site/asset/owner denial',async()=>{
 const f=fixture();try{
  const input=requestInput(),r=await f.pilot.submit(requester,site,input);
  assert.equal(r.status,'SUBMITTED');assert.equal((await f.pilot.submit(requester,site,input)).replayed,true);
  await assert.rejects(f.pilot.submit(requester,site,{...input,description:'different'}),fail('CONFLICT'));
  await assert.rejects(f.pilot.submit(requester,site,{...requestInput(),asset:retired}),fail('NOT_FOUND'));
  await assert.rejects(f.pilot.submit(requester,site,{...requestInput(),asset:otherAsset}),fail('NOT_FOUND'));
  await assert.rejects(f.pilot.submit(requester,otherSite,requestInput()),fail('DENIED'));
  await assert.rejects(f.pilot.submit(auditor,site,requestInput()),fail('DENIED'));
  await assert.rejects(f.pilot.request(requester2,site,r.id),fail('NOT_FOUND'));
  await assert.rejects(f.pilot.request(ctx('ADMIN','other',other),site,r.id),fail('NOT_FOUND'));
  assert.equal((await f.pilot.list(requester2,site,'REQUEST')).items.length,0);
  assert.equal((await f.pilot.reject(dispatcher,site,{...command(r.id,1),reason:'Duplicate'})).status,'REJECTED');
  assert.equal((await f.pilot.request(requester,site,r.id)).status,'REJECTED');
  await assert.rejects(f.pilot.assign(dispatcher,site,{...command(r.id,1),assignee:'a1',priority:'P3'}),fail('CONFLICT'));
  assert.deepEqual(f.counts(),{PilotRequest:1,PilotWork:0,PilotEvent:2,PilotCommand:2});
 }finally{f.close()}
});
test('assigned SLA snapshot uses actual business calendar, version pinning and unique work; own requests and assigned technician views',async()=>{
 const f=fixture();try{
  const {r,w}=await assigned(f),detail=await f.pilot.work(tech,site,w.id);
  assert.equal(detail.responseDue,'2026-12-25T22:00:00.000Z');assert.equal(detail.due,'2026-12-29T15:00:00.000Z');
  assert.equal(JSON.parse(detail.policySnapshot).version,1);assert.equal(JSON.parse(detail.policySnapshot).calendarVersion,1);
  f.policy({...policy,version:2,calendarVersion:null,calendar:null});
  assert.equal((await f.pilot.work(tech,site,w.id)).due,detail.due);
  assert.equal((await f.pilot.request(requester,site,r.id)).workId,w.id);
  assert.equal((await f.pilot.request(tech,site,r.id)).id,r.id);
  await assert.rejects(f.pilot.work(tech2,site,w.id),fail('NOT_FOUND'));
  await assert.rejects(f.pilot.request(tech2,site,r.id),fail('NOT_FOUND'));
  assert.throws(()=>f.pilot.work(requester,site,w.id),fail('DENIED'));
  await assert.rejects(f.pilot.assign(dispatcher,site,{...command(r.id,2),assignee:'a1',priority:'P3'}),fail('CONFLICT'));
  const r2=await f.pilot.submit(requester,site,requestInput());f.policy(null);
  await assert.rejects(f.pilot.assign(dispatcher,site,{...command(r2.id,1),assignee:'a1',priority:'P3'}),fail('CONFLICT'));
  f.policy(policy);f.eligible(false);await assert.rejects(f.pilot.assign(dispatcher,site,{...command(r2.id,1),assignee:'a1',priority:'P3'}),fail('DENIED'));
  assert.equal((await f.pilot.request(requester,site,r2.id)).status,'SUBMITTED');
 }finally{f.close()}
});
test('work transition, independent review, reassignment revokes old technician including replay; timing retained',async()=>{
 const f=fixture();try{
  const {w}=await assigned(f);f.now('2026-12-26T14:00:00.000Z');
  const start={...command(w.id,1),action:'START' as const,reason:'Inspect'};
  assert.equal((await f.pilot.transition(tech,site,start)).status,'IN_PROGRESS');
  assert.equal((await f.pilot.transition(tech,site,start)).replayed,true);
  await assert.rejects(f.pilot.reassign(dispatcher,site,{...command(w.id,2),assignee:'a2',reason:'Shift'}),fail('CONFLICT'));
  await f.pilot.transition(tech,site,{...command(w.id,2),action:'HOLD',reason:'Wait'});
  await f.pilot.reassign(dispatcher,site,{...command(w.id,3),assignee:'a2',reason:'Shift'});
  await assert.rejects(f.pilot.transition(tech,site,start),fail('NOT_FOUND'));
  await assert.rejects(f.pilot.transition(tech,site,{...command(w.id,4),action:'RESUME',reason:'Resume'}),fail('NOT_FOUND'));
  await f.pilot.transition(tech2,site,{...command(w.id,4),action:'RESUME',reason:'Resume'});
  f.eligible(false);await assert.rejects(f.pilot.transition(tech2,site,{...command(w.id,5),action:'COMPLETE',reason:'Done'}),fail('DENIED'));f.eligible(true);
  await f.pilot.transition(tech2,site,{...command(w.id,5),action:'COMPLETE',reason:'Done'});
  await assert.rejects(f.pilot.transition(ctx('SUPERVISOR','a2'),site,{...command(w.id,6),action:'CLOSE',reason:'Self review'}),fail('DENIED'));
  await f.pilot.transition(supervisor,site,{...command(w.id,6),action:'RETURN',reason:'Recheck'});
  await f.pilot.transition(tech2,site,{...command(w.id,7),action:'COMPLETE',reason:'Verified repair'});
  await f.pilot.transition(supervisor,site,{...command(w.id,8),action:'CLOSE',reason:'Review'});
  await f.pilot.transition(supervisor,site,{...command(w.id,9),action:'REOPEN',reason:'Recurring'});
  const d=await f.pilot.work(tech2,site,w.id);assert.equal(d.status,'ASSIGNED');assert.equal(d.completedBy,null);assert.equal(d.closedAt,null);assert.equal(d.responded,'2026-12-26T14:00:00.000Z');assert.equal(d.due,'2026-12-29T15:00:00.000Z');
  await assert.rejects(f.pilot.transition(tech2,site,{...command(w.id,9),action:'START',reason:'Stale'}),fail('CONFLICT'));
 }finally{f.close()}
});
test('receipt/audit failure rolls back actual SQLite writes; concurrent identical retries and unknown commit reconcile',async()=>{
 const f=fixture();try{
  const input=requestInput();f.failEvent(true);await assert.rejects(f.pilot.submit(requester,site,input),/audit failure/);
  f.failEvent(false);f.failReceipt(true);await assert.rejects(f.pilot.submit(requester,site,input),/receipt failure/);
  assert.deepEqual(f.counts(),{PilotRequest:0,PilotWork:0,PilotEvent:0,PilotCommand:0});f.failReceipt(false);
  f.lockDenied(true);await assert.rejects(f.pilot.submit(requester,site,input),fail('CONFLICT'));f.lockDenied(false);
  const pair=await Promise.all([f.pilot.submit(requester,site,input),f.pilot.submit(requester,site,input)]);
  assert.equal(pair[0].id,pair[1].id);assert.deepEqual(pair.map(x=>x.replayed),[false,true]);
  const a={...command(pair[0].id,1),assignee:'a1',priority:'P3' as const};
  f.failReceipt(true);await assert.rejects(f.pilot.assign(dispatcher,site,a),/receipt failure/);assert.equal(f.counts().PilotWork,0);assert.equal((await f.pilot.request(requester,site,pair[0].id)).status,'SUBMITTED');
  f.failReceipt(false);f.lost(true);await assert.rejects(f.pilot.assign(dispatcher,site,a),/Commit outcome unknown/);f.lost(false);
  const w=await f.pilot.assign(dispatcher,site,a);assert.equal(w.replayed,true);assert.equal(f.counts().PilotWork,1);assert.equal(f.counts().PilotEvent,3);assert.equal(f.counts().PilotCommand,2);
  assert.equal(f.stats.opens,f.stats.closes);
 }finally{f.close()}
});
test('scoped pilot pages execute joined SQL predicates and keyset cursor, including identical command IDs across actors',async()=>{
 const f=fixture();try{
  const c=requestInput(),r=await f.pilot.submit(requester,site,c);await f.pilot.submit(requester2,site,c);
  await f.pilot.submit(ctx('REQUESTER','r1',other),site,c);
  for(let i=0;i<4;i++)await f.pilot.submit(requester,site,requestInput());
  const a=await f.pilot.list(requester,site,'REQUEST',2);assert.equal(a.items.length,2);assert.ok(a.next);
  const b=await f.pilot.list(requester,site,'REQUEST',2,a.next);assert.equal(b.items.length,2);assert.ok(b.items.every(x=>!a.items.some(y=>y.id===x.id)));
  const d=await f.pilot.list(requester,site,'REQUEST',2,b.next);assert.equal(d.items.length,1);assert.equal(d.next,null);
  assert.equal((await f.pilot.list(ctx('REQUESTER','r1',other),site,'REQUEST')).items.length,1);
  assert.equal((await f.pilot.list(dispatcher,site,'REQUEST')).items.length,6);
  assert.equal((await f.pilot.request(requester,site,r.id)).requester,'r1');
  await assert.rejects(f.pilot.list(dispatcher,otherSite,'REQUEST'),fail('DENIED'));
  await assert.rejects(f.pilot.list(dispatcher,site,'REQUEST',2,"' OR 1=1"),fail('VALIDATION'));
 }finally{f.close()}
});
test('licensed authorization carries exact registered capability and structured guard fails closed',async()=>{
 let cap='registered',allowed=true,seen='',guardSeen='';
 const boundary=new FmsAccessBoundary(rubyHost({session:async()=>({identityId:'a1',tenantId:t,active:true}),capability:rubyCapabilityCheck({authorize:async(tenant,c)=>{assert.equal(tenant,t);guardSeen=c;return {capabilityId:cap,allowed,reason:'test'}}}),authorization:{authorize:async r=>{seen=r.capabilityId;return {allowed:r.capabilityId==='registered',reason:'test'}}},scope:async()=>({allowed:true,role:'TECHNICIAN',sites:[site],roles:[],attributes:{}})}),'registered');
 assert.equal((await boundary.context('token',{resource:'fms.work',action:'start',siteId:site})).actorId,'a1');assert.equal(guardSeen,'registered');assert.equal(seen,'registered');
 cap='wrong';await assert.rejects(boundary.context('token',{resource:'fms.work',action:'start',siteId:site}),fail('DENIED'));
 cap='registered';allowed=false;await assert.rejects(boundary.context('token',{resource:'fms.work',action:'start',siteId:site}),fail('DENIED'));
});
test('loopback HTTP pilot end-to-end route action permissions, strict fields, command replay and requester/technician isolation',async()=>{
 const f=fixture();let licensed=true;const roles:Record<string,Role>={r1:'REQUESTER',r2:'REQUESTER',d1:'DISPATCHER',a1:'TECHNICIAN',a2:'TECHNICIAN',s1:'SUPERVISOR'};
 const boundary=new FmsAccessBoundary(rubyHost({session:async token=>roles[token]?{identityId:token,tenantId:t,active:true}:null,capability:async()=>licensed,authorization:{authorize:async r=>({allowed:r.capabilityId==='registered'&&!(r.context.identityId==='d1'&&r.action==='reject'),reason:'test'})},scope:async m=>({allowed:true,role:roles[m.identityId],sites:[site],roles:[],attributes:{}})}),'registered');
 const server=createServer(createReactiveHandler(boundary,f.pilot));server.listen(0,'127.0.0.1');await once(server,'listening');
 const root='http://127.0.0.1:'+(server.address() as {port:number}).port+'/api/fm/pilot/v1/sites/';
 const get=(path:string,token:string)=>fetch(root+path,{headers:{Authorization:'Bearer '+token,'X-Tenant':other}});
 const post=(path:string,token:string,body:unknown)=>fetch(root+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
 try{
  const input=requestInput(),r=await post(site+'/requests','r1',input);assert.equal(r.status,200);const rr=await r.json();
  assert.equal((await (await post(site+'/requests','r1',input)).json()).replayed,true);
  assert.equal((await post(site+'/requests','r1',{...requestInput(),tenant:other})).status,400);
  assert.equal((await get(site+'/requests/'+rr.id,'r2')).status,404);
  assert.equal((await get(otherSite+'/requests','r1')).status,403);
  assert.equal((await get(site+'/requests','forged')).status,403);
  assert.equal((await post(site+'/requests/'+rr.id+'/reject','d1',{commandId:randomUUID(),version:1,reason:'No'})).status,403);
  const a=await post(site+'/requests/'+rr.id+'/assign','d1',{commandId:randomUUID(),version:1,assignee:'a1',priority:'P3'});assert.equal(a.status,200);const w=await a.json();
  assert.equal((await get(site+'/work/'+w.id,'r1')).status,403);
  assert.equal((await post(site+'/work/'+w.id+'/start','a2',{commandId:randomUUID(),version:1,reason:'Wrong'})).status,404);
  assert.equal((await post(site+'/work/'+w.id+'/start','a1',{commandId:randomUUID(),version:1,reason:'Start'})).status,200);
  assert.equal((await post(site+'/work/'+w.id+'/complete','a1',{commandId:randomUUID(),version:2,reason:'Done'})).status,200);
  assert.equal((await post(site+'/work/'+w.id+'/close','s1',{commandId:randomUUID(),version:3,reason:'Reviewed'})).status,200);
  assert.equal((await (await get(site+'/requests/'+rr.id,'r1')).json()).workStatus,'CLOSED');
  assert.equal((await get(site+'/work/'+w.id+'/audit','a1')).status,403);const auditResponse=await get(site+'/work/'+w.id+'/audit','s1');assert.equal(auditResponse.status,200);const audit=await auditResponse.json();assert.equal(audit.items.length,4);assert.equal(audit.items[0].action,'WORK_CLOSE');
  licensed=false;assert.equal((await get(site+'/requests','r1')).status,403);
 }finally{server.closeAllConnections();server.close();await once(server,'close');f.close()}
});
