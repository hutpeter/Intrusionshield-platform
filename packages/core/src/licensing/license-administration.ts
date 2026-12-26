import { randomUUID } from "node:crypto";
import type { CapabilityRegistry } from "../capabilities/types.js";
import type { LicenseStatus, LicenseType } from "./types.js";
import type { LicenseGrantQuery } from "./license-bound-access.js";

type Params = { name: string; value: unknown }[];
const parameters = (values: Record<string, unknown>): Params =>
  Object.entries(values).map(([name, value]) => ({ name, value }));
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const statuses: readonly LicenseStatus[] = ["PENDING", "ACTIVE", "SUSPENDED", "EXPIRED", "REVOKED"];
const types: readonly LicenseType[] = ["SUBSCRIPTION", "TERM", "TRIAL", "PERPETUAL"];

export type LicenseAdminAction = "read" | "issue" | "assign" | "approve" | "change-status" | "renew";
/** Construct only from host-verified identity; never from request body. */
export interface LicenseAdminActor { readonly actorId: string }
export interface LicenseAdminPolicy {
  authorize(actor: LicenseAdminActor, tenantId: string, action: LicenseAdminAction): Promise<boolean>;
}
export interface LicenseAdminTransaction extends LicenseGrantQuery {
  execute(sql: string, params: Params): Promise<number>;
}
export interface LicenseAdminTransactions {
  run<T>(work: (tx: LicenseAdminTransaction) => Promise<T>): Promise<T>;
}
/** Structural subset of Ruby IDatabaseProvider. Each factory call MUST lease a new provider;
 * never share the provider's mutable transaction across requests. */
export interface LicenseAdminConnection extends LicenseAdminTransaction {
  connect(): Promise<void>; disconnect(): Promise<void>;
  beginTransaction(): Promise<void>; commitTransaction(): Promise<void>; rollbackTransaction(): Promise<void>;
}
/** Transaction committed but cleanup failed. Do not retry the mutation blindly;
 * reconcile the already-committed result via a fresh connection. */
export class LicenseAdminCommitCleanupError extends Error {
  public readonly committed = true;
  public constructor(cause: unknown) {
    super("License transaction committed; connection cleanup failed", {cause});
    this.name="LicenseAdminCommitCleanupError";
  }
}
export function createLicenseAdminTransactions(factory: () => LicenseAdminConnection): LicenseAdminTransactions {
  const inUse = new Set<LicenseAdminConnection>();
  return {
    async run<T>(work: (tx: LicenseAdminTransaction) => Promise<T>): Promise<T> {
      const db = factory();
      if (inUse.has(db)) throw new Error("License administration requires an exclusive connection lease");
      inUse.add(db);
      let begun = false, committed = false;
      try {
        await db.connect(); await db.beginTransaction(); begun = true;
        const result = await work(db);
        await db.commitTransaction(); begun = false; committed = true;
        return result;
      } catch (error) {
        if (begun) {
          try { await db.rollbackTransaction(); }
          catch (rollbackError) { throw new AggregateError([error, rollbackError], "License transaction rollback failed"); }
        }
        throw error;
      } finally {
        try { await db.disconnect(); } catch (cleanupError) {
          if (committed) throw new LicenseAdminCommitCleanupError(cleanupError);
          throw cleanupError;
        } finally { inUse.delete(db); }
      }
    }
  };
}
export class LicenseAdminError extends Error {
  public constructor(public readonly code: "INVALID" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" | "POLICY", message: string) {
    super(message); this.name = "LicenseAdminError";
  }
}
function fail(code: LicenseAdminError["code"], message: string): never { throw new LicenseAdminError(code,message); }
function id(value: string): string {
  if (typeof value !== "string" || !uuidPattern.test(value)) fail("INVALID","Invalid identifier");
  return value.toLowerCase();
}
function bounded(value: string, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) fail("INVALID","Invalid text");
  return value.trim();
}
function instant(value: Date): string {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime()) || value.getUTCFullYear()<1 || value.getUTCFullYear()>9999)
    fail("INVALID","Invalid UTC instant");
  return value.toISOString().slice(0,-1);
}
function dbInstant(value: unknown): Date {
  const date = value instanceof Date ? value : typeof value === "string" ? new Date(value.endsWith("Z") ? value : value+"Z") : new Date(NaN);
  if (!Number.isFinite(date.getTime())) throw new Error("Invalid persisted license date");
  return date;
}
function version(value: number): number {
  if (!Number.isSafeInteger(value) || value<1 || value>=2147483647) fail("INVALID","Invalid expected version");
  return value;
}
export interface IssueLicenseInput {
  licenseNumber: string; type: LicenseType; effectiveFrom: Date; effectiveUntil: Date | null;
  capabilityIds: readonly string[]; reason: string;
}
interface NormalizedIssueLicense { licenseNumber:string; reason:string; type:LicenseType; start:string; end:string|null; caps:string[] }
export interface AdminLicense {
  id: string; tenantId: string; licenseNumber: string; type: LicenseType; status: LicenseStatus;
  effectiveFrom: Date; effectiveUntil: Date | null; version: number;
  issuedBy: string | null; lastChangedBy: string | null; renewalOf: string | null;
}
type LicenseRow = {
  id: string; tenant_id: string; license_number: string; license_type: LicenseType;
  status: LicenseStatus; effective_from: unknown; effective_until: unknown; version: number;
  issued_by: string | null; last_changed_by: string | null; renewal_of: string | null;
};
const columns = "id, tenant_id, license_number, license_type, status, effective_from, effective_until, version, issued_by, last_changed_by, renewal_of";
function rowToLicense(r: LicenseRow): AdminLicense {
  if (!statuses.includes(r.status) || !types.includes(r.license_type)) throw new Error("Invalid persisted license state");
  return {id:id(r.id),tenantId:id(r.tenant_id),licenseNumber:r.license_number,type:r.license_type,status:r.status,
    effectiveFrom:dbInstant(r.effective_from),effectiveUntil:r.effective_until===null?null:dbInstant(r.effective_until),version:version(r.version),
    issuedBy:r.issued_by===null?null:id(r.issued_by),lastChangedBy:r.last_changed_by===null?null:id(r.last_changed_by),
    renewalOf:r.renewal_of===null?null:id(r.renewal_of)};
}
const transitions: Record<LicenseStatus, readonly LicenseStatus[]> = {
  PENDING:["ACTIVE","REVOKED"], ACTIVE:["SUSPENDED","EXPIRED","REVOKED"],
  SUSPENDED:["ACTIVE","EXPIRED","REVOKED"], EXPIRED:["REVOKED"], REVOKED:[]
};

