import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LicenseBoundCapabilityGuard, SqlLicenseBoundGrantReader } from "../dist/licensing/license-bound-access.js";
import { createDefaultCapabilityRegistry, STERILE_PROCESSING_CORE_CAPABILITY_ID as TIGER } from "../dist/capabilities/defaults.js";
import { InMemoryCapabilityRegistry } from "../dist/capabilities/registry.js";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const now = new Date("2026-12-25T12:00:00.123Z");
const ts = now.toISOString().slice(0, -1);
const from = "2026-12-01T00:00:00.000";
const past = "2026-12-24T23:59:59.999";
const future = "2026-12-26T00:00:00.000";
const required = ["core.authentication", "core.authorization", "core.i18n", TIGER];

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "ruby-license-bound-"));
  const file = join(dir, "license.sqlite");
  let db;
  const open = () => {
    db = new DatabaseSync(":memory:");
    db.prepare("ATTACH DATABASE ? AS core").run(file);
  };
  open();
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  db.exec(`CREATE TABLE core.Licenses(id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, status TEXT NOT NULL, effective_from TEXT NOT NULL, effective_until TEXT);
    CREATE TABLE core.Entitlements(id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, capability_id TEXT NOT NULL, license_id TEXT NOT NULL, status TEXT NOT NULL, effective_from TEXT NOT NULL, effective_until TEXT, revoked_at TEXT);`);
  let counter = 0, reads = 0;
  const license = (id, tenant=A, status="ACTIVE", start=from, end=null) =>
    db.prepare("INSERT INTO core.Licenses VALUES (?,?,?,?,?)").run(id,tenant,status,start,end);
  const grant = (cap, lid, tenant=A, status="ACTIVE", start=from, end=null, revoked=null) =>
    db.prepare("INSERT INTO core.Entitlements VALUES (?,?,?,?,?,?,?,?)").run(String(++counter),tenant,cap,lid,status,start,end,revoked);
  const reader = new SqlLicenseBoundGrantReader({
    async query(sql, params) {
      reads++;
      assert.deepEqual(params.map(p=>p.name), ["tenantId","at"]);
      assert.match(sql, /e\.tenant_id = @tenantId/);
      assert.match(sql, /l\.id = e\.license_id AND l\.tenant_id = e\.tenant_id/);
      assert.ok(!sql.includes(params[0].value));
      // SQLite executes the same relational join/filter against persistent fixtures;
      // only SQL Server's explicit DATETIME2 conversion is replaced (ISO UTC text).
      const rows = db.prepare(sql.replaceAll("CONVERT(datetime2(7), @at, 126)", "@at"))
        .all(Object.fromEntries(params.map(p=>[p.name,p.value])));
      return {rows,rowCount:rows.length};
    }
  });
  const guard = new LicenseBoundCapabilityGuard(createDefaultCapabilityRegistry(),reader);
  return {license,grant,guard,reader,reads:()=>reads,exec:(sql)=>db.exec(sql),reopen:()=>{db.close();open()}};
}
const check = (f, tenant=A, at=now) => f.guard.authorize(tenant,TIGER,at);
function baseline(f) {
  f.license("base"); required.forEach(cap=>f.grant(cap,"base"));
}
test("active product and transitive dependencies survive database reopen", async t=>{
  const f=fixture(t);baseline(f);f.reopen();
  assert.deepEqual(await check(f),{allowed:true,capabilityId:TIGER});
  assert.equal(f.reads(),1);
});
test("shared dependencies without Tiger do not grant Tiger", async t=>{
  const f=fixture(t);f.license("base");required.slice(0,-1).forEach(cap=>f.grant(cap,"base"));
  assert.equal((await check(f)).reason,"PRODUCT_NOT_GRANTED");
});
test("missing transitive dependency denies", async t=>{
  const f=fixture(t);f.license("base");required.slice(1).forEach(cap=>f.grant(cap,"base"));
  assert.equal((await check(f)).reason,"DEPENDENCY_NOT_GRANTED");
});
test("unrelated active license cannot resurrect suspended, expired or revoked Tiger license", async t=>{
  const f=fixture(t);f.license("base");required.slice(0,-1).forEach(cap=>f.grant(cap,"base"));
  for(const status of ["SUSPENDED","EXPIRED","REVOKED","PENDING"]){
    f.license(status,A,status);f.grant(TIGER,status);
    assert.equal((await check(f)).reason,"PRODUCT_NOT_GRANTED");
  }
});
test("orphaned and cross-tenant license reference rejected", async t=>{
  const f=fixture(t);f.license("base");required.slice(0,-1).forEach(cap=>f.grant(cap,"base"));
  f.license("foreign",B);f.grant(TIGER,"foreign");f.grant(TIGER,"missing");
  assert.equal((await check(f)).reason,"PRODUCT_NOT_GRANTED");
  assert.equal((await check(f,B)).reason,"PRODUCT_NOT_GRANTED");
});
test("license and grant windows both matter, including milliseconds", async t=>{
  const f=fixture(t);f.license("base");required.slice(0,-1).forEach(cap=>f.grant(cap,"base"));
  f.license("expired",A,"ACTIVE",from,past);f.grant(TIGER,"expired");
  f.license("future",A,"ACTIVE",future);f.grant(TIGER,"future");
  f.grant(TIGER,"base",A,"ACTIVE",future);f.grant(TIGER,"base",A,"ACTIVE",from,past);
  assert.equal((await check(f)).reason,"PRODUCT_NOT_GRANTED");
  f.license("boundary",A,"ACTIVE",from,ts);f.grant(TIGER,"boundary",A,"ACTIVE",from,ts);
  assert.equal((await check(f)).allowed,true);
  assert.equal((await check(f,A,new Date(now.getTime()+1))).reason,"PRODUCT_NOT_GRANTED");
});
test("revoked or non-active grants cannot unlock a valid license", async t=>{
  const f=fixture(t);f.license("base");required.slice(0,-1).forEach(cap=>f.grant(cap,"base"));
  f.grant(TIGER,"base",A,"REVOKED");f.grant(TIGER,"base",A,"SUSPENDED");f.grant(TIGER,"base",A,"ACTIVE",from,null,past);
  assert.equal((await check(f)).reason,"PRODUCT_NOT_GRANTED");
});
test("license revocation and renewal are re-evaluated without cached authorization", async t=>{
  const f=fixture(t);baseline(f);assert.equal((await check(f)).allowed,true);
  f.exec("UPDATE core.Licenses SET status='REVOKED' WHERE id='base'");
  assert.equal((await check(f)).reason,"PRODUCT_NOT_GRANTED");
  f.license("replacement");required.forEach(cap=>f.grant(cap,"replacement"));
  assert.equal((await check(f)).allowed,true);
});
test("multiple licensed dependencies can be independently granted", async t=>{
  const f=fixture(t);f.license("base");f.license("tiger");required.slice(0,-1).forEach(cap=>f.grant(cap,"base"));f.grant(TIGER,"tiger");
  assert.equal((await check(f)).allowed,true);
});
test("invalid scopes and unregistered capabilities do not query storage", async t=>{
  const f=fixture(t);assert.equal((await check(f,"x' OR 1=1")).reason,"INVALID_SCOPE");
  assert.equal((await check(f,A,new Date(NaN))).reason,"INVALID_SCOPE");
  assert.equal((await f.guard.authorize(A,"no.such.product",now)).reason,"UNKNOWN_CAPABILITY");
  assert.equal(f.reads(),0);
});
test("disabled dependency denies even with a grant", async()=>{
  const reg = new InMemoryCapabilityRegistry();
  for (const cap of createDefaultCapabilityRegistry().list()) reg.register({...cap,status:cap.id==="core.authentication"?"DISABLED":cap.status});
  const guard = new LicenseBoundCapabilityGuard(reg,{async listActiveCapabilityIds(){throw Error("must not query")}});
  assert.equal((await guard.authorize(A,TIGER,now)).reason,"INACTIVE_DEPENDENCY");
});
test("database outage propagates rather than returning allow", async()=>{
  const guard = new LicenseBoundCapabilityGuard(createDefaultCapabilityRegistry(),new SqlLicenseBoundGrantReader({async query(){throw Error("offline")}}));
  await assert.rejects(guard.authorize(A,TIGER,now),/offline/);
});
test("malformed persisted capability IDs fail closed",async()=>{
  const reader=new SqlLicenseBoundGrantReader({async query(){return {rows:[{capability_id:null}],rowCount:1}}});
  await assert.rejects(reader.listActiveCapabilityIds(A,now),/Invalid persisted/);
});
