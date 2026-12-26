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
