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
