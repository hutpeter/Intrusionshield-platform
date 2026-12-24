# SQL Server persistence foundation (v0.4)

This is a proposed deployment artifact, **not a completed database migration**. The checked-in local demonstration still uses SQLite. No real SQL Server instance or credentials were available. Do not run the migration against production before the Ruby database/deployment owner validates it in DEV and UAT.

## Design and execution order

1. Review 001_dam_schema.sql with the Ruby database owner and approve schema naming, tenant/identity types, foreign keys, retention, access grants and database backup. Execute the idempotent additive script through the approved deployment pipeline on a test SQL Server database. It creates schema dam and the migration registry, directory, cases, audit, tenant settings, import receipt and outbox tables. It neither loads synthetic records nor creates SQL principals.
2. Configure a per-operation provider lease with a connected request/transaction-scoped provider. Implement acquire() returning {provider, release}, where release disposes the request scope safely. The adapter follows the observed Ruby IDatabaseProvider query/execute and begin/commit/rollback semantics and parameter shape {name,value}.
3. Implement the tenant directory repository and load verified employee references before importing dependent cases, followed by settings and outbox data. Verify counts, keys, versions, case/body consistency, referential integrity, and audit reconciliation. No direct upload, credential, or actual employee record is part of the migration.
4. Wire the case repository into the authenticated service **after** trusted identity, entitlement, per-case and per-field policy checks. Repository get/list returns protected aggregates to trusted internal code, not an API response; field projections remain mandatory. Never trust client tenant IDs, identity IDs or role claims. Run dedicated SQL Server integration tests for parameter types, constraints, isolation, races, transaction rollback and runtime performance before UAT.
5. Validate backup/restore, retention/disposition, encryption/key management, auditing and production grants. Scope the service principal for necessary operations only; prohibit ordinary UPDATE/DELETE on audit events and validate append-only enforcement independently. The schema alone does not enforce row-level security or immutability. Production DBA must decide on SQL Server RLS, service privileges, data residency and compliance.

## Repository coverage

sqlserver-repository.mjs implements parameterized create/get/list/update against dam.Cases and transactional structural audit writes. Update checks expected Version and the current tenant and case ID; zero affected rows rejects stale/unavailable writes. Reads verify stored body identity/version and are audited. The relational case header indexes review, employee and department while the body temporarily holds the protected aggregate; this is not the final fully normalized enterprise model.

The schema includes relational tables for employee directory, settings, import receipts and reminder outbox. Their SQL Server repositories and runtime wiring are future work. The local synthetic attachment BLOB store is intentionally absent: production document bytes belong in Ruby Document Management, not in the DAM case database. The document adapter remains a proposed metadata contract.

## Verified baseline constraints

packages/database/src/providers/SqlServerProvider.ts uses a mutable transaction field on the provider instance and a global sql.connect call. Sharing that provider across simultaneous requests would not ensure transaction affinity. A safe isolated lease implementation must be verified before integration; tests here use a mock provider, not a live database. The baseline files import SqlParameter.ts, SqlResult.ts and DatabaseOptions.ts; at least SqlParameter.ts and SqlResult.ts were not present at the observed branch paths. Resolve the current Ruby package reference before production adoption.

The migration is structurally reviewed and the repository is tested against the provider contract. SQL execution, live driver semantics, concurrency with actual SQL Server, migration/rollback rehearsals and performance are **not verified**.
