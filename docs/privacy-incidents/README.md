# Ruby Enterprise Privacy & Incident Management
## Checkpoint 1 — 2026-12-21

This branch adds a reusable incident domain to the single Core package, not a separate licensing package. The baseline is main (dcb98e3). No other product branches are merged or changed.

Run from the repository root with Node 24:
```sh
node --experimental-transform-types --test packages/core/test/privacy-incidents/incident.test.ts
```

Implemented: tenant-scoped repository contract and memory adapter, central authorization port, service-level read and write authorization, incident creation/classification, ordered lifecycle, comments, tasks, evidence metadata references, configurable operational risk scoring, independent review, compliance evaluation port, notification obligation approval/receipt, closure safeguards, optimistic concurrency and hash-linked timeline. Four acceptance tests pass locally, including a synthetic end-to-end incident. The hashes detect modification of recorded events but are not an immutable or externally anchored audit store.

No legal threshold is calculated from the operational score. The compliance adapter must provide reviewed, jurisdiction-specific obligations; the test adapter is synthetic only. Do not process real personal information with the memory adapter.

Next checkpoint: SQL Server tenant-scoped tables and transactions (including outbox and append-only audit), identity/entitlement and case ABAC adapter, case ownership validation, evidence authorization/integrity and secure storage, lifecycle reassessment/reopening, full risk and notification configuration, Express API, React workbench, compliance content and human approvals, integrations and AI governance. Existing platform services are dependencies, not assumed production-ready. No external sends, no credentials, no live data.

Production gate: verify integration, regulatory content, privacy-by-design controls, tenant isolation (including exports, evidence and background jobs), operational resilience, accessibility, release management and Ruby Administration & Customer Service readiness.

## Checkpoint 2 — Synthetic workbench

Run the local-only demo with Node 24:
```sh
node --experimental-transform-types packages/core/demo/privacy-incidents/server.mjs
```
Open http://127.0.0.1:4318 on the same computer. Switch between investigator and privacy officer roles; create incidents, classify impact, advance the lifecycle, add case notes and tasks, record an operational risk assessment, approve the human determination, record synthetic obligations and receipts, and review the timeline. A demo-only token and loopback binding limit access; role selection is intentionally not real authentication. This is not a production API or a React application. Never enter real personal information; all records are ephemeral. No notices are sent.

HTTP smoke test:
```sh
node packages/core/demo/privacy-incidents/smoke.mjs
```
The HTTP smoke test passed (register, transition, missing token and cross-origin denial); JavaScript syntax checks passed. Full browser visual/interaction validation was not completed because a working Chromium executable was unavailable in the environment.

## Checkpoint 3 — Durable store, authenticated API boundary and event delivery (2026-12-21)

Implemented:
- SQL Server migrations `001_incident_store.sql` and `002_outbox_delivery.sql`, parameterized repository using the existing Core database-provider contract, composite tenant/incident key, optimistic version check, snapshot plus immutable-to-runtime event history and outbox in one SQL transaction.
- Read integrity verification compares the persisted head, count and historical event payloads with the snapshot; TypeScript recomputes the timeline hash chain. The append-only permissions do not protect against a privileged database administrator; external audit anchoring remains required.
- Bounded tenant register with case-level authorization and minimized summary fields. Empty authorized pages may still return a cursor; clients continue until cursor is null.
- Framework-neutral HTTP boundary with mandatory verified identity port, canonical UUIDs, bearer authentication, exact command field schemas, size limits, If-Match, status mapping and no-store responses. Tenant/identity cannot be taken from request JSON. Evidence commands use a verified DMS reference/digest resolver; if absent they fail closed.
- Outbox worker contract: tenant-scoped leases, stable event IDs, retries and dead-letter state. Publication is at-least-once; downstream handlers must deduplicate by event ID. No notice transmission occurs.
- CI workflow and 12 automated tests: domain, simulated persistence procedure behavior, API access and preconditions, DMS boundary, minimized paging and outbox. Demo HTTP smoke test also passes.

