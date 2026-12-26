# Build 1.8 estate integration and release gates

This is the first narrow production integration slice: a read-only estate mirror, not the full operational database. The Build 1.7 prototype still uses its loopback role switcher and SQLite. Do not deploy that demo publicly. Preserve Ruby's Admin/Onboarding and Customer Service mandatory gates. A single Azure environment is still the owner decision; separate roles/schemas and local disposable tests need not add cloud environments.

## Data flow

Ruby bearer token → Ruby-authenticated session and selected active tenant membership → registered capability/dependency guard → contextual site/role decision and Identity AuthorizationService resource/action RBAC → frozen tenant + identity + single-site Context → read-only SQL query → reduced requester view where applicable.

Operator-only source SQLite (read-only) → bounded, validated entire tenant location and asset snapshot → operator reviews SHA-256 digest, source and target tenant → separately authorized import principal and SQL transaction with tenant-specific application lock → insert parent-first hierarchy and assets → read back and verify exact canonical digest → insert immutable-by-privilege receipt → commit. A matching replay re-verifies data; a different or nonempty target is refused. No automatic operational migration, update, deletion, merge, or re-seed.

Authorized preview request → server-owned tenant/site/source configuration → bounded SQL estate lookup → compare normalized Maximo rows to exact external ID bindings, location mappings and descriptions → review outcomes, no outbound write.

## Host wiring (composition example, not an executable deployment)

The public @intrusionshield/core exports SqlServerProvider and DatabaseManager, and @intrusionshield/identity exports AuthorizationService. In the actual host runtime, construct each provider instance freshly for each operation. The package currently uses native TypeScript; build/packaging/import paths and host routing must be validated in the actual pnpm workspace before release.

```ts
// Host code, using existing platform services and server-controlled config.
import {SqlServerProvider} from '@intrusionshield/core';
import {AuthorizationService} from '@intrusionshield/identity';
// import the FMS estate modules via approved host packaging
const authorization = new AuthorizationService(tenantPermissionRepository);
const access = new FmsAccessBoundary(rubyHost({
  session: verifyActiveTenantSession,  // cryptographic verification, revocation and membership
  capability: enforceRegisteredCapabilityAndDependencies,
  authorization,
  scope: resolveTrustedRbacRoleAndAbacSiteScope,
}), registeredFacilitiesCapabilityId);
const repository = new SqlEstateRepository(() => new SqlServerProvider(readOnlyDbConfig));
const handler = createEstateHandler({access, repository, mapping: lookupTenantSiteIntegration});
 // Use a dedicated prefix dispatcher preserving the complete original URL and bearer header.
 // Do not place a JSON body parser before this streaming handler.
```

The symbols verifyActiveTenantSession, enforceRegisteredCapabilityAndDependencies, resolveTrustedRbacRoleAndAbacSiteScope, tenantPermissionRepository and lookupTenantSiteIntegration are composition inputs, NOT implemented or located on this branch. No registration ID is guessed. Real session expiry/revocation, membership, entitlement dependency and site assignment are mandatory. The HTTP adapter never reads a client tenant, role or actor; do not construct Context from headers or JSON. The host must enforce TLS, route allow-list, rate/time/body limits (256 KiB max), secure token handling and sanitized observability. Runtime principal SELECT on estate location/asset only; no generic SQL execution endpoints. Source-mapping storage and configuration approval still need implementation.

| Method | Fixed route | Required permission |
|---|---|---|
| GET | /api/fm/estate/v1/sites/:siteId/locations?limit=100&after=UUID | fms.location/read |
| GET | /api/fm/estate/v1/sites/:siteId/assets?limit=100&after=UUID | fms.asset/read |
| POST | /api/fm/estate/v1/sites/:siteId/maximo-preview | fms.integration/preview AND location/read AND asset/read; ADMIN/SUPERVISOR |

Site UUID is mandatory; page 1–200 with opaque-to-consumer UUID cursor in SQL Server's native ID order, not SQLite lexical ordering. A requester gets reduced asset fields. Routes are intentionally distinct from the prototype; no session-switching or estate import endpoint is exposed. Preview caps 200 source rows and 5,000 locations/5,000 assets per site, with no background job or real connection.

## Database migration and operator-only import

