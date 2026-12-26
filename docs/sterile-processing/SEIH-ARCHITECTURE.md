# SEIH technical architecture — development draft

## Component map
- apps/sterile-processing/src/SEIHWorkspace.tsx: browser-only simulation and profile configuration.
- packages/sterile-processing/src/seih-telemetry.ts: canonical read-only telemetry and deterministic mapping.
- seih-profile.ts: bounded schema validation, profile transfer and simulation validation.
- seih-openapi.ts: offline read-only response discovery.
- seih-registry.ts: scoped immutable profile revisions and equipment binding domain.
- services/sterile-processing/src/persistence/seih-sqlite.ts: local SQLite adapter, attached to the existing repository via seihProfiles.

## Data flow
Vendor definition -> supported schema -> compatible source field mapping -> validated sample -> canonical telemetry -> simulation display.
Future live flow must use server-side authorized connection -> bounded response -> schema validation -> quarantine or normalization -> evidence store -> human review. It must never drive release directly.

## Persistence
Profiles use composite tenant/facility/id/version keys. Bindings use tenant/facility/equipment keys and foreign keys to registered equipment and exact profile revisions. Binding events append actor and timestamp. The local adapter shares the existing SQLite transaction, serialization and rollback boundary. Local SQLite is development-only under existing runtime gates; production SQL Server adapter and migration are pending. History list currently has a hard 1000-row limit pending pagination.

## Trust boundaries
Browser input is untrusted. Server must derive tenant, facility, actor and permissions from authenticated identity, enforce facility membership and separately authorize configuration changes. No network requests or credentials are implemented in the preview. Future transport must use approved egress destinations, DNS/IP controls, TLS verification, redirect denial, bounded responses/timeouts, and server-side secret references. No secrets in exported configuration or logs. Simulation cannot constitute clinical evidence.

## Acceptance and remaining work
- Verify persisted profile revision, stale-version conflict, restart durability, scope isolation and atomic binding/audit rollback.
- Wire authenticated service routes and GUI registry operations.
- Add explicit pressure reference semantics, real vendor fixture provenance and additional equipment fields.
- Implement production persistence, safe read-only connector and diagnostics, evidence association and independent QA review.
- Reconcile current Tiger baseline and local backup/restore behavior before merging.
- Compile and run complete unit/integration/UI/security suite at final development checkpoint per user direction. No passing results claimed.