Run after workspace dependencies are installed:
```sh
pnpm --filter @intrusionshield/core build
pnpm --filter @intrusionshield/core test:privacy
node packages/core/demo/privacy-incidents/smoke.mjs
```

This environment has no live SQL Server or mssql driver installation for the full workspace build; local strict TypeScript compilation of the new modules/tests and the 12 tests passed against the existing SQL-provider types and a procedure double. Live SQL execution, migration/permissions validation and integration with actual identity/entitlement, ABAC, DMS, compliance, workflow and the event bus remain outstanding. Use the dedicated acceptance runner documented in [PERSISTENCE-API.md](PERSISTENCE-API.md). Do not deploy or process real incidents yet.

## Checkpoint 4 — Case ownership, review revisions and platform access composition (2026-12-21)

- Assignment command with owner, investigators, mandatory rationale, immutable-to-domain assignment history, and candidate validation through an injected tenant directory/permission policy. Explicit `assign` action; blocked if directory unavailable. No case assignment automatically grants access outside the platform's ABAC policy.
- Reassessment/reopening commands and review-cycle history. Reopen requires independent permission and a closed case. A new review returns to investigation, retains all past assessments/decisions, notifications, tasks and evidence, snapshots prior classification/impact and preserves prior closure records. New approval and regulatory obligations attach to the current cycle. Old pending obligations and deadlines are not reset or silently dropped, and closure is blocked until all prior/current obligations resolve.
- Platform access composition (`RubyIncidentAccess`): verified token adapter, current active membership, capability entitlement, centralized RBAC and case ABAC. Role-specific assignment eligibility and assignment ABAC checked separately. No token verification algorithm, real entitlements store or ABAC evaluator was invented; host must supply actual Ruby services. The proposed capability/permissions require registration with platform administration.
- HTTP commands and synthetic demo extended with assignment, reassessment, reopening, histories and cycle-aware decisions/obligation display. Demo remains local-only and synthetic.
- Legacy snapshots without new fields interpret review cycle as 1; old closure history is recovered on reopening using the original recorded close event plus legacy root-cause/lesson/closure fields. No destructive schema/data migration.
- Local strict compilation, all 19 privacy tests, extended HTTP demo smoke, and all 28 configuration tests pass. GitHub CI repairs on this branch: restore missing Identity importer with already locked package resolutions; choose existing ESM Jest configuration explicitly for Config tests. The first lock repair run installed dependencies and built Core/Config successfully before the existing duplicate Jest configuration stopped Config tests. No lockfile policy relaxation or major dependency version change.
- Live SQL tests and verified production Ruby integration remain release gates. CI status is recorded separately; code is not yet qualified for handling real privacy records.

See [CASE-REVIEW-ACCESS.md](CASE-REVIEW-ACCESS.md).

## Checkpoint 5 — Regulatory scope, obligations and deadline monitoring (2026-12-21)

- Versioned, tenant-scoped regulatory catalog port and rule engine. Only currently approved, reviewed packs are evaluated. Tenant isolation, duplicate rule detection, effective dates and policy-content digest guard against silent rule changes.
- Case-level regulatory context records awareness and occurrence timestamps, jurisdiction candidates, organization role and rationale. Missing clock facts remain unknown. Context history preserves earlier dates; clock changes can tighten but not silently extend existing obligations.
- Proposed obligations can be evaluated during intake, before a final risk decision. Multiple frameworks and separate rule versions coexist. Review cycles preserve prior obligations and deadlines; early proposals attach to the formal assessment rather than creating duplicates.
- Fixed elapsed-time deadlines and qualitative/non-fixed obligations have explicit states, including missing clock, due soon, overdue and resolved late. Escalation commands emit deduplicated, auditable internal events; a scheduler and delivery recipients must be supplied by the host.
- New authenticated HTTP commands for context, evaluation, deadline overview and escalation. No notice is automatically approved or sent. Unresolved obligations and missing clocks remain closure blockers unless a duly authorized human records a not-required determination.
- Strict local compilation and all 27 privacy unit/integration-double tests pass. No change to SQL schema required for the additive snapshot fields; live SQL verification remains outstanding.