Do not apply sql/001_estate_read_model.sql against the Azure database before testing against a disposable local SQL Server. Confirm no FMS schema collision, provision private connectivity, use encryption and verify server certificate, confirm backup and restore, review the migration script and database permissions. Run migration under designated DDL principal, then revoke DDL rights. Migration has transaction-scoped application lock, version receipt and checks for tables on replay; real SQL syntax/idempotence, schema shape/constraints, failure and rollback MUST be checked. It is not an engine-tested migration.

Use a distinct import principal with SELECT and INSERT only on the three estate tables, no UPDATE, DELETE or DDL; application SELECT only on estate location and asset tables. Restrict import module to reviewed operator tooling, not the web host. Sample operator call (not executed against SQL Server):

```ts
const snapshot = readEstateSnapshot(sourceSqlitePath, reviewedSourceTenant);
console.log(snapshot.digest, snapshot.locations.length, snapshot.assets.length);
// Human independently reviews source, target, scope, mapping, counts, digest and backup.
const result = await importEstate(
 () => new SqlServerProvider(importDbConfig),
 approvedTargetTenant, verifiedOperatorIdentity, snapshot, independentlyReviewedDigest);
```

Readback includes all mapped estate fields, restores source tenant solely for checksum calculation and verifies target tenant separately. Both IDs and asset versions preserved; source and target tenant are explicit inputs, source SQLite opened read-only. Import receipt stores source tenant, digest, counts, actor and UTC SQL time. Privilege protection must be configured; no trigger prevents privileged DB admins altering records. If COMMIT result or cleanup is uncertain, reconnect, independently review receipt and data; a byte-identical canonical re-run verifies rather than inserts. Do not overwrite a differing target or delete partial data. Back up before change; verify restore in an isolated database. No down migration or data deletion is provided deliberately.

Only location and asset records are copied, NOT work, stock, SLAs, PM, audit trails or evidence. Do not treat the mirror as authoritative operational data. The 10,000-location/20,000-asset cap and per-row inserts are a first bounded import, not load-tested. All locations must have valid hierarchy and zone; invalid/trailing-space/overlength fields fail rather than normalize silently. Tenant-specific composite keys and FK protect cross-scope relationships. Lock depends on all imports using this module and a sole import writer; concurrent external writes are not supported. Provider-per-operation avoids sharing mutable transaction but opens/closes a pool each call; production optimization requires independently tested transaction-scoped connection acquisition.

## Maximo preview normalized input

Server mapping: tenantId, Ruby siteId, sourceId, organization, externalSite, locations mapping external location code to Ruby UUID, assets mapping external asset number to Ruby UUID. The integration administrator must separately validate that mapping and source identity. Example request body:

```json
{"sourceId":"site-maximo","records":[{"organization":"ORG","site":"NORTH","assetNumber":"P-1","locationCode":"L1","description":"Pump","sourceVersion":"export-version-1"}]}
```

This is an internal normalized file schema, not an IBM API payload. Source version is supplied metadata, not independently verified. MATCHED is exact configured identity/location/tag/description; DIFFERENT flags tag/name changes; CONFLICT includes unknown location, wrong org/site, duplicate source asset numbers, stale/cross-site binding or tag match without configured external identity; NEW_CANDIDATE is proposed review only; INVALID rejects malformed rows. Each valid normalized row has a SHA-256 hash, no permanent staging or sync job. No direct Maximo connection, auto create/update, deletion, workloads, work orders, SAP or external API version tested.

## Required next validation before Azure

1. Real Ruby authentication, entitlement grant/dependency status, membership and site ABAC, registration of permission/capability IDs and audit/monitoring; test revoked session and tenant switching against live host.
2. Local SQL Server engine integration with actual Core SqlServerProvider and controlled fixtures: apply migration twice, schema constraints, tenant and site scope, concurrent same/different-tenant imports, injected failures, commit ambiguity, real readback and backup/restore, paging and performance.
3. Implement remaining operational tables and async transactions (requests/work/SLA/PM/stock/procurement/contracts/attachments/audit); no partial mirror as production FMS.
4. Add authenticated React register UI and Maximo staged mapping portal/actual version-specific read adapter; separate review queue and ownership decisions.
5. CI and user acceptance, admin/onboarding and customer-service gates, cost-aware single Azure environment rollout with backup, smoke checks and rollback. No deployment authorized or performed by this build.
