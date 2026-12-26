# Ruby EDMQ — development register

**2026-12-26 | E0/E1 foundation and quality workflow | feature/ruby-edmq**

User authorized starting development after the Ruby EDMQ concept design. This is a standalone, independently licensable capability intended to supply trusted energy data to BAS, EMS, Solar, UBM, SCADA, Environmental Insight and other authorized consumers. Keep existing control loops and protocol collectors outside this service.

## Baseline and decisions

- Inspected `docs/PROJECT-STATE.md` and `feature/ruby-ubm:docs/ruby-ubm/development-progress.md`. Existing platform direction: Node 24 / TypeScript, React and Express for production, SQL Server, centralized identity, entitlement, authorization and tenant-scoped repositories. UBM uses a local dependency-free demonstration package, with integration contracts still pending.
- Branch based on verified main commit `dcb98e3a475bf54a67b6be2b41c0f0ee977488ff`; no modification of main, UBM, Tiger or other product branches. Main does not expose the expected telemetry service paths. Actual SCADA, telemetry and UBM data contracts remain unverified. No claims of integration.
- The saved concept design currently contains only objectives and architecture (two pages). The original broader design discussion informs planned scope; this register documents the implemented subset. No final DB engine, licensing prices or schedule have been authorized.
- Chose Node built-in SQLite for durable **local prototype** persistence only, not a new Ruby production database decision; Node HTTP and HTML/CSS/JS UI for fast preview, not the final React/Express portal. TypeScript domain code portable to future repository/service interfaces. No packages installed.
- Simulated fixed local operator/reviewer roles. Domain receives trusted context rather than tenant input on HTTP routes. Production must obtain context from verified Ruby authentication, evaluate central capability entitlement/RBAC/ABAC, enforce site/meter permissions and segregation of duties. Local identities are not security credentials.

## E1 implemented

```
Source event / registered point + historical cadence
    -> transactional raw insert (unique tenant/event ID; no edit/delete)
    -> normalize multiplier and validate unit, range, duplicate, missing, late
    -> exception queue -> reasoned proposal -> separate reviewer decision
    -> trusted interval read model (critical open/pending blocked)
    -> export with raw/revision/rule identifiers
```

- Tenant-composite registry, point source/asset/site/unit/cadence/range/multiplier and bounded UTC windows; exact UTC validation and alignment. Source names are metadata only.
- Raw batch insert is atomic; exact event replay is idempotent; changed payload for same event rejected; distinct readings in same slot flagged. Original rows and audit inserts are protected against ordinary update/delete by SQLite triggers. DB-owner tamper resistance, secure backup/restore and retention enforcement are pending.
- Derived slot quality: missing, duplicate, unit, normalized range (critical); late receipt > one cadence (warning). No silent conversion, cumulative meter delta, rollover/reset, timezone or DST derivation, or automated backfill. Expected slots are explicit historical windows only, not live missing detection.
- VEE: bounded single-gap interpolation from immediate valid original neighbors or manual normalized correction with reason; proposal stores original evidence IDs and interpolation input IDs; distinct simulated reviewer, approve/reject with reason, evidence check; stale approved evidence blocks trusted output. Duplicate resolution, stale-evidence reopening, multi-gap estimation, revision supersession, evidence attachments and confidence scoring pending.
- Observed score: 35% completeness, 35% validity among observed slots, 15% uniqueness among observed slots, 15% timeliness among observed slots. Trusted coverage separately measured; approved estimation does not boost the source score. Consistency dimension and configurable weights deferred; no aggregate score permits blocked data to pass. Score is null without observed slots. No billing-grade certification.
- Seven browser views: overview, registry and JSON ingestion, data explorer, exception queue, VEE review, trusted data export, audit. Trusted view is derived on demand, not an atomic, versioned downstream publication dataset.
- Seed: 3 sites, 3 points, 72 expected slots, 69 observed, 70 raw events, 66 trusted; missing 3, duplicate 1, range 1, unit 1, late 1. Original and trusted data distinct.
- Synthetic workload only, no customer data, no production deployment, no real Modbus/MQTT/BACnet, ERP, UBM or SCADA communication.

## Recovery / next increment

1. Validate browser rendering and keyboard/mobile interaction on working Chromium (current executor browser binary missing); migrate UI into Ruby React admin portal with authentic onboarding/identity/entitlements and translated labels.
2. Inspect actual energy and SCADA registries, ingestion envelopes, UBM account/billing period interfaces; add explicit adapters, source profile mapping/test/replay, CSV import and bounded continuous ingestion. Avoid duplicating existing collectors.
3. Split persistence behind repository interfaces; draft and test SQL Server tenant-keyed migrations, transactional immutable raw/audit, revision history, versioned rules and publication snapshots; benchmark dedicated time-series stores before choosing one. Retain raw original; model timestamps, units/multipliers and quality per version. Add tenant data restore/retention/export safeguards.
4. Add more VEE rules (spike, flatline, rollover, reset, ratelimits, historical and cross-meter checks), configurable hierarchical policy, triage/assignment, multiple estimation methods with confidence and evidence, duplicate/stale resolution and optimistic concurrency.
5. Energy calculations and virtual meters with dimensional checks and versioned formulas; validated aggregation, tariff handling and UBM reconciliation with period alignment, coverage checks and tolerance workflow.
6. Connect governed consumers (EMS/BAS/Solar/UBM/SCADA), immutable publication/version lineage, production API contract and identity/licensing. Add scale testing, quality incident SLA/alerts, customer service readiness and deployment gates.
7. Advanced forecasting, AI recommendations, anomaly explanation, rule suggestions via Ruby AI Hub with human oversight. No new provider or roadmap reprioritization assumed.

