# Ruby FMS Build 1.9 verification
Recorded 26 December 2026. Parent checkpoint 517403b3488cf3f55a1f926a002f5a609450624e; package v0.9.0. Baseline 50/50 local tests passed.

## Local verification
From packages/fm-domain: npm test → **57 pass, zero fail/skip (50 retained, seven added)**, Node 24.24.0. Node --check on changed/new modules, acceptance runner and demo JavaScript. The new harness runs narrow translated versions of actual parameterized SQL queries on an actual local SQLite database with relational FKs and transactions. T-SQL-specific constructs (TOP, CONVERT and date format, FMS schema prefix and INSERT syntax) are translated. Site application lock and lost commit reply modeled. This is not SQL Server execution or proof of driver, engine schema constraints, SQL Server isolation, lock semantics, paging order, migration replay or cloud readiness.

| Case | Observed |
|---|---|
| Request submission and triage | Exact command UUID replay returns one request; altered digest denied; retired/other-site asset rejected; cross-tenant and owner denied; reject closes triage path. |
| Assignment and SLA | Unique work; access scoped to assigned technician, owner request status; business calendar holiday example Friday 16:30+90 open minutes = Tuesday 10:00 Toronto local, pinned after policy change. Missing policy or directory eligibility denied. |
| Work lifecycle | Start/hold/reassign/resume/complete/return/close/reopen; independent reviewer required; former assignee cannot read or replay; stale command version denied; first response and original due retained. |
| Failure and replay | Injected audit failure and receipt failure rolled back real SQLite writes; lock denial left no changes; modeled concurrent identical commands gave one request and receipt; failed assignment receipt rolled back work and request triage; modeled lost commit reply reconciled same result. |
| Scope and pages | Actual translated SQL tenant/site/owner and join predicates; scoped paging; identical command IDs scoped by separate actors and tenants; invalid cursor denied. |
| Licensed host compatibility | Same registered capability passed to entitlement and authorization; wrong decision capability and revoked entitlement denied. |
| HTTP | Real loopback HTTP request → assigned work → start → complete → independent close; command replay, forged or unlicensed identity, foreign site, denied RBAC action, attempted tenant field, requester/technician isolation; management audit query, technician audit denial. |

## Shared Ruby compatibility check
Inspected feature branch: services/authentication contains package.json and empty readme only; no live session implementation in the FMS baseline. Core capabilities and newer licensed AuthorizationService live on sibling branches. Actual inspected source blobs (read-only):
- feature/identity-persistence: packages/identity/src/services/authorization-service.ts, 13bfcecc648a5c5de7d18e223bb84483c92e670b
- feature/core-capability-entitlements: packages/core/src/capabilities/registry.ts, e28ba8fdc1d1ac16b13a3efae88228f13723de29; packages/core/src/entitlements/resolver.ts, 1ae41b4a5bd42fd5d26d6e2636700671fc91a863; packages/core/src/entitlements/capability-guard.ts, 92975b2a243fdf85650fd69a869176b08c187556.
Verified Git hashes, executed exact source classes via Node --experimental-transform-types with synthetic registry, entitlement data, permissions and policy. Before fix, the newer Identity authorize request without capabilityId returned denied (Capability ID required). With fixed FMS context and structured guard adapter: permitted while both test entitlements active; removal of required dependency denied. Compatibility test only, no real shared services, persistent entitlement store, registration, token verification or branch merge. Routine engineering interface correction, not an inferred SR&ED qualifying uncertainty.

## SQL Server acceptance harness
scripts/sqlserver-acceptance.ts composes actual built Core provider on a manually created disposable local database, executes migration scripts twice, imports two synthetic tenants with identical estate IDs, tests idempotent import and concurrent submission, injects receipt failure during real transaction, tests tenant isolation, assignment deadline, start/complete/close, audit. Syntax and missing confirmation gate tested; **not run against SQL Server** (no engine, credentials or Core build available in this environment). No Azure resources created or modified. No TypeScript compiler build, React integration, live Maximo data, browser/Windows launcher, remote CI or UAT. No human dates, durations/costs or eligibility claims inferred.
