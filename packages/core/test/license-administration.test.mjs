import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {SqlLicenseAdministration,createLicenseAdminTransactions} from "../dist/licensing/license-administration.js";
import {SqlLicenseBoundGrantReader,LicenseBoundCapabilityGuard} from "../dist/licensing/license-bound-access.js";
import {createDefaultCapabilityRegistry,STERILE_PROCESSING_CORE_CAPABILITY_ID as TIGER} from "../dist/capabilities/defaults.js";
const A="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",B="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const maker={actorId:"11111111-1111-4111-8111-111111111111"},
  approver={actorId:"22222222-2222-4222-8222-222222222222"},
  third={actorId:"33333333-3333-4333-8333-333333333333"};
const NOW=new Date("2026-12-25T12:00:00.123Z"),START=new Date("2026-12-01T00:00:00.000Z"),END=new Date("2026-12-31T23:59:59.999Z");
const all=["core.authentication","core.authorization","core.i18n",TIGER];
function input(overrides={}) {return {licenseNumber:"TIGER-001",type:"TERM",effectiveFrom:START,effectiveUntil:END,capabilityIds:all,reason:"Approved contract",...overrides}}
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),"ruby-license-admin-"));const file=join(dir,"core.sqlite");
 const root = new DatabaseSync(file);
 root.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE Licenses(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,license_number TEXT NOT NULL,license_type TEXT NOT NULL,status TEXT NOT NULL,effective_from TEXT NOT NULL,effective_until TEXT,
 version INTEGER NOT NULL,issued_by TEXT,last_changed_by TEXT,renewal_of TEXT,created_at TEXT,updated_at TEXT,UNIQUE(tenant_id,id),UNIQUE(tenant_id,license_number),
 FOREIGN KEY(tenant_id,renewal_of) REFERENCES Licenses(tenant_id,id));
 CREATE UNIQUE INDEX renewal ON Licenses(tenant_id,renewal_of) WHERE renewal_of IS NOT NULL AND status<>'REVOKED';
 CREATE TABLE Entitlements(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,capability_id TEXT NOT NULL,license_id TEXT NOT NULL,status TEXT NOT NULL,effective_from TEXT,effective_until TEXT,
 revoked_at TEXT,created_at TEXT,updated_at TEXT,UNIQUE(tenant_id,license_id,capability_id));
 CREATE TABLE LicenseAudit(id TEXT PRIMARY KEY,tenant_id TEXT,license_id TEXT,actor_id TEXT,action TEXT,reason TEXT,previous_version INTEGER,resulting_version INTEGER,
 previous_status TEXT,resulting_status TEXT,related_license_id TEXT,capability_ids_json TEXT,occurred_at TEXT,
 FOREIGN KEY(tenant_id,license_id) REFERENCES Licenses(tenant_id,id),FOREIGN KEY(tenant_id,related_license_id) REFERENCES Licenses(tenant_id,id));`);
 let now=NOW,failAudit=false,failGrant=false,opens=0,closed=0;
 function connection(){
  let db;
  const sqlText=sql=>sql.replaceAll(/CONVERT\(datetime2\(7\),\s*(@\w+),\s*126\)/g,"$1");
  const args=params=>Object.fromEntries(params.map(p=>[p.name,p.value]));
  return {
   async connect(){db=new DatabaseSync(":memory:");opens++;db.exec("PRAGMA foreign_keys=ON");db.prepare("ATTACH DATABASE ? AS core").run(file);},
   async beginTransaction(){db.exec("BEGIN IMMEDIATE");},
   async commitTransaction(){db.exec("COMMIT");},
   async rollbackTransaction(){db.exec("ROLLBACK");},
   async disconnect(){db.close();closed++;},
   async query(sql,params){const rows=db.prepare(sqlText(sql)).all(args(params));return {rows,rowCount:rows.length};},
   async execute(sql,params){
    if(failAudit&&sql.includes("INSERT INTO core.LicenseAudit"))throw Error("simulated audit outage");
    if(failGrant&&sql.includes("INSERT INTO core.Entitlements"))throw Error("simulated grant outage");
    return Number(db.prepare(sqlText(sql)).run(args(params)).changes);
   }
  };
 }
 const policy={async authorize(actor,tenant,action){return tenant===A&&[maker.actorId,approver.actorId,third.actorId].includes(actor.actorId)&&(action!=="approve"||actor.actorId!==maker.actorId);}};
 const registry=createDefaultCapabilityRegistry();
 const txs=createLicenseAdminTransactions(connection);
 const service=new SqlLicenseAdministration(txs,registry,policy,()=>now);
 const reader=new SqlLicenseBoundGrantReader({async query(sql,params){const c=connection();await c.connect();try{return await c.query(sql,params)}finally{await c.disconnect()}}});
 const guard=new LicenseBoundCapabilityGuard(registry,reader);
 t.after(()=>{root.close();rmSync(dir,{recursive:true,force:true});});
 const status=(license,next,actor=approver)=>service.changeStatus(actor,A,license.id,license.version,next,"Approved status change");
 return {service,guard,root,status,now:v=>now=v,at:()=>now,failAudit:v=>failAudit=v,failGrant:v=>failGrant=v,counts:()=>({opens,closed})};
}
const issue=(f,overrides)=>f.service.issue(maker,A,input(overrides));
const can=(f,at=f.at())=>f.guard.authorize(A,TIGER,at);
const rows=(f,table)=>f.root.prepare("SELECT * FROM "+table).all();
const code=expected=>error=>error.code===expected;
test("issue pending with all grants, independent approval activates actual license-bound reader",async t=>{
 const f=fixture(t);const pending=await issue(f);
 assert.equal(pending.status,"PENDING");assert.equal(pending.version,1);assert.equal(rows(f,"Entitlements").length,4);
 assert.equal((await can(f)).allowed,false);
 const active=await f.status(pending,"ACTIVE");
 assert.equal(active.status,"ACTIVE");assert.equal(active.version,2);assert.equal((await can(f)).allowed,true);
 const audit=rows(f,"LicenseAudit");assert.equal(audit.length,2);assert.equal(audit[0].action,"ISSUED");assert.equal(audit[1].actor_id,approver.actorId);
 assert.equal((await f.service.get(maker,A,pending.id)).status,"ACTIVE");
 assert.equal((await f.service.list(maker,A)).length,1);
 assert.equal(f.counts().opens,f.counts().closed);
});
test("tenant authorization denies read, issue, status, and assignment before opening transaction",async t=>{
 const f=fixture(t);const p=await issue(f);const prior=f.counts().opens;
 await assert.rejects(f.service.get(maker,B,p.id),code("FORBIDDEN"));
 await assert.rejects(f.service.list(maker,B),code("FORBIDDEN"));
 await assert.rejects(f.service.issue(maker,B,input()),code("FORBIDDEN"));
 await assert.rejects(f.service.assign(maker,B,p.id,1,all,"test"),code("FORBIDDEN"));
 await assert.rejects(f.service.changeStatus(approver,B,p.id,1,"ACTIVE","test"),code("FORBIDDEN"));
 assert.equal(prior,f.counts().opens);
});
test("authorized tenant cannot retrieve or alter a foreign license by known id",async t=>{
 const f=fixture(t);
 f.root.prepare("INSERT INTO Licenses(id,tenant_id,license_number,license_type,status,effective_from,effective_until,version,issued_by,last_changed_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
 .run("cccccccc-cccc-4ccc-8ccc-cccccccccccc",B,"B-1","TERM","PENDING",START.toISOString().slice(0,-1),END.toISOString().slice(0,-1),1,maker.actorId,maker.actorId,"2026-12-01","2026-12-01");
 const foreign="cccccccc-cccc-4ccc-8ccc-cccccccccccc";
 await assert.rejects(f.service.get(maker,A,foreign),code("NOT_FOUND"));
 await assert.rejects(f.service.changeStatus(approver,A,foreign,1,"ACTIVE","test"),code("NOT_FOUND"));
 assert.equal((await f.service.list(maker,A)).length,0);assert.equal(rows(f,"LicenseAudit").length,0);
});
test("pending assignment is versioned, duplicate/stale/active modifications rejected",async t=>{
 const f=fixture(t);const p=await issue(f,{capabilityIds:[TIGER]});
 const updated=await f.service.assign(third,A,p.id,1,all.slice(0,3),"Shared dependencies");
 assert.equal(updated.version,2);assert.equal(rows(f,"Entitlements").length,4);
 await assert.rejects(f.service.assign(maker,A,p.id,1,["core.ai"],"stale"),code("CONFLICT"));
 await assert.rejects(f.service.assign(maker,A,p.id,2,[TIGER],"duplicate"),code("CONFLICT"));
 const active=await f.status(updated,"ACTIVE");
 await assert.rejects(f.service.assign(maker,A,p.id,3,["core.ai"],"immutable"),code("POLICY"));
 assert.equal(active.version,3);assert.equal(rows(f,"LicenseAudit").length,3);
});
test("all issue/assignment contributors are excluded from approval",async t=>{
 const f=fixture(t);let p=await issue(f,{capabilityIds:[TIGER]});
 p=await f.service.assign(approver,A,p.id,1,["core.authentication"],"assignment");
 p=await f.service.assign(third,A,p.id,2,["core.authorization","core.i18n"],"assignment");
 await assert.rejects(f.status(p,"ACTIVE",approver),code("POLICY"));
 await assert.rejects(f.status(p,"ACTIVE",third),code("POLICY"));
 await assert.rejects(f.status(p,"ACTIVE",maker),code("FORBIDDEN"));
 assert.equal((await can(f)).allowed,false);
});
test("suspend/reactivate/revoke and stale state transitions",async t=>{
 const f=fixture(t);const p=await issue(f);const active=await f.status(p,"ACTIVE");
 const suspended=await f.status(active,"SUSPENDED",third);assert.equal((await can(f)).allowed,false);
 await assert.rejects(f.status(active,"REVOKED"),code("CONFLICT"));
 await assert.rejects(f.status(suspended,"ACTIVE",third),code("POLICY"));
 const restored=await f.status(suspended,"ACTIVE");assert.equal((await can(f)).allowed,true);
 const revoked=await f.status(restored,"REVOKED",third);assert.equal((await can(f)).allowed,false);
 await assert.rejects(f.status(revoked,"ACTIVE"),code("POLICY"));
});
test("renewal creates separate pending term and never extends predecessor",async t=>{
 const f=fixture(t);const old=await f.status(await issue(f),"ACTIVE");
 const nextInput=input({licenseNumber:"TIGER-002",effectiveFrom:new Date(END.getTime()+1),effectiveUntil:new Date("2027-12-31T23:59:59.999Z")});
 const next=await f.service.renew(maker,A,old.id,old.version,nextInput);
 assert.equal(next.renewalOf,old.id);assert.equal(next.status,"PENDING");
 const oldSaved=await f.service.get(maker,A,old.id);assert.equal(oldSaved.version,3);assert.equal(oldSaved.effectiveUntil.toISOString(),END.toISOString());
 assert.equal((await can(f,new Date(END.getTime()+1))).allowed,false);
 await assert.rejects(f.service.renew(maker,A,old.id,3,{...nextInput,licenseNumber:"TIGER-003"}),code("CONFLICT"));
 const active=await f.status(next,"ACTIVE");assert.equal(active.status,"ACTIVE");
 assert.equal((await can(f,new Date(END.getTime()+1))).allowed,true);
});
test("revoked pending successor can be replaced; overlapping renewal rejected",async t=>{
 const f=fixture(t);const old=await f.status(await issue(f),"ACTIVE");
 const different=input({licenseNumber:"RENEW",effectiveFrom:END,effectiveUntil:new Date("2027-12-31T00:00:00.000Z")});
 await assert.rejects(f.service.renew(maker,A,old.id,2,different),code("POLICY"));
 different.effectiveFrom=new Date(END.getTime()+1);
 const successor=await f.service.renew(maker,A,old.id,2,different);
 await f.status(successor,"REVOKED",third);
 const replacement=await f.service.renew(maker,A,old.id,3,{...different,licenseNumber:"RENEW-2"});
 assert.equal(replacement.renewalOf,old.id);
});
test("time-determined expiry denies before status change and cannot expire early",async t=>{
 const f=fixture(t);const active=await f.status(await issue(f),"ACTIVE");
 await assert.rejects(f.status(active,"EXPIRED"),code("POLICY"));
 f.now(new Date(END.getTime()+1));assert.equal((await can(f)).allowed,false);
 const expired=await f.status(active,"EXPIRED");assert.equal(expired.status,"EXPIRED");
 await assert.rejects(f.status(expired,"ACTIVE"),code("POLICY"));
});
test("invalid dates, unknown/duplicate capabilities, invalid input never write",async t=>{
 const f=fixture(t);
 for(const override of [{capabilityIds:["no.such"]},{capabilityIds:[TIGER,TIGER]},{effectiveFrom:new Date(NaN)},{effectiveUntil:START},{effectiveUntil:null},{reason:" "},{effectiveUntil:new Date("2026-12-02T00:00:00Z")}])
  await assert.rejects(issue(f,override));
 assert.equal(rows(f,"Licenses").length,0);assert.equal(rows(f,"LicenseAudit").length,0);
});
test("audit failure rolls back all issue rows; grant failure also rolls back",async t=>{
 const f=fixture(t);f.failAudit(true);await assert.rejects(issue(f),/audit outage/);
 assert.equal(rows(f,"Licenses").length,0);assert.equal(rows(f,"Entitlements").length,0);
 f.failAudit(false);f.failGrant(true);await assert.rejects(issue(f),/grant outage/);
 assert.equal(rows(f,"Licenses").length,0);assert.equal(rows(f,"LicenseAudit").length,0);
 assert.equal(f.counts().opens,f.counts().closed);
});
test("audit failure rolls back status, assignment version and grant writes",async t=>{
 const f=fixture(t);const p=await issue(f,{capabilityIds:[TIGER]});f.failAudit(true);
 await assert.rejects(f.service.assign(third,A,p.id,1,all.slice(0,3),"assignment"),/audit outage/);
 assert.equal((await f.service.get(maker,A,p.id)).version,1);assert.equal(rows(f,"Entitlements").length,1);
 await assert.rejects(f.status(p,"ACTIVE"),/audit outage/);
 assert.equal((await f.service.get(maker,A,p.id)).status,"PENDING");
});
test("legacy license lacking an issuer cannot be activated or assigned",async t=>{
 const f=fixture(t);const p=await issue(f);f.root.prepare("UPDATE Licenses SET issued_by=NULL WHERE id=?").run(p.id);
 await assert.rejects(f.status(p,"ACTIVE"),code("POLICY"));
 await assert.rejects(f.service.assign(maker,A,p.id,1,["core.ai"],"legacy"),code("POLICY"));
});
test("transaction lease wrapper rejects concurrent reuse",async()=>{
 let resume;const barrier=new Promise(r=>resume=r);
 const db={async connect(){},async beginTransaction(){},async commitTransaction(){},async rollbackTransaction(){},async disconnect(){}};
 const txs=createLicenseAdminTransactions(()=>db);
 const first=txs.run(async()=>{await barrier;return "ok"});
 await assert.rejects(txs.run(async()=>true),/exclusive connection lease/);
 resume();assert.equal(await first,"ok");
});
test("inspection shows scoped persisted grant and audit records",async t=>{
 const f=fixture(t);const active=await f.status(await issue(f),"ACTIVE");
 const detail=await f.service.inspect(maker,A,active.id);
 assert.equal(detail.license.version,2);assert.deepEqual(detail.grants.map(g=>g.capabilityId).sort(),[...all].sort());
 assert.equal(detail.audit.length,2);assert.equal(detail.audit.find(a=>a.action==="STATUS_CHANGED").resultingVersion,2);
 await assert.rejects(f.service.inspect(maker,B,active.id),code("FORBIDDEN"));
});
test("failed renewal is atomic: predecessor version and successor remain unchanged",async t=>{
 const f=fixture(t);const old=await f.status(await issue(f),"ACTIVE");f.failAudit(true);
 await assert.rejects(f.service.renew(maker,A,old.id,2,input({licenseNumber:"NEW",effectiveFrom:new Date(END.getTime()+1),effectiveUntil:new Date("2027-12-31T00:00:00Z")})),/audit outage/);
 assert.equal((await f.service.get(maker,A,old.id)).version,2);
 assert.equal(rows(f,"Licenses").length,1);assert.equal(rows(f,"Entitlements").length,4);
 assert.equal(rows(f,"LicenseAudit").length,2);
});
test("cleanup failure after commit is distinguishable from unsuccessful mutation",async()=>{
 const db={async connect(){},async beginTransaction(){},async commitTransaction(){},async rollbackTransaction(){assert.fail("committed must not rollback")},async disconnect(){throw Error("close failed")}};
 const txs=createLicenseAdminTransactions(()=>db);
 await assert.rejects(txs.run(async()=>true),e=>e.committed===true&&e.cause.message==="close failed");
});