## Verification

Local Node 24.24.0: **10 tests passed, 0 failed, 0 skipped** (9 domain/persistence + 1 live HTTP acceptance). Tests cover data-quality counts, atomic ingest/replay, interpolation provenance, manual correction, separate reviewer and review idempotency, changed raw/neighbor evidence, tenant isolation, validation, persistent reopen, served frontend assets, API proposal → approval → trusted export and audit, cross-origin rejection, malformed input, and unknown route. Browser JavaScript syntax check passed. Playwright/Chromium visual test attempted but /usr/lib/chromium/chromium is missing; actual browser click-through/visual acceptance not completed. No live DB engine, external integration, performance, or production security acceptance; no CI result claimed.

## E2 checkpoint — 2026-12-26 (prototype 0.2)

Extended the verified E1 GitHub checkpoint `c92ed5b7440f6df1eb59c15f64b7ee3a4c95811c` on `feature/ruby-edmq`. No changes to main or other product branches.

### Implemented

- Tenant-scoped, immutable-version source registry: source type, six explicit CSV field mappings, external tag to existing measurement point mapping, optimistic revisions, version history and audited actions. Seeded synthetic source profile on new stores. Real protocol collectors and source discovery remain behind future integration boundaries.
- Strict bounded CSV parsing: quoted delimiters, escaped quotes, embedded newlines, BOM, CRLF/LF, unique header names, 1 MB UTF-8 text, maximum 5,000 records, strict decimal and canonical UTC parsing. All-or-nothing structural validation rejects unmapped tags, invalid cadence/time, invalid/missing fields or conflicting event IDs. No implicit unit conversion.
- No-write preview: source mapping version, CSV SHA-256, new/replayed counts and sample of mapped rows with prospective duplicate-slot, unit, range and late findings. Commit recomputes preview in a transaction, verifying version/hash/counts/state digest (affected raw evidence and policy versions); stale previews fail closed. Exact receipt replay returns existing receipt. This is consistency checking, not a cryptographic proof that a particular user clicked Preview.
- Stable source event namespace: profile + external event ID; conflicting values rejected; distinct source events in the same measurement slot flagged. Direct JSON ingestion cannot spoof the namespace. Retains decoded UTF-8 CSV text, hash and batch receipt, with original tag, record, profile version and external event provenance on newly inserted raw rows. Existing events replay without rewriting provenance. Structurally valid but bad-quality readings retained and processed by VEE.
- Versioned advisory policy profiles with full-profile precedence point > site > tenant > built-in default, optimistic revisions, effective version inspection. Configure late threshold, absolute adjacent normalized change (spike) and exact consecutive unchanged values (flatline). Missing/duplicate/unit/range remain fixed critical checks. Advisories cannot weaken those checks. Flatline and spike compare contiguous valid original readings only. These advisory checks do not themselves block trusted output; no billing-grade decision.
- Trusted rows carry effective policy version; VEE revisions carry proposal-time policy version (legacy E1 revisions remain compatible). Changes to advisory versions recalculate current views but do not invalidate a critical correction solely because a warning threshold has changed. Historical reproducible publication snapshots still pending. Original raw records remain unchanged.
- Added Data sources, Historical import and Quality policies pages, HTTP routes and navigation, with profile/history editor, file/paste/sample preview, explicit commit, quality flags, import evidence inspector, effective policy and policy history. Browser JavaScript syntax checked; actual visual browser missing executable as before.
- SQLite tables added without destructive migration; local fixed simulated identities, no actual SCADA/EMS drivers, production security, real file byte preservation, Excel format support, timezone/DST mapping, external job scheduling or production scale claims. CSV text is decoded (not a byte-for-byte archive of uploaded binary files). One version profile replaces all prior advisory settings at that scope; no field-level inheritance or configurable critical checks yet.

### Next checkpoint

- Add unit-safe virtual meters and versioned calculation formulas (no arbitrary code execution), aggregation with complete coverage and quality lineage, and manual UBM reconciliation with explicit period/scope agreement.
- Improve VEE rule hierarchy and resolution workflows (duplicate/stale evidence, cumulative counters and meter rollover, multi-gap and historical estimation, assignment/approval, rule impact preview). Review actual Ruby telemetry/SCADA/UBM adapters.
- Add production repository boundaries and provider-neutral migrations, shared identity/entitlements, real integration drivers and authenticated React workbench, load tests and readiness gates.

### E2 verification

Node 24.24.0 local test run: **20 passed, 0 failed, 0 skipped**, including all 10 E1 regressions (expanded HTTP acceptance) and 10 onboarding/policy cases. The synthetic 5,000-record preview/commit/replay case completed in approximately 1.16 s in this executor, including test setup and verification; this is not a production throughput benchmark. Tests cover strict CSV parsing, no-write preview, provenance and exact receipts, atomic error rejection, version conflicts, source namespace isolation, tenant/role boundaries, policy hierarchy and non-bypass, flatline run handling, advisory/critical preview flags, stale raw/policy state and bounded imports. All API flows were tested over localhost HTTP and JavaScript syntax checked. Actual browser visual/keyboard acceptance, SQL Server/PostgreSQL migration and external device/production integration remain pending; no GitHub CI result claimed.
