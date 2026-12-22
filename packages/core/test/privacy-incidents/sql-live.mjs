// Opt-in only. Apply all three migrations to a disposable test database and provision
// two least-privileged logins (runtime & publisher) before running. No schema mutations here.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
const env=process.env;
if(env.RUBY_PRIVACY_SQL_TEST!=='YES'||!/^RubyPrivacyTest_[A-Za-z0-9_]+$/.test(env.RUBY_PRIVACY_SQL_DATABASE??''))throw Error('Refusing to run without explicit disposable RubyPrivacyTest_* database');
for(const key of ['RUBY_PRIVACY_SQL_SERVER','RUBY_PRIVACY_SQL_USER','RUBY_PRIVACY_SQL_PASSWORD','RUBY_PRIVACY_SQL_PUBLISHER_USER','RUBY_PRIVACY_SQL_PUBLISHER_PASSWORD'])if(!env[key])throw Error('Missing '+key);
if(env.RUBY_PRIVACY_SQL_USER===env.RUBY_PRIVACY_SQL_PUBLISHER_USER)throw Error('Separate runtime and publisher logins are required');
const {SqlServerProvider,SqlIncidentRepository,IncidentService,SqlIncidentOutboxWorker,verifyTimeline}=await import('../../dist/index.js');
const config={server:env.RUBY_PRIVACY_SQL_SERVER,port:Number(env.RUBY_PRIVACY_SQL_PORT??1433),database:env.RUBY_PRIVACY_SQL_DATABASE,encrypt:true,trustServerCertificate:false};
const db=new SqlServerProvider({...config,user:env.RUBY_PRIVACY_SQL_USER,password:env.RUBY_PRIVACY_SQL_PASSWORD});
const workerDb=new SqlServerProvider({...config,user:env.RUBY_PRIVACY_SQL_PUBLISHER_USER,password:env.RUBY_PRIVACY_SQL_PUBLISHER_PASSWORD});
const tenant=randomUUID(),other=randomUUID(),actor={tenantId:tenant,identityId:randomUUID()},outsider={tenantId:other,identityId:randomUUID()};
const inputs={title:'Synthetic integration incident',description:'No personal information',category:'PRIVACY',discoveryAt:new Date(Date.now()-1000).toISOString(),severity:'HIGH'};
const auth={allowed:async()=>true},compliance={evaluate:async()=>[{framework:'TEST',ruleVersion:'synthetic',recipient:'Test',deadline:null,basis:'Test only'}]};
try{
 await db.connect();await workerDb.connect();
 const repo=new SqlIncidentRepository(db),service=new IncidentService(repo,auth,compliance);
 const i=await service.create(actor,inputs);await service.create(outsider,inputs);
 assert.equal((await repo.find(tenant,i.id)).id,i.id);assert.equal(await repo.find(other,i.id),undefined);
 assert.equal((await repo.page(tenant,null,1)).length,1);assert.equal((await repo.page(other,null,1)).length,1);
 const concurrent=await Promise.allSettled([service.comment(actor,i.id,1,'First'),service.comment(actor,i.id,1,'Second')]);
 assert.equal(concurrent.filter(x=>x.status==='fulfilled').length,1);
 const saved=await repo.find(tenant,i.id);assert.equal(saved.version,2);assert.ok(verifyTimeline(saved.timeline));
 // Try writing a rewritten historical event directly through the sanctioned
 // write procedure, bypassing the TypeScript protection. The DB must reject.
 const changed=structuredClone(saved);changed.timeline[0].actorId=randomUUID();changed.version++;
 const data={sequence:changed.version,at:new Date().toISOString(),actorId:actor.identityId,type:'COMMENT_ADDED',reference:'test',previousHash:saved.timeline.at(-1).hash};
 const event={...data,hash:createHash('sha256').update(JSON.stringify(data)).digest('hex')};changed.timeline.push(event);
 await assert.rejects(db.query('EXEC privacy.PutIncident @TenantId=@t,@IncidentId=@i,@ExpectedVersion=@v,@Snapshot=@s,@EventJson=@e',[
  {name:'t',value:tenant},{name:'i',value:i.id},{name:'v',value:saved.version},{name:'s',value:JSON.stringify(changed)},{name:'e',value:JSON.stringify(event)}
 ]));
 assert.equal((await repo.find(tenant,i.id)).version,2);
 // Direct data reads and general DML must be denied by both application roles.
 await assert.rejects(db.query('SELECT TOP (1) Snapshot FROM privacy.Incidents'));
 await assert.rejects(db.query('UPDATE privacy.IncidentEvents SET EventJson=EventJson WHERE TenantId=@tenant',[{name:'tenant',value:tenant}]));
 await assert.rejects(workerDb.query('SELECT TOP (1) Snapshot FROM privacy.Incidents'));
 await assert.rejects(workerDb.query('EXEC privacy.GetIncident @TenantId=@tenant,@IncidentId=@id',[{name:'tenant',value:tenant},{name:'id',value:i.id}]));
 const emitted=[];const worker=new SqlIncidentOutboxWorker(workerDb,{publish:async e=>{emitted.push(e)}});
 const result=await worker.runTenant(tenant);assert.equal(result.delivered,2);assert.equal(emitted.length,2);assert.ok(emitted.every(e=>e.tenantId===tenant));
 assert.equal((await worker.runTenant(tenant)).claimed,0);assert.equal((await worker.runTenant(other)).delivered,1);
 // Check the detection index in the real database, including concurrent replay.
 const group=randomUUID(),connector=randomUUID(),eventId=randomUUID(),ref=randomUUID(),owner=randomUUID();
 const detection={tenantId:tenant,connectorId:connector,eventId,groupId:group,source:'EMAIL_SECURITY',signal:'POTENTIAL_DISCLOSURE',severity:'HIGH',observedAt:new Date(Date.now()-1000).toISOString(),ownerId:owner,policyVersion:'synthetic'};
 const source=new IncidentService(repo,auth,compliance,()=>new Date(),undefined,{eligible:async()=>true},undefined,undefined,undefined,{resolve:async()=>detection});
 const receipts=await Promise.all([source.ingestDetection(actor,ref),source.ingestDetection(actor,ref)]);
 assert.equal(receipts.filter(x=>x.outcome==='CREATED').length,1);assert.equal(receipts.filter(x=>x.outcome==='DUPLICATE').length,1);
 const detectedId=receipts[0].incidentId;assert.equal(await repo.detectionIncident(tenant,connector,eventId),detectedId);assert.equal(await repo.detectionIncident(other,connector,eventId),undefined);
 assert.equal((await repo.find(tenant,detectedId)).version,1);
 detection.groupId=randomUUID();await assert.rejects(source.ingestDetection(actor,ref),{code:'CONFLICT'});
 await assert.rejects(db.query('SELECT TOP (1) IncidentId FROM privacy.DetectionReceipts'));
 assert.equal((await worker.runTenant(tenant)).delivered,1);
 console.log('SQL integration passed: durable store, scope, optimistic write, append-only history, privilege separation, outbox delivery, atomic detection replay and tenant scope.');
 console.log('Synthetic rows retained in disposable test DB for audit inspection.');
}finally{await Promise.allSettled([db.disconnect(),workerDb.disconnect()])}
