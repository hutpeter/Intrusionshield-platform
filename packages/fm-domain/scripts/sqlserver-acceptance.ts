// Operator-invoked test for a manually created, disposable LOCAL SQL Server DB.
// Never run on Azure or an existing customer database. No schema cleanup/delete.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {resolve,isAbsolute} from 'node:path';
import {importEstate,type EstateProvider,type ProviderFactory} from '../src/estate-sql.ts';
import {validateEstate} from '../src/estate-snapshot.ts';
import {SqlReactivePilot} from '../src/reactive-pilot.ts';
import type {Context} from '../src/fm.ts';
const env=process.env;
async function main(){
 const server=env.FMS_SQL_TEST_HOST??'127.0.0.1',database=env.FMS_SQL_TEST_DATABASE??'',port=Number(env.FMS_SQL_TEST_PORT??1433);
 assert.equal(env.FMS_SQL_TEST_CONFIRM,'disposable-local-database','Explicit disposable-local-database confirmation required');
 assert.ok(['localhost','127.0.0.1','::1'].includes(server),'Only local SQL Server is supported');
 assert.match(database,/^RubyFmsTest_[A-Za-z0-9_]{1,64}$/,'Use a dedicated disposable RubyFmsTest_ database');
 assert.ok(Number.isInteger(port)&&port>=1&&port<=65535,'Invalid port');
 assert.ok(env.FMS_SQL_TEST_USER&&env.FMS_SQL_TEST_PASSWORD,'Supply test credentials via environment variables');
 const modulePath=env.FMS_CORE_DIST;
 assert.ok(modulePath&&isAbsolute(modulePath),'FMS_CORE_DIST must be the absolute local built Core index.js path');
 const core=await import(pathToFileURL(resolve(modulePath)).href);
 assert.equal(typeof core.SqlServerProvider,'function','Core SqlServerProvider export required');
 const opts={server,port,database,user:env.FMS_SQL_TEST_USER,password:env.FMS_SQL_TEST_PASSWORD,encrypt:true,trustServerCertificate:env.FMS_SQL_TEST_TRUST_LOCAL_CERT==='yes'};
 const factory:ProviderFactory=()=>new core.SqlServerProvider(opts) as EstateProvider;
 const ddl=factory();await ddl.connect();
 try{
  const name=await ddl.query<{db:string}>('SELECT DB_NAME() AS db');assert.equal(name.rows[0]?.db,database,'Connected to unexpected database');
  // Both scripts are versioned, deliberately replayed to exercise receipt behavior.
  for(let attempt=0;attempt<2;attempt++)for(const name of ['001_estate_read_model.sql','002_reactive_pilot.sql'])await ddl.execute(readFileSync(new URL('../sql/'+name,import.meta.url),'utf8'));
  const migrations=await ddl.query<{version:number}>('SELECT Version AS version FROM FMS.EstateMigration WHERE Version IN(1,2) ORDER BY Version');
  assert.deepEqual(migrations.rows.map(r=>r.version),[1,2]);
 }finally{await ddl.disconnect()}
 const tenant='pilot-'+randomUUID(),other='pilot-'+randomUUID(),site=randomUUID(),asset=randomUUID(),source='fixture';
 const snapshot=validateEstate(source,[{tenant:source,id:site,site,parent:null,kind:'SITE',code:'TEST',name:'Synthetic SQL Server site',timezone:'UTC'}],[{tenant:source,id:asset,site,location:site,tag:'PUMP',name:'Synthetic pump',category:'Mechanical',status:'ACTIVE',manufacturer:null,model:null,serial:null,condition:3,version:1}]);
 assert.equal((await importEstate(factory,tenant,'test-operator',snapshot,snapshot.digest)).status,'IMPORTED');
 assert.equal((await importEstate(factory,tenant,'test-operator',snapshot,snapshot.digest)).status,'ALREADY_IMPORTED');
 await importEstate(factory,other,'test-operator',snapshot,snapshot.digest);
 let injectReceipt=false;
 const checkedFactory:ProviderFactory=()=>{
  const db=factory();const execute=db.execute.bind(db);
  // Actual engine transaction, deliberately fail before the command receipt insert.
  db.execute=async(sql,params)=>{if(injectReceipt&&sql.includes('INSERT FMS.PilotCommand'))throw Error('intentional receipt failure');return execute(sql,params)};
  return db;
 };
 const service=new SqlReactivePilot(checkedFactory,{canAssign:async(t,s,a)=>t===tenant&&s===site&&a==='tech',policy:async()=>({id:'test-policy',version:1,responseMinutes:30,resolutionMinutes:90,calendarVersion:null,calendar:null})},()=>new Date('2026-12-26T12:00:00.000Z'));
 const ctx=(role:Context['role'],actorId:string,tenantId=tenant):Context=>({tenantId,actorId,role,sites:[site]});
 const r=ctx('REQUESTER','requester'),d=ctx('DISPATCHER','dispatch'),tech=ctx('TECHNICIAN','tech'),s=ctx('SUPERVISOR','supervisor');
 const input={commandId:randomUUID(),location:site,asset,description:'Synthetic request'};
 injectReceipt=true;await assert.rejects(service.submit(r,site,input),/intentional receipt failure/);injectReceipt=false;
 assert.equal((await service.list(r,site,'REQUEST')).items.length,0);
 const dual=await Promise.all([service.submit(r,site,input),service.submit(r,site,input)]);
 assert.equal(dual[0].id,dual[1].id);assert.equal(dual.filter(x=>x.replayed).length,1);
 const requestId=dual[0].id;
 await assert.rejects(service.request(ctx('REQUESTER','requester',other),site,requestId));
 const a={commandId:randomUUID(),id:requestId,version:1,assignee:'tech',priority:'P3' as const};
 injectReceipt=true;await assert.rejects(service.assign(d,site,a),/intentional receipt failure/);injectReceipt=false;
 assert.equal((await service.request(r,site,requestId)).status,'SUBMITTED');
 const w=await service.assign(d,site,a);assert.equal((await service.assign(d,site,a)).replayed,true);
 assert.equal((await service.work(tech,site,w.id)).responseDue,'2026-12-26T12:30:00.000Z');
 assert.equal((await service.work(tech,site,w.id)).due,'2026-12-26T13:30:00.000Z');
 await service.transition(tech,site,{commandId:randomUUID(),id:w.id,version:1,action:'START',reason:'Synthetic start'});
 await service.transition(tech,site,{commandId:randomUUID(),id:w.id,version:2,action:'COMPLETE',reason:'Synthetic completion'});
 await service.transition(s,site,{commandId:randomUUID(),id:w.id,version:3,action:'CLOSE',reason:'Synthetic review'});
 assert.equal((await service.request(r,site,requestId)).workStatus,'CLOSED');
 assert.equal((await service.audit(s,site,'WORK',w.id)).items.length,4);
 console.log('Local SQL Server acceptance passed; disposable test data retained for inspection.');
}
main().catch(e=>{
 // Avoid dumping SQL credentials, connection details or raw errors to shared logs.
 console.error('Local SQL Server acceptance failed. Inspect the local configuration and provider diagnostics securely.');
 // Expose only assertion messages concerning test/validation, never native connection payloads.
 if(e instanceof assert.AssertionError)console.error(e.message);
 process.exitCode=1;
});
