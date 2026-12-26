# Ruby FMS production integration plan

Build 1.7 checkpoint, 26 December 2026. Verified platform sources from the repository default branch: docs/PROJECT-STATE.md, packages/identity/src/services/authorization-service.ts, and packages/core/src/database/providers/SqlServerProvider.ts. Existing FMS feature branch retains its isolated local demo. No Core/shared code changes, hosted deployment, credentials or live integrations changed.

## Authentication, authorization and entitlements

Core project state describes independent capability entitlements, dependency checks, tenant membership, RBAC and ABAC. The inspected Identity AuthorizationService resolves tenant-scoped permissions by identity ID and authorizes resource/action matches. FMS supplies src/platform-access.ts, a tested host-facing boundary, not a wired production authentication service.

| Host contract | Required implementation |
|---|---|
| verifySession | Use Ruby authentication/session validation to resolve one active tenant membership and identity. Reject revoked/expired credentials and cross-tenant request claims. |
| entitled | Resolve existing capability registry ID (do not invent a registration); apply tenant entitlement and dependency chain using Core. |
| authorize | Use resource/action mapped on server from requested operation; obtain RBAC decision and ABAC/site scope, map verified role to FMS role. Resolve authoritative site from protected resource using scoped query; never accept arbitrary site/role/actor headers or body. |
| FmsAccessBoundary.context | Reject invalid session, inactive membership, absent entitlement/permission, invalid scope or host exception. Narrow site-specific requests to exactly that site. Portfolio scope only if explicitly authorized by trusted host. Return frozen tenant/actor/role/scope. |

Production Express router will resolve context for each read/write (including export, attachment and background work) before invoking an async repository/service. Separate service principal for scheduler with entitlement and site restrictions. Direct Facilities methods currently trust server context; local demo uses synthetic personas. Do not connect this local demo directly to a public Azure host. Adapter is not yet called by demo; exact Core capability registration, role mapping, host dependency wiring, external authentication and end-to-end security must be implemented and reviewed.

## SQL Server transition

Existing Core SQL Server provider imports mssql, owns a pool and has an instance transaction field. Production FMS must ensure transaction instances are per unit-of-work, never one shared mutable transaction across concurrent requests. Actual SQL Server database/test connection unavailable within prototype.

- Dedicated FMS schema; tenant-leading composite IDs/FKs, including all Build 1–1.7 records. UUID, nvarchar, datetime2(3) UTC, date and bounded bigint quantities/amounts. Case-normalized keys and explicit collation. Preserve versions and audit sequence. Tenant/site filters on every query.
- Replace synchronous SQLite Facilities with async repositories using parameterized platform query interfaces. Preserve BEGIN IMMEDIATE aggregate serialization via SQL Server transaction isolation and row/key locks. For purchase receipt, lock purchase then part, re-read versions/remaining quantity, write movement, receipt, balances and audit in same transaction. Unique indexes enforce idempotency. For PM, claim tenant/plan and cursor under lease/transaction with bounded retries, savepoint for partial failure, unique tenant/plan/day occurrences.
- Business calendar and compliance tables immutable. Preserve UTC deadline snapshots, no migration recalculation. Credential revocations append-only; evaluate current policy and credential within referral transaction. No invented legacy credential requirements.
- Versioned scripts, checksums, explicit backups; import synthetic data with IDs intact, reconcile keys, versions, time zones, audit, hashes and stock totals. Run same invariants against SQL Server including stale/replay, failure injection, concurrent transactions, tenant isolation, migration, restore/rollback. SQLite tests are not SQL Server parity.
- No production SQL DDL applied and no SQL adapter claimed. A safe single Azure environment requires a tested backup/rollback, authenticated frontend, shared gate integration, CI and release log before deployment.

## Maximo coexistence and costing

Initial integration should be read-only. Tenant/site-scoped connector config identifies Maximo instance and authorized principal, organization/site and external object IDs. Map organization/site + asset/work-order IDs to Ruby UUID, preserve external source/version/time and payload hash. Validate hierarchy/scope before staged import. Choose owning system per attribute, quarantine unmatched/conflicting rows and reconcile; repeat imports idempotently. Later use reviewed outbound queue, acknowledgement and retries. No Maximo credentials, external API calls, schemas or live test obtained, so specific endpoints must be validated against customer version before implementation.

Work-cost CSV exposes recorded labour/material/other cost rows, time, minor amount/currency, work/site/actor for finance reconciliation. Estimates and stock counts remain separate; no invoice, valuation, allocation or conversion implemented.
