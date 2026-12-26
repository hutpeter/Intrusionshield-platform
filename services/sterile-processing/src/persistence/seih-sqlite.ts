import type { DatabaseSync } from "node:sqlite";
import type { ProfileScope, ProfileRevision, ProfileTransaction, EquipmentBinding, ConnectionStatus } from "@intrusionshield/sterile-processing/seih-registry";

/** Called by existing local repository inside its initialization boundary. */
export function initializeSeih(db: DatabaseSync): void {
  db.exec(`
CREATE TABLE IF NOT EXISTS sp_seih_profiles(
 tenant_id TEXT NOT NULL, facility_id TEXT NOT NULL, id TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version>0), payload TEXT NOT NULL CHECK(json_valid(payload)),
 PRIMARY KEY(tenant_id,facility_id,id,version)
);
CREATE TABLE IF NOT EXISTS sp_seih_bindings(
 tenant_id TEXT NOT NULL, facility_id TEXT NOT NULL, equipment_id TEXT NOT NULL,
 profile_id TEXT NOT NULL, profile_version INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,facility_id,equipment_id),
 FOREIGN KEY(tenant_id,facility_id,equipment_id) REFERENCES sp_equipment(tenant_id,facility_id,id),
 FOREIGN KEY(tenant_id,facility_id,profile_id,profile_version) REFERENCES sp_seih_profiles(tenant_id,facility_id,id,version)
);
CREATE TABLE IF NOT EXISTS sp_seih_connection_status(
 tenant_id TEXT NOT NULL, facility_id TEXT NOT NULL, equipment_id TEXT NOT NULL,
 payload TEXT NOT NULL CHECK(json_valid(payload)),
 PRIMARY KEY(tenant_id,facility_id,equipment_id),
 FOREIGN KEY(tenant_id,facility_id,equipment_id) REFERENCES sp_equipment(tenant_id,facility_id,id)
);
CREATE TABLE IF NOT EXISTS sp_seih_binding_events(
 event_id INTEGER PRIMARY KEY, tenant_id TEXT NOT NULL, facility_id TEXT NOT NULL,
 equipment_id TEXT NOT NULL, profile_id TEXT NOT NULL, profile_version INTEGER NOT NULL,
 actor_id TEXT NOT NULL, created_at TEXT NOT NULL
);`);
}
/** Must be invoked only inside the existing repository transaction/lock. */
export function seihTransaction(db:DatabaseSync,s:ProfileScope):ProfileTransaction {
  const args=[s.tenantId,s.facilityId] as const;
  function decode(row:unknown):ProfileRevision|undefined {
    if(!row) return undefined;
    const r=JSON.parse((row as {payload:string}).payload) as ProfileRevision;
    if(r.tenantId!==s.tenantId || r.facilityId!==s.facilityId) throw new Error("Scope mismatch");
    return r;
  }
  return {
    async binding(id){
      const row=db.prepare("SELECT profile_id,profile_version FROM sp_seih_bindings WHERE tenant_id=? AND facility_id=? AND equipment_id=?").get(...args,id) as {profile_id:string;profile_version:number}|undefined;
      return row?{tenantId:s.tenantId,facilityId:s.facilityId,equipmentId:id,profileId:row.profile_id,profileVersion:row.profile_version}:undefined;
    },
    async connectionStatus(id){
      const row=db.prepare("SELECT payload FROM sp_seih_connection_status WHERE tenant_id=? AND facility_id=? AND equipment_id=?").get(...args,id) as {payload:string}|undefined;
      if(!row)return undefined;
      const status=JSON.parse(row.payload) as ConnectionStatus;
      if(status.tenantId!==s.tenantId||status.facilityId!==s.facilityId||status.equipmentId!==id)throw new Error("Scope mismatch");
      return status;
    },
    async saveConnectionStatus(status){
      if(status.tenantId!==s.tenantId||status.facilityId!==s.facilityId)throw new Error("Scope mismatch");
      db.prepare("INSERT INTO sp_seih_connection_status(tenant_id,facility_id,equipment_id,payload) VALUES(?,?,?,?) ON CONFLICT(tenant_id,facility_id,equipment_id) DO UPDATE SET payload=excluded.payload").run(...args,status.equipmentId,JSON.stringify(status));
    },
    async latest(id){return decode(db.prepare("SELECT payload FROM sp_seih_profiles WHERE tenant_id=? AND facility_id=? AND id=? ORDER BY version DESC LIMIT 1").get(...args,id));},
    async revision(id,version){return decode(db.prepare("SELECT payload FROM sp_seih_profiles WHERE tenant_id=? AND facility_id=? AND id=? AND version=?").get(...args,id,version));},
    async list(){
      const rows=db.prepare("SELECT payload FROM sp_seih_profiles WHERE tenant_id=? AND facility_id=? ORDER BY id,version DESC LIMIT 1001").all(...args);
      if(rows.length>1000) throw new Error("Profile history requires pagination");
      return rows.map(r=>decode(r)!);
    },
    async insert(r){
      if(r.tenantId!==s.tenantId||r.facilityId!==s.facilityId||r.createdBy!==s.actorId) throw new Error("Scope mismatch");
      db.prepare("INSERT INTO sp_seih_profiles(tenant_id,facility_id,id,version,payload) VALUES(?,?,?,?,?)").run(...args,r.id,r.version,JSON.stringify(r));
    },
    async equipmentExists(id){return !!db.prepare("SELECT 1 FROM sp_equipment WHERE tenant_id=? AND facility_id=? AND id=?").get(...args,id);},
    async bind(b){
      if(b.tenantId!==s.tenantId||b.facilityId!==s.facilityId) throw new Error("Scope mismatch");
      db.prepare("INSERT INTO sp_seih_bindings(tenant_id,facility_id,equipment_id,profile_id,profile_version) VALUES(?,?,?,?,?) ON CONFLICT(tenant_id,facility_id,equipment_id) DO UPDATE SET profile_id=excluded.profile_id,profile_version=excluded.profile_version").run(...args,b.equipmentId,b.profileId,b.profileVersion);
      db.prepare("DELETE FROM sp_seih_connection_status WHERE tenant_id=? AND facility_id=? AND equipment_id=?").run(...args,b.equipmentId);
      db.prepare("INSERT INTO sp_seih_binding_events(tenant_id,facility_id,equipment_id,profile_id,profile_version,actor_id,created_at) VALUES(?,?,?,?,?,?,?)").run(...args,b.equipmentId,b.profileId,b.profileVersion,s.actorId,new Date().toISOString());
    }
  };
}