/** Persisted, opt-in control plane. No clinical or payment runtime enforcement here.
 * Host must bind the policy to real role + tenant checks. Every write and its audit
 * are in one transaction; status/assignment/renewal use compare-and-swap. */
export class SqlLicenseAdministration {
  public constructor(private readonly transactions: LicenseAdminTransactions,
    private readonly registry: CapabilityRegistry,private readonly policy: LicenseAdminPolicy,
    private readonly clock: () => Date = () => new Date()) {}

  private async scope(actor: LicenseAdminActor, tenant: string, action: LicenseAdminAction) {
    const actorId=id(actor.actorId), tenantId=id(tenant);
    if (await this.policy.authorize({actorId},tenantId,action)!==true) fail("FORBIDDEN","License administration forbidden");
    return {actorId,tenantId};
  }
  private capabilities(values: readonly string[]): string[] {
    if (!Array.isArray(values) || values.length<1 || values.length>200) fail("INVALID","Invalid capability selection");
    const caps=values.map(value=>{
      if (typeof value !== "string" || !value.trim() || value!==value.trim() || value.length>200) fail("INVALID","Invalid capability identifier");
      const cap=this.registry.get(value);
      if (!cap || cap.status!=="ACTIVE") fail("POLICY","Capability must be registered and active");
      return value;
    });
    if (new Set(caps).size!==caps.length) fail("INVALID","Duplicate capability identifier");
    return caps;
  }
  private normalize(input: IssueLicenseInput): NormalizedIssueLicense {
    const licenseNumber=bounded(input.licenseNumber,200), reason=bounded(input.reason,1000);
    if (!types.includes(input.type)) fail("INVALID","Invalid license type");
    const start=instant(input.effectiveFrom),end=input.effectiveUntil===null?null:instant(input.effectiveUntil);
    if (end!==null && end<=start) fail("INVALID","License end must follow start");
    if (input.type!=="PERPETUAL" && end===null) fail("INVALID","Term licenses require a finite end");
    return {licenseNumber,reason,type:input.type,start,end,caps:this.capabilities(input.capabilityIds)};
  }
  private async load(tx: LicenseAdminTransaction,tenantId:string,licenseId:string): Promise<AdminLicense> {
    const r=await tx.query<LicenseRow>(`SELECT ${columns} FROM core.Licenses WHERE tenant_id=@tenant AND id=@license;`,
      parameters({tenant:tenantId,license:licenseId}));
    if(r.rows.length===0) fail("NOT_FOUND","License not found");
    if(r.rows.length!==1) throw new Error("Invalid license identity");
    const license=rowToLicense(r.rows[0]);
    if(license.tenantId!==tenantId || license.id!==licenseId) throw new Error("Invalid persisted license scope");
    return license;
  }
  private async audit(tx:LicenseAdminTransaction,actorId:string,license:AdminLicense,action:string,reason:string,at:string,
      previous:AdminLicense|null,caps:string[]|null=null,related:string|null=null) {
    const count=await tx.execute(`INSERT INTO core.LicenseAudit (id,tenant_id,license_id,actor_id,action,reason,
previous_version,resulting_version,previous_status,resulting_status,related_license_id,capability_ids_json,occurred_at)
VALUES (@event,@tenant,@license,@actor,@action,@reason,@beforeVersion,@afterVersion,@beforeStatus,@afterStatus,@related,@caps,CONVERT(datetime2(7),@at,126));`,
      parameters({event:randomUUID(),tenant:license.tenantId,license:license.id,actor:actorId,action,reason,
        beforeVersion:previous?.version??null,afterVersion:license.version,beforeStatus:previous?.status??null,
        afterStatus:license.status,related,caps:caps===null?null:JSON.stringify(caps),at}));
    if(count!==1) throw new Error("License audit insert failed");
  }
  private async addGrants(tx:LicenseAdminTransaction,license:AdminLicense,caps:string[],at:string) {
    for(const capability of caps) {
      const count=await tx.execute(`INSERT INTO core.Entitlements
(id,tenant_id,capability_id,license_id,status,effective_from,effective_until,created_at,updated_at)
VALUES (@id,@tenant,@cap,@license,'ACTIVE',CONVERT(datetime2(7),@start,126),CONVERT(datetime2(7),@end,126),
CONVERT(datetime2(7),@at,126),CONVERT(datetime2(7),@at,126));`,
        parameters({id:randomUUID(),tenant:license.tenantId,cap:capability,license:license.id,start:instant(license.effectiveFrom),
          end:license.effectiveUntil===null?null:instant(license.effectiveUntil),at}));
      if(count!==1) throw new Error("License grant insert failed");
    }
  }
  private async bump(tx:LicenseAdminTransaction,before:AdminLicense,actorId:string,at:string,status:LicenseStatus=before.status) {
    const count=await tx.execute(`UPDATE core.Licenses SET status=@next,version=version+1,last_changed_by=@actor,
updated_at=CONVERT(datetime2(7),@at,126) WHERE tenant_id=@tenant AND id=@license AND version=@expected AND status=@previous;`,
      parameters({next:status,actor:actorId,at,tenant:before.tenantId,license:before.id,expected:before.version,previous:before.status}));
    if(count!==1) fail("CONFLICT","License was changed; reload");
    return {...before,status,version:before.version+1,lastChangedBy:actorId};
  }
  private async insert(tx:LicenseAdminTransaction,actorId:string,tenantId:string,input:NormalizedIssueLicense,
      at:string,renewalOf:string|null=null):Promise<AdminLicense> {
    const licenseId=randomUUID();
    const count=await tx.execute(`INSERT INTO core.Licenses
(id,tenant_id,license_number,license_type,status,effective_from,effective_until,version,issued_by,last_changed_by,renewal_of,created_at,updated_at)
VALUES (@id,@tenant,@number,@type,'PENDING',CONVERT(datetime2(7),@start,126),CONVERT(datetime2(7),@end,126),1,@actor,@actor,@renewal,
CONVERT(datetime2(7),@at,126),CONVERT(datetime2(7),@at,126));`,
      parameters({id:licenseId,tenant:tenantId,number:input.licenseNumber,type:input.type,start:input.start,end:input.end,
        actor:actorId,renewal:renewalOf,at}));
    if(count!==1) throw new Error("License insert failed");
    const saved=await this.load(tx,tenantId,licenseId);
    await this.addGrants(tx,saved,input.caps,at);
    await this.audit(tx,actorId,saved,"ISSUED",input.reason,at,null,input.caps,renewalOf);
    return saved;
  }
  public async get(actor:LicenseAdminActor,tenant:string,license:string) {
    const {tenantId}=await this.scope(actor,tenant,"read");
    return this.transactions.run(tx=>this.load(tx,tenantId,id(license)));
  }
  public async list(actor:LicenseAdminActor,tenant:string) {
    const {tenantId}=await this.scope(actor,tenant,"read");
    return this.transactions.run(async tx=>{
      const result=await tx.query<LicenseRow>(`SELECT ${columns} FROM core.Licenses WHERE tenant_id=@tenant ORDER BY created_at DESC,id;`,parameters({tenant:tenantId}));
      const rows=result.rows.map(rowToLicense);
      if(rows.some(row=>row.tenantId!==tenantId)) throw new Error("Invalid persisted license scope");
      return rows;
    });
  }
  /** Tenant-scoped inspection for a future administration UI. No credentials/metadata exposed. */
  public async inspect(actor:LicenseAdminActor,tenant:string,license:string) {
    const {tenantId}=await this.scope(actor,tenant,"read"), licenseId=id(license);
    return this.transactions.run(async tx=>{
      const record=await this.load(tx,tenantId,licenseId);
      const grants=await tx.query<{id:string;tenant_id:string;license_id:string;capability_id:string;status:string;effective_from:unknown;effective_until:unknown;revoked_at:unknown}>(
        `SELECT id,tenant_id,license_id,capability_id,status,effective_from,effective_until,revoked_at FROM core.Entitlements
WHERE tenant_id=@tenant AND license_id=@license ORDER BY capability_id;`,parameters({tenant:tenantId,license:licenseId}));
      const audit=await tx.query<{id:string;tenant_id:string;license_id:string;actor_id:string;action:string;reason:string;previous_version:number|null;resulting_version:number;previous_status:string|null;resulting_status:string;related_license_id:string|null;capability_ids_json:string|null;occurred_at:unknown}>(
        `SELECT id,tenant_id,license_id,actor_id,action,reason,previous_version,resulting_version,previous_status,resulting_status,
related_license_id,capability_ids_json,occurred_at FROM core.LicenseAudit WHERE tenant_id=@tenant AND license_id=@license
ORDER BY resulting_version,id;`,parameters({tenant:tenantId,license:licenseId}));
      if([...grants.rows,...audit.rows].some(r=>id(r.tenant_id)!==tenantId || id(r.license_id)!==licenseId))
        throw new Error("Invalid persisted license scope");
      return {license:record,grants:grants.rows.map(r=>({id:id(r.id),capabilityId:r.capability_id,status:r.status,
        effectiveFrom:dbInstant(r.effective_from),effectiveUntil:r.effective_until===null?null:dbInstant(r.effective_until),
        revokedAt:r.revoked_at===null?null:dbInstant(r.revoked_at)})),
        audit:audit.rows.map(r=>({id:id(r.id),actorId:id(r.actor_id),action:r.action,reason:r.reason,previousVersion:r.previous_version,
          resultingVersion:r.resulting_version,previousStatus:r.previous_status,resultingStatus:r.resulting_status,
          relatedLicenseId:r.related_license_id===null?null:id(r.related_license_id),
          capabilityIds:r.capability_ids_json===null?null:JSON.parse(r.capability_ids_json) as unknown,
          occurredAt:dbInstant(r.occurred_at)}))};
    });
  }
  public async issue(actor:LicenseAdminActor,tenant:string,input:IssueLicenseInput) {
    const {tenantId,actorId}=await this.scope(actor,tenant,"issue"), proposed=this.normalize(input);
    const at=instant(this.clock());
    if(proposed.end!==null && proposed.end<at) fail("POLICY","Cannot issue already ended license");
    return this.transactions.run(tx=>this.insert(tx,actorId,tenantId,proposed,at));
  }
  public async assign(actor:LicenseAdminActor,tenant:string,license:string,expected:number,values:readonly string[],reason:string) {
    const {tenantId,actorId}=await this.scope(actor,tenant,"assign"), licenseId=id(license), caps=this.capabilities(values),
      why=bounded(reason,1000),at=instant(this.clock());version(expected);
    return this.transactions.run(async tx=>{
      const before=await this.load(tx,tenantId,licenseId);
      if(before.version!==expected) fail("CONFLICT","License was changed; reload");
      if(before.status!=="PENDING" || !before.issuedBy || (before.effectiveUntil && instant(before.effectiveUntil)<at))
        fail("POLICY","Only unexpired, administratively issued pending licenses may receive grants");
      const current=await tx.query<{capability_id:string}>("SELECT capability_id FROM core.Entitlements WHERE tenant_id=@tenant AND license_id=@license;",parameters({tenant:tenantId,license:licenseId}));
      if(current.rows.some(r=>caps.includes(r.capability_id))) fail("CONFLICT","Capability already assigned");
      const saved=await this.bump(tx,before,actorId,at);
      await this.addGrants(tx,saved,caps,at);
      await this.audit(tx,actorId,saved,"GRANTS_ASSIGNED",why,at,before,caps);
      return saved;
    });
  }
  public async changeStatus(actor:LicenseAdminActor,tenant:string,license:string,expected:number,next:LicenseStatus,reason:string) {
    const {tenantId,actorId}=await this.scope(actor,tenant,next==="ACTIVE"?"approve":"change-status");
    const licenseId=id(license),why=bounded(reason,1000),at=instant(this.clock());version(expected);
    if(!statuses.includes(next)) fail("INVALID","Invalid license status");
    return this.transactions.run(async tx=>{
      const before=await this.load(tx,tenantId,licenseId);
      if(before.version!==expected) fail("CONFLICT","License was changed; reload");
      if(!transitions[before.status].includes(next)) fail("POLICY","Invalid license status transition");
      const end=before.effectiveUntil===null?null:instant(before.effectiveUntil);
      if(next==="ACTIVE"){
        if(!before.issuedBy || before.issuedBy===actorId || before.lastChangedBy===actorId || (end!==null && end<at))
          fail("POLICY","Independent approval of an unexpired administratively issued license required");
        const contributors=await tx.query<{actor_id:string}>(`SELECT actor_id FROM core.LicenseAudit WHERE tenant_id=@tenant AND license_id=@license
AND actor_id=@actor AND action IN ('ISSUED','GRANTS_ASSIGNED');`,parameters({tenant:tenantId,license:licenseId,actor:actorId}));
        if(contributors.rows.length>0) fail("POLICY","Grant contributor cannot approve this license");
        const grants=await tx.query<{capability_id:string}>(`SELECT capability_id FROM core.Entitlements WHERE tenant_id=@tenant AND license_id=@license
AND status='ACTIVE' AND revoked_at IS NULL;`,parameters({tenant:tenantId,license:licenseId}));
        this.capabilities(grants.rows.map(r=>r.capability_id));
      }
      if(next==="EXPIRED" && (end===null || end>=at)) fail("POLICY","License has not expired");
      const saved=await this.bump(tx,before,actorId,at,next);
      await this.audit(tx,actorId,saved,"STATUS_CHANGED",why,at,before);
      return saved;
    });
  }
  /** No silent extension: a new pending, independently approved license and grants.
   * A successor starts strictly after the predecessor's inclusive end. */
  public async renew(actor:LicenseAdminActor,tenant:string,previous:string,expected:number,input:IssueLicenseInput) {
    const {tenantId,actorId}=await this.scope(actor,tenant,"renew"),licenseId=id(previous),
      proposed=this.normalize(input),at=instant(this.clock());version(expected);
    if(proposed.end!==null && proposed.end<at) fail("POLICY","Cannot renew into an ended license");
    return this.transactions.run(async tx=>{
      const before=await this.load(tx,tenantId,licenseId);
      if(before.version!==expected) fail("CONFLICT","License was changed; reload");
      if(!before.issuedBy || !before.effectiveUntil || !["ACTIVE","SUSPENDED","EXPIRED"].includes(before.status) ||
          proposed.start<=instant(before.effectiveUntil) || proposed.type!==before.type)
        fail("POLICY","Renewal requires reviewed finite predecessor and non-overlapping same-type term");
      const existing=await tx.query<{id:string}>(`SELECT id FROM core.Licenses WHERE tenant_id=@tenant AND renewal_of=@license AND status<>'REVOKED';`,parameters({tenant:tenantId,license:licenseId}));
      if(existing.rows.length) fail("CONFLICT","Renewal already exists");
      const touched=await this.bump(tx,before,actorId,at);
      const successor=await this.insert(tx,actorId,tenantId,proposed,at,licenseId);
      await this.audit(tx,actorId,touched,"RENEWAL_REQUESTED",proposed.reason,at,before,null,successor.id);
      return successor;
    });
  }
}
