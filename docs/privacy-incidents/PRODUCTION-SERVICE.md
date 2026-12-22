# Ruby Privacy & Incident Management — production service checkpoint

## Functionality
The dedicated API process composes the existing SQL incident repository, SQL detection state,
SQL connector registry, versioned regulatory catalog, Ruby identity and authorization ports,
and the detection-to-incident bridge. The SQL repositories enforce version and timeline integrity;
all authenticated operations retain case-level policy checks. There is no memory repository,
synthetic account database, legal-rule fallback or automatic external notification in startup.

The native HTTP transport exposes only the documented privacy and detection routes plus
GET /health/live and GET /health/ready. It accepts bearer authorization, If-Match and JSON;
strips caller-supplied identity/tenant headers and cookies; bounds bodies and headers; rejects
ambiguous routes/headers, and returns no stack traces. Readiness exercises the four
read procedures with a generated empty tenant and checks the trusted platform adapter.
Gateway must provide production TLS, rate limiting, authentication token lifecycle,
request limits and same-origin routing. Do not expose the internal listener directly.

## Setup order
1. Merge compatible reviewed Admin Portal and workbench revisions into the deployment baseline.
2. Provision SQL Server and apply the five migrations in order with a separate controlled
   migration identity: privacy-incidents/001, 002, 003; security-detection/001, 002.
3. Grant the API SQL user ONLY ruby_privacy_runtime, ruby_security_detection_runtime,
   ruby_security_connectors_runtime. Use a different login with only ruby_privacy_publisher for
   the event worker. Never grant db_owner or direct table DML. Check backups, restore and TLS.
4. Implement a deployment-owned ES module exporting async createPrivacyAdapters(), returning
   {ports, close?}. Its ports must satisfy PrivacyServicePorts, including verified tokens,
   membership, licensing, RBAC, case/assignment ABAC, security policy, regulatory catalog,
   trusted source machine enrollment, immutable source record resolver and alert-to-owner routing.
   ready() must probe real required dependencies. Optional DMS evidence, notice materials/receipts
   and AI adapters enable those features; absence fails their operations closed. No fabricated
   token issuer, default grants or arbitrary source URLs. Set timeouts on external calls.
5. Set service configuration using a secret manager:
   - RUBY_PRIVACY_ADAPTER_MODULE (absolute deployment-controlled path)
   - RUBY_PRIVACY_SQL_SERVER, RUBY_PRIVACY_SQL_PORT (1433 default), RUBY_PRIVACY_SQL_DATABASE
   - RUBY_PRIVACY_SQL_USER, RUBY_PRIVACY_SQL_PASSWORD (runtime role)
   - RUBY_PRIVACY_BIND (127.0.0.1 default), RUBY_PRIVACY_PORT (4412 default)
   Production requires encrypted SQL with certificate verification. Do not bypass this check.
6. Run pnpm --filter @intrusionshield/core build, then
   pnpm --filter @intrusionshield/core start:privacy. It refuses startup if the adapter, database or required readiness is unavailable.
7. Serve the privacy-portal dist at /privacy-workspace/ on the Ruby authenticated workspace origin.
   Route /api/v1/privacy/workspace/session, /api/v1/privacy/incidents and
   /api/v1/security/detection to the API listener; forward the original bearer header.
   The proxy must preserve method, query, If-Match, response ETag/status and unmodified JSON.
8. Start the separate publisher process with RUBY_PRIVACY_SQL_PUBLISHER_USER and
   RUBY_PRIVACY_SQL_PUBLISHER_PASSWORD. Adapter module must export
   createPrivacyPublisherAdapters() returning {tenants(), publisher: {publish(event)}, close?}.
   Inventory must come from trusted onboarding, never public input. Publisher must durably
   acknowledge only after acceptance by Ruby event infrastructure; deduplicate by eventId
   (at-least-once). Limit service call duration so the 300-second lease covers each batch.
   Run pnpm --filter @intrusionshield/core start:privacy:publisher. Existing SQL procedures
   enforce lease ownership, retry backoff and terminal dead-lettering after eight attempts.
   The worker emits only eventId, tenantId, incidentId, version and eventType; it is not a notice sender.
   Monitor dead letters and reconcile with authorized operations; no replay UI in this checkpoint.

## Acceptance
pnpm --filter @intrusionshield/core test:privacy:service tests the composition and HTTP boundary
with synthetic identities and a stub database returning no rows. The dedicated CI workflow
also runs existing privacy/security suites and starts a new disposable SQL Server 2022 container.
The SQL integration test applies all five migrations, creates distinct least-privilege users,
exercises connector + rule, duplicate detection, tenant isolation, workflow and independent
approval, closure, restart and outbox, then checks both users cannot read incident tables.
Test code uses self-signed localhost TLS only in the disposable container.
No customer database is contacted. The SQL test must pass before release.

## Outstanding production gates
The actual deployment environment and live adapter implementations remain to be wired and
validated: real Ruby account/membership and licensing, applicable approved legal packs,
DMS, AI Hub, verified notification delivery, durable Ruby event bus and real producer integrations.
Do not claim real notifications have been sent. Add operational monitoring, dead-letter
reconciliation, capacity and archival strategy, performance, failure recovery, accessibility,
localization, security review, tenant restore, and the mandatory Ruby Administration & Onboarding
and Ruby Customer Service go-live gates. This checkpoint builds the service, not a deployed tenant.
