import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createSqlServerCaseRepository} from '../sqlserver-repository.mjs';
import {openStore} from '../store.mjs';
import {demoUsers as u} from '../domain.mjs';
const scope={tenantId:'north',identityId:'s1'};
function fixture(){const s=openStore(':memory:');try{return s.detail(u.specialist,'DA-1024')}finally{s.close()}}
const args=params=>Object.fromEntries(params.map(p=>[p.name,p.value]));
function fake({rows=[],affected=1,failAudit=false}={}){
 const calls=[],leases=[];
 const repo=createSqlServerCaseRepository(async()=>{
  const lease={id:leases.length+1,active:false,released:false};leases.push(lease);
  const provider={
   async beginTransaction(){assert.equal(lease.active,false);lease.active=true;calls.push(['begin',lease.id])},
   async query(sql,params){assert.equal(lease.active,true);calls.push(['query',sql,args(params)]);return {rows}},
   async execute(sql,params){assert.equal(lease.active,true);calls.push(['execute',sql,args(params)]);
    if(sql.includes('dam.AuditEvents')){if(failAudit)throw Error('Synthetic audit insert failure');return 1}return affected},
   async commitTransaction(){assert.equal(lease.active,true);lease.active=false;calls.push(['commit',lease.id])},
   async rollbackTransaction(){assert.equal(lease.active,true);lease.active=false;calls.push(['rollback',lease.id])}
  };
  return {provider,release:async()=>{assert.equal(lease.active,false);lease.released=true;calls.push(['release',lease.id])}};
 });
 return {repo,calls,leases};
}
test('SQL Server repository performs tenant-bound parameterized case get/list with read audit',async()=>{
 const c=fixture(),f=fake({rows:[{CaseId:c.id,Version:c.version,Body:JSON.stringify(c)}]});
 const record=await f.repo.get(scope,c.id);assert.equal(record.id,c.id);
 const query=f.calls.find(x=>x[0]==='query');assert.ok(query[1].includes('TenantId=@tenantId')&&query[1].includes('CaseId=@caseId'));
 assert.deepEqual(query[2],{tenantId:'north',caseId:c.id});
 const audit=f.calls.find(x=>x[0]==='execute');assert.equal(audit[2].actorId,'s1');assert.equal(audit[2].eventKind,'Read');assert.equal(audit[2].eventCode,'case.viewed');
 assert.deepEqual(JSON.parse(audit[2].details),{version:c.version});
 const list=await f.repo.list(scope,{limit:1});assert.equal(list.nextCursor,c.id);assert.equal(list.rows.length,1);
 assert.ok(f.leases.every(x=>x.released));assert.equal(f.leases.length,2);
});
test('SQL Server repository creates and version-checks update atomically with sanitized write audit',async()=>{
 const c=fixture(),f=fake();await f.repo.create(scope,c);
 const writes=f.calls.filter(x=>x[0]==='execute');assert.equal(writes.length,2);assert.ok(writes[0][1].startsWith('INSERT INTO dam.Cases'));
 assert.equal(writes[0][2].tenantId,scope.tenantId);assert.equal(JSON.parse(writes[0][2].body).id,c.id);
 const updated={...c,version:c.version+1};
 await f.repo.update(scope,updated,c.version,{eventCode:'case.approval.recorded',policyVersion:2,recordId:'123',reason:'PRIVATE'});
 const query=f.calls.filter(x=>x[0]==='execute').at(-2);assert.match(query[1],/WHERE TenantId=@tenantId AND CaseId=@caseId AND Version=@expectedVersion/);
 assert.equal(query[2].expectedVersion,c.version);
 const audit=f.calls.filter(x=>x[0]==='execute').at(-1);assert.deepEqual(JSON.parse(audit[2].details),{version:updated.version,policyVersion:2,recordId:'123'});
 assert.ok(!JSON.stringify(audit).includes('PRIVATE'));assert.ok(f.leases.every(x=>x.released));
});
test('SQL Server stale write and audit failure roll back and release transaction scope',async()=>{
 const c=fixture(),next={...c,version:2};
 const stale=fake({affected:0});await assert.rejects(stale.repo.update(scope,next,1),{status:409});
 assert.equal(stale.calls.filter(x=>x[0]==='execute').length,1);
 assert.ok(stale.calls.some(x=>x[0]==='rollback'));assert.ok(!stale.calls.some(x=>x[0]==='commit'));
 const auditFail=fake({failAudit:true});await assert.rejects(auditFail.repo.create(scope,c),/Synthetic audit insert failure/);
 assert.ok(auditFail.calls.some(x=>x[0]==='rollback'));assert.ok(!auditFail.calls.some(x=>x[0]==='commit'));assert.ok(auditFail.leases.every(x=>x.released));
});
test('SQL Server repository rejects untrusted scope, mismatched tenant and corrupt case body',async()=>{
 const c=fixture(),f=fake();await assert.rejects(f.repo.get({tenantId:'',identityId:'s1'},c.id),{status:403});assert.equal(f.leases.length,0);
 await assert.rejects(f.repo.create({tenantId:'south',identityId:'s2'},c),{status:403});
 assert.ok(f.calls.some(x=>x[0]==='rollback'));
 const corrupt=fake({rows:[{CaseId:c.id,Version:2,Body:JSON.stringify(c)}]});
 await assert.rejects(corrupt.repo.get(scope,c.id),{status:500});assert.ok(corrupt.calls.some(x=>x[0]==='rollback'));
 const wrong=fake({rows:[{CaseId:'DA-OTHER',Version:1,Body:JSON.stringify({...c,id:'DA-OTHER'})}]});
 await assert.rejects(wrong.repo.get(scope,c.id),{status:500});
 await assert.rejects(f.repo.list(scope,{limit:101}),{status:400});
});
test('parallel SQL repository operations obtain distinct transaction scopes',async()=>{
 const c=fixture(),f=fake({rows:[{CaseId:c.id,Version:1,Body:JSON.stringify(c)}]});
 await Promise.all([f.repo.get(scope,c.id),f.repo.get(scope,c.id)]);
 assert.equal(f.leases.length,2);assert.ok(f.leases.every(x=>x.released));assert.deepEqual(f.calls.filter(x=>x[0]==='begin').map(x=>x[1]),[1,2]);
});
test('SQL migration structural checks for tenant keys, version, audit and outbox',async()=>{
 const sql=await readFile(new URL('../sql/001_dam_schema.sql',import.meta.url),'utf8');
 for(const table of ['EmployeeDirectory','Cases','AuditEvents','TenantSettings','HrisImportReceipts','ReminderOutbox','SchemaMigrations']) assert.match(sql,new RegExp('CREATE TABLE dam\\.'+table));
 assert.match(sql,/PRIMARY KEY \(TenantId,CaseId\)/);
 assert.match(sql,/FOREIGN KEY \(TenantId,EmployeeId\) REFERENCES dam\.EmployeeDirectory\(TenantId,EmployeeId\)/);
 assert.match(sql,/FOREIGN KEY\(TenantId,CaseId\) REFERENCES dam\.Cases\(TenantId,CaseId\)/);
 assert.match(sql,/ISJSON\(Body\)=1/);assert.match(sql,/BEGIN TRANSACTION/);assert.match(sql,/COMMIT TRANSACTION/);
 assert.doesNotMatch(sql,/\bDROP\s+TABLE\b|\bTRUNCATE\s+TABLE\b/i);
});