See [REGULATORY-DEADLINES.md](REGULATORY-DEADLINES.md). No jurisdiction-specific pack is approved by this checkpoint; synthetic rules in tests are not law.

## Checkpoint 6 — Governed notification management (2026-12-21)

- Immutable document, template and audience-version references and verified digests, channel/language selection, revision history, independent approval, explicit handoff authorization and receipt history.
- Trusted `IncidentNoticePort` for DMS, approved-template catalog, audience authorization and delivery-evidence verification. The incident snapshot contains projected opaque references rather than notification bodies or recipient contact lists. Missing or inconsistent verification fails closed.
- Notification approval and handoff reverify the material and case-facts digest. Changed case facts, review cycle or document/template/audience require fresh revision/approval before handoff. Superseded approvals remain auditable.
- Failed/partial results never fulfill the obligation. Verified full-audience coverage alone completes a governed notice; deadline compliance uses the verified actual completion time, not receipt entry time.
- Versioned rules may specify `fulfillment: NOTICE` to mandate the governed workflow. Explicit `RECORD` rules are record-only; legacy/untyped obligations keep the existing manual receipt route unless a governed notice has been created. Production policy must classify each rule explicitly.
- New authenticated, version-checked HTTP commands and notification history endpoint. No external transmission occurs; the handoff event is an internal authorization record only.
- Local strict TypeScript compilation, all 36 privacy tests (nine new notification tests) and existing synthetic HTTP demo smoke passed. No SQL migration needed for additive snapshot fields; live SQL and real integration remain outstanding.

See [NOTIFICATION-MANAGEMENT.md](NOTIFICATION-MANAGEMENT.md). Approved content, real DMS/template catalog, notification delivery providers, authorized recipient manifests, production worker, UI and operational release gates remain pending.

## Checkpoint 7 — Governed evidence and preservation (2026-12-22)

- Separate restricted evidence records, immutable DMS version references, verified SHA-256/size and scan-state metadata, categorized registration, policy/version retention references and a tenant/case/action-specific verification port. Governed evidence and audit manifests are never included in ordinary case or mutation responses. Legacy evidence metadata is hidden and the legacy add route is blocked when the governed adapter is configured.
- Two-party custody transfer (request, intended recipient acceptance, cancellation), logged metadata access, integrity rechecks and preserved mismatch records. Every item event carries a hash and a custody/state digest anchored in the incident event chain. SQL read/write verification checks these anchors, including removed evidence/manifests. This detects tampering against preserved timeline events, not privileged rewriting of every store.
- Hold workflow separates request, verified storage activation, release request, independent authorization and verified storage release. No deletion/disposition implementation or storage mutation is included. Pending/unconfirmed holds are not represented as confirmed. Confirmed holds survive case closure.
- Evidence audit manifest generation binds explicitly selected, currently authorized and integrity-verified items, custody heads, retention references, open holds, case version, purpose and digest. All-or-nothing; metadata only, no binaries or regulator transmission.
- Known mismatch, unresolved custody transfers and unconfirmed hold requests block closure. Previously approved notices require review if governed evidence materially changes before handoff.
- Ten new automated tests; all 46 privacy tests and existing synthetic demo smoke passed locally. Additive snapshot fields require no new SQL schema, but live migration, storage, permissions and operation validation remain release gates.

See [EVIDENCE-MANAGEMENT.md](EVIDENCE-MANAGEMENT.md).

## Checkpoint 8 — Privacy reporting, analytics and workbench (2026-12-22)

