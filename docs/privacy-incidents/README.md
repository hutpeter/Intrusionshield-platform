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
