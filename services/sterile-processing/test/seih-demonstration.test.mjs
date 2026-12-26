import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MachineProfileRegistry } from "@intrusionshield/sterile-processing/seih-registry";
import { demoSchema, demoMapping, demoRecords } from "@intrusionshield/sterile-processing/seih-demo";
import { previewTelemetry } from "@intrusionshield/sterile-processing/seih-profile";
import { initializeSeih, seihTransaction } from "../dist/persistence/seih-sqlite.js";
import { MachineConnector } from "../dist/seih-connector.js";
import { ConnectionDiagnostics } from "../dist/seih-diagnostics.js";
import { ConnectionService } from "../dist/seih-connection-service.js";

const access = { scope: { tenantId: "demo", facilityId: "lima", actorId: "reviewer" }, canRead: true, canManage: true };
const other = { ...access, scope: { ...access.scope, tenantId: "other" } };
const viewer = { ...access, canManage: false };
const draft = {
  format: "tiger-seih-profile-v1",
  profile: { id: "Demo steam sterilizer", version: 1, mapping: demoMapping, temperatureUnit: "C", pressureUnit: "kPa" },
  connection: { endpoint: "https://sterilizer.example.invalid/api/cycles", authentication: "none" },
  schema: demoSchema,
};
function repository(db) {
  return { async transaction(scope, work) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = await work(seihTransaction(db,scope));
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }};
}

test("demonstration profile, synthetic replay, equipment binding and disabled diagnostic persist without a release write", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tiger-integrated-"));
  let db;
  try {
    const path = join(dir, "demo.sqlite");
    db = new DatabaseSync(path, { enableForeignKeyConstraints: true });
    // Same scoped equipment key as the workflow repository; the diagnostic must never update it.
    db.exec("CREATE TABLE sp_equipment(tenant_id TEXT NOT NULL, facility_id TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(tenant_id,facility_id,id)); INSERT INTO sp_equipment VALUES('demo','lima','steam-1','original equipment'); INSERT INTO sp_equipment VALUES('other','lima','other-1','other tenant'); CREATE TABLE sp_demo_release_marker(value TEXT); INSERT INTO sp_demo_release_marker VALUES('unchanged');");
    initializeSeih(db);
    initializeSeih(db); // Initialization is additive and repeatable.
    const repo = repository(db);
    const registry = new MachineProfileRegistry(repo);
    const samples = previewTelemetry(draft.profile, { tenantId:"simulation-only", facilityId:"simulation-only", equipmentId:"simulation-only" }, draft.schema, demoRecords);
    assert.equal(samples.length, 6);
    assert.ok(samples.every(s => s.origin === "simulation" && !("outcome" in s)));
    const revision = await registry.save(access,draft,0);
    await assert.rejects(registry.save(viewer,draft,1), /Forbidden/);
    await assert.rejects(registry.save(access,draft,0), /conflict/);
    assert.equal((await registry.list(other)).length,0);
    await assert.rejects(registry.bind(access,"other-1",revision.id,1),/Equipment not found/);
    await registry.bind(access,"steam-1",revision.id,1);
    let transportCalls=0;
    const connector = new MachineConnector({
      enabled:false, async approve(){return undefined;}, async resolveSecret(){return undefined;},
    }, async () => { transportCalls++; throw new Error("network not allowed"); });
    const connection = new ConnectionService(repo,new ConnectionDiagnostics(connector));
    await assert.rejects(connection.check(viewer,"steam-1"),/Forbidden/);
    await assert.rejects(connection.status(other,"steam-1"),/Equipment not found/);
    assert.equal(await connection.status(access,"steam-1"),null);
    const result = await connection.check(access,"steam-1");
    assert.equal(result.status,"failed");
    assert.equal(result.failure,"disabled");
    assert.equal(result.sampleCount,0);
    assert.equal(transportCalls,0);
    assert.deepEqual(await connection.status(viewer,"steam-1"),result);
    db.close();
    db = new DatabaseSync(path, { enableForeignKeyConstraints: true });
    const reopened = repository(db);
    const persisted = new MachineProfileRegistry(reopened);
    const status = new ConnectionService(reopened,new ConnectionDiagnostics(connector));
    assert.equal((await persisted.list(viewer))[0].version,1);
    assert.deepEqual(await status.status(viewer,"steam-1"),result);
    const second = await persisted.save(access,draft,1);
    await persisted.bind(access,"steam-1",second.id,2);
    assert.equal(await status.status(viewer,"steam-1"),null);
    assert.equal(db.prepare("SELECT count(*) AS n FROM sp_seih_binding_events").get().n,2);
    assert.equal(db.prepare("SELECT payload FROM sp_equipment WHERE id='steam-1'").get().payload,"original equipment");
    assert.equal(db.prepare("SELECT value FROM sp_demo_release_marker").get().value,"unchanged");
  } finally {
    db?.close();
    rmSync(dir,{recursive:true,force:true});
  }
});