- Authorized reporting service with cohort filters (reported UTC interval, category, severity, stage, assigned-to-me), independently granted analytics, work queue and confirmed breach register permissions. Per-case read and specific report grants are enforced before aggregation.
- Dashboard metrics cover case counts, severity, lifecycle, current risk/determination, deadline states, managed-notice fulfillment, task completion, structured root causes, monthly reported cohorts and measured response times. Unknown affected counts and unavailable timing are distinct from zero; affected sums are not deduplicated persons. Human risk determination is not a statutory reportability conclusion.
- Priority work queue uses deadline urgency, missing clock and qualitative timing, pending decisions/managed notices, high severity, triage, tasks and active investigation. Confirmed breach register includes cases with human non-reportable determinations. Managed notice decision is separately classified; untyped legacy obligations are not inferred to be notification duties.
- Audit-backed root cause categorization is cycle-specific, with retained historical rationale. Analytics contains no root-cause narrative, incident titles, evidence references or person identifiers.
- Updated local synthetic workbench with overview, work queue, breach register, all-incidents navigation, date/severity/assignment filtering, pagination, case drill-down and seven representative cases generated through service commands. Chart data is computed by the domain service, not hard-coded.
- Eight new analytics tests; all 54 privacy tests and the expanded demo HTTP smoke pass locally. Browser visual validation could not be completed because the Chromium launcher has no underlying executable in this environment.
- Bounded dependency-free reporting scans up to 5,000 tenant records in 100-record pages. Larger tenants receive a service-unavailable result rather than a partial report. This is not yet a transaction-consistent reporting warehouse; SQL projection, performance/load testing, organizational hierarchy, signed/exported reports and full production React integration remain pending.

See [ANALYTICS-REPORTING.md](ANALYTICS-REPORTING.md).

## Checkpoint 9 — Governed AI Incident Assistant (2026-12-22)

- Tenant/case-authorized, opt-in AI Hub adapter contract; bounded structured inputs and strictly allowlisted recommendation outputs. Case narratives, evidence content, identifiers and free-text categories are excluded from the model facts. Trusted hub must enforce its own model policy and usage logging.
- AI recommendations record source version, cycle, requested identity, model/provider, policy, usage receipt and input digest; independent human acceptance or rejection adds a separate audit-linked record. Any intervening case mutation makes an unreviewed recommendation stale; acceptance never changes incident facts or authorizes legal decisions.
- Separate history permission and authenticated version-checked commands. SQL snapshot integrity checks cover recommendation and review anchors. Existing ordinary views and analytics omit restricted AI records.
- Synthetic workbench demonstrates structured intake, investigation, risk-support and draft-outline recommendations using a deterministic fixture, not an actual model. All 62 privacy tests, strict targeted TypeScript compilation and expanded HTTP demo smoke pass locally.
- Live model/provider integration, AI governance enforcement and usage accounting, redacted narrative intake, evidence summarization, actual document drafting, production UI and live SQL remain outstanding. No real personal data or external model calls used.

See [AI-INCIDENT-ASSISTANT.md](AI-INCIDENT-ASSISTANT.md).

## Checkpoint 10 — Automated detection and integration (2026-12-22)

- Authenticated, tenant/case-scoped detection adapter contract for Email Security, DLP, Data Classification, Security Analytics and third-party sources. Accept only an opaque reference and verified normalized metadata; disabled by default.
- Deterministic tenant/group case ID plus durable tenant/connector/event deduplication index; exact replay is acknowledged, changed event or group rejected, distinct verified events correlate to an active case. New cases are suspected, assigned to a verified eligible human and emit minimized transactional outbox events.
- Restricted signal history, independent disposition, work-queue alert, assessment/determination and closure gates; material later signals require reassessment. No autonomous legal or notification decisions.
- SQL migration 003 makes index insertion atomic with case/audit/outbox; local tests 73/73, expanded synthetic HTTP smoke passed. Added live SQL acceptance checks, not executed here. Synthetic simulation dialog supports all five source categories. Actual source adapters, identity/policy provisioning, workflow subscriptions, live SQL and production UI validation remain pending.

See [DETECTION-INTEGRATION.md](DETECTION-INTEGRATION.md).
