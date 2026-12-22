# Ruby Security Detection Engine — Foundation v0.1

Shared Ruby Core capability, not a separate identity platform or privacy-specific rules engine. Baseline: Privacy Checkpoint 10 (f69c8f70). The security feature branch is based on that checkpoint to execute the actual privacy integration acceptance test. The original privacy branch and main are unchanged.

## Architecture

Verified connector reference → normalized event → governed active rules → deduplicated alert and correlation key → authorized security consumers. Privacy adapter resolves an eligible alert into the existing detection envelope, with no direct access to case internals. Integration hosts explicitly forward alert UUIDs using the existing privacy detection-intake command; its durable event index makes retries idempotent. This foundation does not include a live automatic delivery worker or installed security-source connectors. Security/GRC/other consumers can read the authorized alert API independently of privacy.

### Event contract

Sources: Identity, Email Security, DLP, Data Classification, Security Analytics, Athena, Document Management, third-party. Event kinds: authentication anomaly, failed authentication, sensitive access/export, external disclosure, public exposure, permission change, data loss, endpoint alert. Source port verifies current machine principal, connector enrollment, entitlement, signature/provenance and opaque source-event UUID. Exact normalized fields: tenant, connector, event UUID, source, kind, observed UTC timestamp, opaque subject/resource UUID or null, quantity or null, declared sensitivity. No narrative, names, unredacted content, raw email, credential, IP address, exact location, external URL or caller-supplied expressions are accepted. Observations more than 24 hours old are rejected for new intake; exact recorded replays still acknowledge. Future timestamps reject. The host must supply a reliable clock and handle late/invalid events explicitly.

### Rule modes and governed configuration

* MATCH: each matching event creates a distinct alert.
* THRESHOLD: count or sum normalized quantity within a fixed UTC ingestion-time bucket; match source/kind/minimum sensitivity and selected subject/resource/tenant scope. Missing quantity is unknown, not zero. One alert per rule version/scope/bucket.
* BASELINE: compare current bucket total with mean of 3–30 completed preceding buckets, with configurable minimum and ratio. Require an observed sample in every historical bucket; unknown/zero baseline suppresses anomaly. This is a deterministic volume baseline, not AI or a trained model. Uses ingest time in operation; simulation explicitly uses ordered synthetic observed time as virtual ingest time. Baseline does not model seasonality or source outage completeness beyond observed sample presence.

Rules are strict approved data structures, not arbitrary code. Drafts do not detect. Independent approver must approve latest revision. A new draft leaves existing approved version active. Retirement ends newest active revision without restoring earlier versions. Rule simulation is deterministic, authorized, bounded and writes no events, alerts or policy changes; supply synthetic data only. Simulation outputs are not forwardable. Rule config, event acceptance and alert disposition are hash-linked and auditable.
 
Grouping uses tenant plus configured correlation key, scope identifier and UTC bucket. Different sources/rules sharing those policy fields correlate; groups do not use names or heuristics. No subject/resource UUID means no matching scoped rule, rather than falling back to tenant-wide. Exact source-event replay produces the original alert count; changed source event content conflicts. Immutable alerts identify rule revision, trigger digest, magnitude and baseline, source/kind, severity and derived group; no raw event payload in alert API. Independent human alert acknowledgement/false-positive disposition requires rationale; it is not containment, legal determination or case closure. False-positive alerts are suppressed for future privacy forwarding; already forwarded privacy cases require normal investigator review.

### Privacy integration

`SecurityPrivacyDetectionBridge` implements the already deployed-in-code Privacy `DetectionPort`. Only approved rule versions with explicit privacy-signal mapping produce privacy-eligible alerts. Separate `privacy-forward` permission and a trusted owner routing policy gate resolution. A stable tenant-specific connector UUID (register `securityBridgeConnectorId(tenantId)` with host), alert UUID and group UUID map to the existing idempotent privacy ingestion mechanism. Distinct alert IDs in a shared group correlate to one suspected incident. Live queue subscription/retry and eligible routing policy configuration remain to be connected; no external notices or automatic confirmed breach.

### Security and APIs

Capability `core.security-detection`, resource `security.detection`. Ruby-access composition requires verified token, active tenant membership, capability entitlement, action-level RBAC and case/rule ABAC. Host must distinguish machine ingestion/forwarding from human definition/approval/review accounts. Authenticated framework-neutral HTTP API under `/api/v1/security/detection`:

- POST events: opaque `eventRef` only.
- POST rules: definition; POST rules/{id}/draft: definition; POST rules/{id}/approve: version; POST rules/{id}/retire: reason.
- GET rules, alerts, audit: bounded pagination.
- POST alerts/{id}/review: decision and reason.
- POST simulate: definition and synthetic events (max 200).
- All responses no-store; exact request schemas; bearer identity from verified host. Alert listing enforces per-alert access before pagination. No generic state export or anonymous ingestion.

### Persistence and operations

Memory reference repository and SQL Server adapter/migration `migrations/security-detection/001_security_detection.sql`. A version-checked tenant snapshot atomically records event ledger, alert deduplication, rules and append-only audit event. SQL checks prior audit prefix; adapter verifies entire audit chain and latest state digest. This detects changes relative to retained audit, not privileged rewriting of all stores. Runtime role has stored procedure execute and no table read/write. No live SQL available here; migration and permission testing, backup/restore and external audit anchoring are release gates.

Intentionally bounded first implementation: 2,000 events, 1,000 alerts, 200 rule revisions and 5,000 mutations per tenant. Refuses new writes on exhaustion rather than silently dropping audit/events. This is not a production SIEM-scale stream processor. Replace bounded snapshot scanning with partitioned event storage, rolling counters, durable source inbox/outbox, governed retention and archival, rate limits, monitoring and load testing before live continuous intake. A tenant's source host must maintain stable pseudonymous identifiers, verify authorization and ensure the alert forwarder handles conflict/retry/dead-letter. No AI provider calls, anomaly-model claims, automatic containment or active account blocking.

### Validation
14 security tests and 73 existing privacy tests pass (87 total); strict targeted TypeScript compilation and privacy HTTP smoke pass. Includes actual cross-module integration test: two detections from Athena and email rules correlate to one suspected privacy incident, replay deduplicates, eligible owner assigned. Includes access adapter, rule versioning and independent approval, thresholds, baseline, simulation, tenant/permission denial, alert review, tamper and SQL-procedure-double tests. Production React interface, real connectors, live SQL migration, actual Ruby Identity/entitlement provisioning and automatic delivery still outstanding.

Run with installed workspace dependencies:
```sh
pnpm --filter @intrusionshield/core build
pnpm --filter @intrusionshield/core test:security-detection
pnpm --filter @intrusionshield/core test:privacy
node packages/core/demo/privacy-incidents/smoke.mjs
```
