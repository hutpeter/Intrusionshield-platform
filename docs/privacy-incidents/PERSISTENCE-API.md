# Checkpoint 3 engineering contract

## Persistence and migrations

The repository targets SQL Server through the existing Core `IDatabaseProvider.query` contract. Apply `packages/core/migrations/privacy-incidents/001_incident_store.sql` then `002_outbox_delivery.sql` and `003_detection_intake.sql` using an approved migration principal in DEV, after a verified backup and migration review. Use a migration runner that understands GO batch separators. Ensure SQL Server supports CREATE OR ALTER and database compatibility level 130+ for OPENJSON. Do not automatically change production compatibility. Reference: https://learn.microsoft.com/en-us/sql/t-sql/functions/openjson-transact-sql.

The incident aggregate is a tenant-keyed JSON snapshot with a numeric version. This is an initial durable aggregate strategy rather than the final normalized reporting model. Tables:
- privacy.Incidents: composite tenant UUID and incident UUID primary key, version, snapshot, UTC update time.
- privacy.IncidentEvents: append-only-to-runtime per-incident sequence, previous/event hash and event JSON. The procedure checks the prior snapshot history against persisted events and requires one new event per version. The service verifies the SHA-256 chain.
- privacy.IncidentOutbox: stable event ID, composite event FK, minimized integration envelope, publication and retry metadata.

Stored procedures implement scoped read/page, compare-and-set write with event and outbox insert atomically, claim with expiring lease, and complete with tenant/event/lease token. The SQL provider's connection-wide transaction variable is not used. SQL queries are fixed strings with bound values. Runtime and publisher are separate database roles; no direct schema table DML or reads are granted to either. A DBA must create restricted logins/users and only assign the intended role. Do not grant db_owner or other broad privileges. Validate this permission model and the stored procedure ownership chain on the test database. The runtime can issue procedure calls across tenant IDs; the trusted API must supply the verified tenant, and database row-level security is an additional future defense-in-depth requirement, not implemented here.

History compares event data, not every historical incident field value. The snapshot stores the current aggregate; immutable historical field revisions and independent audit anchoring are requirements still to implement. Event chain plus permissions is tamper-evident under the application threat model, not proof against a privileged attacker. A full production logging/retention/redaction and legal hold design remains necessary. Backup and restore, SQL deadlock/timeout recovery, load testing and tenant-specific cryptographic key handling must be validated before go-live.

## API boundary

Mount the exported `createIncidentHttpHandler(service, identity, evidence)` behind the Ruby API gateway or Express host adapter; it consumes standard Request and returns Response (the host converts incoming HTTP with a bounded body). The host must provide an identity adapter that validates token signature, issuer, audience, expiry, active tenant membership, and current account; the separately injected authorization port must enforce platform licensing/entitlements, RBAC and ABAC, including incident-level read/modify access. Do not configure a permissive test adapter in production. Authorization failures should be generic and audit data minimized.

All routes use /api/v1/privacy/incidents and a bearer token. GET register parameters: limit 1–100 (default 50), after cursor (UUID). Pagination scans tenant-scoped rows, filters authorization and returns only permitted summaries. A cursor reflects the scan boundary and is not an access token. Concurrent inserts before cursor might not appear until a new scan; this is operational pagination, not a consistent historical export.

POST collection fields: title, description, category, discoveryAt (with timezone), severity. Returns 201 and strong ETag. GET /:id returns authorized incident and ETag. POST /:id/:command expects exact JSON fields and strong If-Match value from latest GET or mutation. No tenant/user IDs, caller-supplied roles or extra keys. Command names and fields:

| Command | JSON fields |
|---|---|
| transition | next, reason |
| classify | breach, persons (number or null), dataCategories, systems |
| comment | text |
| evidence | documentId, description |
| task | title |
| complete-task | taskId |
| assess | sensitivity, misuse, harm, containment, rationale |
| decide | rrosh, rationale |
| obligation | obligationId, kind, detail |

Evidence linking requires the resolver to independently authorize the case and immutable DMS version, confirm tenant, confirm scan status and return the authoritative digest; the API does not accept a hash from the user. The current domain still permits trusted internal evidence metadata calls. API payloads are limited to 64 KiB and errors return generic codes; no cache. Status: 401 missing/invalid identity, 403 denied, 404 missing, 412 stale version, 413 too large, 415 content type, 422 invalid field/state, 428 missing precondition, 503 unavailable/integrity failure. Host logging, request IDs, rate limiting, TLS, CORS and deployment wiring are still required.

## Event delivery and resilience

Use a dedicated publisher credential; configure worker tenant IDs from trusted onboarding data, never request headers. `SqlIncidentOutboxWorker.runTenant` claims bounded batches with leased tokens, publishes a strictly constructed envelope (event ID, tenant ID, incident ID, version and type) and acknowledges with the lease. Error text and opaque payload fields are not forwarded. Expired leases become available, retries use exponential delay, and exhausted attempts enter dead-letter state. No actual external messaging adapter is installed. Multiple workers or expired leases can deliver duplicates or events out of incident order: consumer idempotency and a version-aware reconciliation strategy are mandatory. The eventual worker scheduler should bound publisher latency relative to lease duration, use small batches, alert on dead letters and publish failures, and support audited operator replay. Regulatory notification dispatch must be a separate approved workflow, never an outbox side effect.

## Live SQL acceptance

Use a new disposable database named RubyPrivacyTest_<suffix>, not a production or shared database. Provision separate users in ruby_privacy_runtime and ruby_privacy_publisher only. Apply migrations manually with approved tooling. Set the following environment variables securely (no passwords in source/history):
- RUBY_PRIVACY_SQL_TEST=YES
- RUBY_PRIVACY_SQL_DATABASE=RubyPrivacyTest_<suffix>
- RUBY_PRIVACY_SQL_SERVER and optional RUBY_PRIVACY_SQL_PORT
- RUBY_PRIVACY_SQL_USER / RUBY_PRIVACY_SQL_PASSWORD
- RUBY_PRIVACY_SQL_PUBLISHER_USER / RUBY_PRIVACY_SQL_PUBLISHER_PASSWORD

Use a trusted TLS certificate on SQL Server. Run `pnpm --filter @intrusionshield/core build` then `pnpm --filter @intrusionshield/core test:privacy:sql`. Runner checks persistence, separate tenants, optimistic version contention, rejected history rewrite, denied direct reads/updates, role separation and outbox delivery. It retains synthetic rows in the disposable database for audit inspection. Database deletion is a separate explicitly approved test-environment action. Additionally test rollback under injected failure between snapshot and history/outbox, stale lease, retries, malicious procedure parameters, SQL permission isolation, index efficiency and restore. No real SQL test was executed in the current environment.

## Next implementation priorities

1. Live SQL acceptance and migration review; normalize/report on affected cohorts and operational deadlines.
2. Bind real Ruby identity, licensing, role and case-access policies; introduce verified tenant membership for assignments.
3. Mount API in the gateway/Express service and build React workbench on it, with no fake authentication.
4. Add reassessment/reopening with append-only decision and obligation revisions, parallel containment/notification work, severity and assignment controls, and breach-register reporting.
5. Integrate reviewed jurisdiction rule packs and approval-driven notices, then AI Hub, security ingestion, audit anchoring, DMS/legal hold, interface testing and deployment gates.
