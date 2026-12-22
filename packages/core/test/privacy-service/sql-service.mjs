// Runs only in a disposable, loopback SQL Server container. No customer credentials/data.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {once} from 'node:events';
import sql from 'mssql';
import {SqlServerProvider,SqlIncidentOutboxWorker,createSqlPrivacyService,verifyTimeline} from '../../dist/index.js';
import {createPrivacyHttpServer} from '../../service/privacy/http.mjs';
import {fixture} from './fixture.mjs';
if(process.env.RUBY_PRIVACY_DISPOSABLE_SQL!=='YES'||!process.env.RUBY_PRIVACY_TEST_SA_PASSWORD)throw Error('Explicit disposable SQL test required');
const database='RubyPrivacyTest_'+randomUUID().replaceAll('-','');
const runtime='ruby_runtime_'+database.slice(-12),publisher='ruby_publisher_'+database.slice(-12);
const runtimePassword='Test!R'+randomUUID(),publisherPassword='Test!P'+randomUUID();
const opts={server:'127.0.0.1',port:1433,encrypt:true,trustServerCertificate:true};
const cfg={server:opts.server,port:opts.port,user:'sa',password:process.env.RUBY_PRIVACY_TEST_SA_PASSWORD,database:'master',options:{encrypt:true,trustServerCertificate:true},connectionTimeout:3000};
let admin;
for(let i=0;i<45;i++){const pool=new sql.ConnectionPool(cfg);try{admin=await pool.connect();break}catch{await pool.close().catch(()=>{});await new Promise(r=>setTimeout(r,2000))}}
if(!admin)throw Error('Disposable SQL container did not become available');
let db,workerDb,server,dbAdmin;
const f=fixture(),privacy='/api/v1/privacy/incidents',security='/api/v1/security/detection';
try{
 await admin.request().batch(`CREATE DATABASE [${database}];`);
 await admin.request().batch(`CREATE LOGIN [${runtime}] WITH PASSWORD=N'${runtimePassword}'; CREATE LOGIN [${publisher}] WITH PASSWORD=N'${publisherPassword}';`);
 dbAdmin=await new sql.ConnectionPool({...cfg,database}).connect();
 for(const file of ['privacy-incidents/001_incident_store.sql','privacy-incidents/002_outbox_delivery.sql','privacy-incidents/003_detection_intake.sql','security-detection/001_security_detection.sql','security-detection/002_security_connectors.sql']){
  const text=await readFile(new URL('../../migrations/'+file,import.meta.url),'utf8');
  for(const batch of text.split(/^\s*GO\s*$/gim).filter(s=>s.trim()))await dbAdmin.request().batch(batch);
 }
 await dbAdmin.request().batch(`CREATE USER [${runtime}] FOR LOGIN [${runtime}]; CREATE USER [${publisher}] FOR LOGIN [${publisher}];
 ALTER ROLE ruby_privacy_runtime ADD MEMBER [${runtime}]; ALTER ROLE ruby_security_detection_runtime ADD MEMBER [${runtime}]; ALTER ROLE ruby_security_connectors_runtime ADD MEMBER [${runtime}]; ALTER ROLE ruby_privacy_publisher ADD MEMBER [${publisher}];`);
 const createDb=()=>new SqlServerProvider({...opts,database,user:runtime,password:runtimePassword});
 db=createDb();await db.connect();
 workerDb=new SqlServerProvider({...opts,database,user:publisher,password:publisherPassword});await workerDb.connect();
 let origin;
 async function start(){const service=createSqlPrivacyService(db,f.ports);assert.equal(await service.ready(),true);server=createPrivacyHttpServer(service);server.listen(0,'127.0.0.1');await once(server,'listening');origin='http://127.0.0.1:'+server.address().port}
 async function stop(){await new Promise(resolve=>{server.close(resolve);server.closeAllConnections()});server=undefined}
 async function call(path,actor='investigator',data,version,status=200){
  const headers={Authorization:'Bearer '+f.tokens[actor],...(data===undefined?{}:{'Content-Type':'application/json'}),...(version===undefined?{}:{'If-Match':'"'+version+'"'})};
  const res=await fetch(origin+path,{method:data===undefined?'GET':'POST',headers,...(data===undefined?{}:{body:JSON.stringify(data)})});const body=await res.json();
  assert.equal(res.status,status,path+' '+res.status+' '+JSON.stringify(body));return body;
 }
 await start();await call('/api/v1/privacy/workspace/session');
 const rule=await call(security+'/rules','investigator',{definition:{name:'Synthetic Athena high volume',kind:'SENSITIVE_ACCESS',sources:['ATHENA'],minimumSensitivity:'HIGH',scope:'SUBJECT',condition:{mode:'THRESHOLD',metric:'QUANTITY',minimum:100,windowMinutes:60},severity:'HIGH',correlation:{key:'synthetic-access',scope:'SUBJECT',windowMinutes:60},privacySignal:'POTENTIAL_UNAUTHORIZED_ACCESS'}},undefined,201);
 await call(security+'/rules/'+rule.id+'/approve','investigator',{version:rule.version},undefined,403);
 await call(security+'/rules/'+rule.id+'/approve','officer',{version:rule.version});
 const connector=await call(security+'/connectors','investigator',{definition:{name:'Test Athena',source:'ATHENA',machineId:f.actors.machine.identityId,expectedIntervalMinutes:60}},undefined,201);
 await call(security+'/connectors/'+connector.id+'/approve','officer',{});
 const ref=randomUUID();f.records.set(ref,{tenantId:f.tenant,connectorId:connector.id,eventId:randomUUID(),source:'ATHENA',eventType:'PATIENT_RECORD_READ',observedAt:new Date().toISOString(),subjectId:randomUUID(),resourceId:null,quantity:1200,sensitivity:'RESTRICTED'});
 const ingestion=await call(security+'/connectors/'+connector.id+'/ingest','machine',{eventRef:ref});assert.equal(ingestion.forwarded,1);
 const replay=await call(security+'/connectors/'+connector.id+'/ingest','machine',{eventRef:ref});assert.equal(replay.outcome,'DUPLICATE');
 const cases=await call(privacy);assert.equal(cases.items.length,1);let incident=cases.items[0];
 await call(privacy+'/'+incident.id,'other',undefined,undefined,404);
 const change=async (cmd,data,actor='investigator')=>incident=await call(privacy+'/'+incident.id+'/'+cmd,actor,data,incident.version);
 const move=next=>change('transition',{next,reason:'Synthetic acceptance'},next==='CLOSED'?'officer':'investigator');
 incident=await call(privacy+'/'+incident.id);
 const history=await call(privacy+'/'+incident.id+'/detection-history');
 await change('detection-review',{eventDigest:history.items[0].receipt.eventDigest,decision:'RELEVANT',reason:'Synthetic test'});
 await move('TRIAGE');await change('classify',{breach:'CONFIRMED',persons:1200,dataCategories:['Synthetic health data'],systems:['Athena test']});
 await move('CONTAINMENT');await move('INVESTIGATION');await change('task',{title:'Correct synthetic control'});
 await move('ASSESSMENT');await change('assess',{sensitivity:4,misuse:3,harm:4,containment:2,rationale:'Synthetic test'});
 await move('DECISION');await call(privacy+'/'+incident.id+'/decide','investigator',{rrosh:'YES',rationale:'Must be independent'},incident.version,403);
 await change('decide',{rrosh:'YES',rationale:'Synthetic approved determination'},'officer');
 const id=incident.obligations[0].id;await change('obligation',{obligationId:id,kind:'APPROVE',detail:'Synthetic record'},'officer');
 await change('obligation',{obligationId:id,kind:'DONE',detail:'Synthetic record retained'},'officer');
 await move('REMEDIATION');await change('complete-task',{taskId:incident.tasks[0].id});await move('LESSONS');await move('CLOSED');
 assert.equal(incident.stage,'CLOSED');assert.ok(verifyTimeline(incident.timeline));
 await stop();await db.disconnect();db=createDb();await db.connect();await start();
 const stored=await call(privacy+'/'+incident.id);assert.equal(stored.version,incident.version);assert.equal(stored.stage,'CLOSED');assert.ok(verifyTimeline(stored.timeline));
 const registry=await call(security+'/connectors');assert.equal(registry.items[0].id,connector.id);
 const rules=await call(security+'/rules');assert.ok(rules.items.some(x=>x.id===rule.id));
 const events=[];const worker=new SqlIncidentOutboxWorker(workerDb,{publish:async e=>events.push(e)});
 const result=await worker.runTenant(f.tenant,100);assert.equal(result.delivered,stored.version);assert.equal(events.length,stored.version);assert.ok(events.every(e=>e.tenantId===f.tenant&&e.incidentId===stored.id));assert.equal((await worker.runTenant(f.tenant)).claimed,0);
 await assert.rejects(db.query('SELECT TOP (1) Snapshot FROM privacy.Incidents'));await assert.rejects(workerDb.query('SELECT TOP (1) Snapshot FROM privacy.Incidents'));await assert.rejects(db.query('EXEC privacy.ClaimOutbox @TenantId=@t',[{name:'t',value:f.tenant}]));
 console.log('PASS: HTTP → SQL connector/rule → case → independent approval → closure → restart → outbox + least privilege');
}finally{
 if(server)await new Promise(r=>{server.close(r);server.closeAllConnections()});
 await Promise.allSettled([db?.disconnect(),workerDb?.disconnect(),dbAdmin?.close(),admin.close()]);
}
