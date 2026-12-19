import {test} from "node:test";
import assert from "node:assert/strict";
import {SqlDirectoryRepository,type SqlDriver,type SqlSession} from "../src/sql-repository.ts";
function fixture(){
 const calls:{sql:string;params:unknown;transaction:boolean}[]=[];
 let active=false;
 const db:SqlDriver={async query<T>(sql:string,params:Parameters<SqlSession["query"]>[1]):Promise<T[]>{calls.push({sql,params,transaction:active});if(sql.startsWith("SELECT COUNT"))return [{total:0}] as T[];return [];},async serializable<T>(work:(tx:SqlSession)=>Promise<T>){active=true;try{return await work(db);}finally{active=false;}}};
 return {repo:new SqlDirectoryRepository(db),calls};
}
test("search binds tenant and query rather than interpolating values",async()=>{const {repo,calls}=fixture();const q="' OR 1=1 --";await repo.searchAccounts("tenant-a",q,0,20);assert.equal(calls.length,2);for(const call of calls){assert.ok(call.sql.includes("TenantId=@tenant"));assert.ok(!call.sql.includes(q));assert.equal((call.params as {q:string}).q,q);assert.ok(call.transaction);}});
test("approved profile writes contact and inbox in the same transaction",async()=>{const {repo,calls}=fixture();await repo.applyApprovedProfile("a",{eventId:"e1",version:1,accountId:"org",profile:{tenantId:"a",profileId:"p1",displayName:"Test",email:"test@example.invalid",approved:true}},"c1");assert.equal(calls.length,4);assert.ok(calls.every(c=>c.transaction));assert.match(calls[2].sql,/INSERT INTO CRM.Contacts/);assert.match(calls[3].sql,/INSERT INTO CRM.OnboardingInbox/);});
test("cross-tenant or unapproved event never queries database",async()=>{const {repo,calls}=fixture();await assert.rejects(repo.applyApprovedProfile("b",{eventId:"e1",version:1,accountId:"org",profile:{tenantId:"a",profileId:"p1",displayName:"Test",email:"test@example.invalid",approved:true}},"c1"));assert.equal(calls.length,0);});
