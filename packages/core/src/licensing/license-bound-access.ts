import type { CapabilityRegistry } from "../capabilities/types.js";

/** Read one consistent set of grants for the trusted, server-resolved tenant. */
export interface LicenseBoundGrantReader {
  listActiveCapabilityIds(tenantId: string, at: Date): Promise<readonly string[]>;
}

/** Structural subset of IDatabaseProvider; this component never writes. */
export interface LicenseGrantQuery {
  query<T>(sql: string, parameters: { name: string; value: unknown }[]): Promise<{ rows: T[]; rowCount: number }>;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isTenant = (tenant: string) => typeof tenant === "string" && uuid.test(tenant);
const validDate = (at: Date) => at instanceof Date && Number.isFinite(at.getTime());

/**
 * A grant is usable only if its own linked license is active for the same tenant
 * and BOTH time windows include the decision instant. Do not substitute a
 * different active license for a revoked/expired license.
 *
 * SQL Server/Azure SQL contract. No caching and no writes; a database failure
 * propagates so the caller can return 503 rather than grant access or confuse
 * an outage with a non-entitled tenant. Requires a dedicated read-only account.
 */
export class SqlLicenseBoundGrantReader implements LicenseBoundGrantReader {
  public constructor(private readonly db: LicenseGrantQuery) {}

  public async listActiveCapabilityIds(tenantId: string, at: Date): Promise<readonly string[]> {
    if (!isTenant(tenantId) || !validDate(at)) throw new Error("Invalid license grant scope or decision time");
    // Use an explicit DATETIME2 conversion to avoid driver datetime rounding.
    const result = await this.db.query<{ capability_id: unknown }>(
      `SELECT DISTINCT e.capability_id
FROM core.Entitlements AS e
INNER JOIN core.Licenses AS l
  ON l.id = e.license_id AND l.tenant_id = e.tenant_id
WHERE e.tenant_id = @tenantId
  AND e.status = 'ACTIVE' AND l.status = 'ACTIVE'
  AND e.revoked_at IS NULL
  AND e.effective_from <= CONVERT(datetime2(7), @at, 126)
  AND (e.effective_until IS NULL OR e.effective_until >= CONVERT(datetime2(7), @at, 126))
  AND l.effective_from <= CONVERT(datetime2(7), @at, 126)
  AND (l.effective_until IS NULL OR l.effective_until >= CONVERT(datetime2(7), @at, 126));`,
      [{ name: "tenantId", value: tenantId.toLowerCase() }, { name: "at", value: at.toISOString().slice(0, -1) }]
    );
    const ids: string[] = [];
    for (const row of result.rows) {
      if (typeof row.capability_id !== "string" || !row.capability_id.trim() ||
          row.capability_id.length > 200 || row.capability_id !== row.capability_id.trim()) {
        throw new Error("Invalid persisted capability identifier");
      }
      ids.push(row.capability_id);
    }
    return [...new Set(ids)];
  }
}

export type LicenseBoundDecision = {
  readonly allowed: boolean;
  readonly capabilityId: string;
  readonly reason?: "INVALID_SCOPE" | "UNKNOWN_CAPABILITY" | "INACTIVE_CAPABILITY" |
    "INACTIVE_DEPENDENCY" | "PRODUCT_NOT_GRANTED" | "DEPENDENCY_NOT_GRANTED";
};

/**
 * Opt-in successor for product authorization. Do not silently change existing
 * products' guards. Host must still enforce account, facility, role and object
 * authorization independently; licensing is never a substitute for RBAC.
 */
export class LicenseBoundCapabilityGuard {
  public constructor(private readonly registry: CapabilityRegistry, private readonly reader: LicenseBoundGrantReader) {}

  public async authorize(tenantId: string, capabilityId: string, at = new Date()): Promise<LicenseBoundDecision> {
    if (!isTenant(tenantId) || !validDate(at)) return { allowed: false, capabilityId, reason: "INVALID_SCOPE" };
    const product = this.registry.get(capabilityId);
    if (!product) return { allowed: false, capabilityId, reason: "UNKNOWN_CAPABILITY" };
    if (product.status !== "ACTIVE") return { allowed: false, capabilityId, reason: "INACTIVE_CAPABILITY" };
    // Registry throws on invalid/cyclic configuration: fail closed via host's 503 boundary.
    const dependencies = this.registry.resolveDependencies(capabilityId);
    if (dependencies.some(dependency => dependency.status !== "ACTIVE"))
      return { allowed: false, capabilityId, reason: "INACTIVE_DEPENDENCY" };
    const active = new Set(await this.reader.listActiveCapabilityIds(tenantId.toLowerCase(), at));
    if (!active.has(capabilityId)) return { allowed: false, capabilityId, reason: "PRODUCT_NOT_GRANTED" };
    if (dependencies.some(dependency => !active.has(dependency.id)))
      return { allowed: false, capabilityId, reason: "DEPENDENCY_NOT_GRANTED" };
    return { allowed: true, capabilityId };
  }
}
