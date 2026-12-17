# SEIH foundation checkpoint — 2026-12-16

Approved design: Ruby Tiger Sterilization Equipment Integration Hub v0.1.

## Baseline
Isolated branch from tiger-windows-demo commit 977ceb8712a28d389fc5e01c2b7cbea8afaffabe (PR 96). This is a remotely visible candidate, not confirmation of the latest local Codex workspace. Reconcile with the current Tiger branch before integration or merge.

## Implemented
Pure TypeScript normalization in packages/sterile-processing/src/seih-telemetry.ts and matching node:test cases. Restricted dotted paths, required fields, timestamp parsing, finite numeric values, explicit unit conversion, trusted caller scope, profile version and origin labels. Replay always marks simulation. No clinical outcome or release mutation.

## Verification
Tests written; execution and full package build not yet verified. Existing package build/test command: pnpm --filter @intrusionshield/sterile-processing test.

## Next increments
1. Validate against full approved design and latest Tiger baseline.
2. Add bounded JSON Schema/OpenAPI import, versioned profiles, field mapping UI and safe validation.
3. Add synthetic fixtures and separately verify documented vendor samples and usage rights.
4. Add replay diagnostics UI, explicit simulation mode and error quarantine.
5. Implement authenticated server-side read-only connector with secret storage, endpoint allowlisting, SSRF protections, timeouts and bounded payloads.
6. Persist telemetry with authenticated tenant/facility/equipment scope and audit trail; prevent simulation records from entering production evidence.
7. Link evidence through existing cycle and independent QA controls; no automatic release.
8. Run automated build, integration, isolation and security checks before any merge.

No live API requests, credentials, production database changes or deployment are authorized by this checkpoint.

## Increment 2 and 3 — 2026-12-16
- Bounded JSON Schema subset validation, synthetic response fixtures, simulation-only onboarding workspace and Tiger navigation added.
- Schema scalar field discovery, compatible dropdown selection, versioned portable profile JSON import/export, variable replay speed, temperature and pressure trend visualization added.
- Acceptance tests written for schema rejection, endpoint syntax, mapping and portable profile round trip.
- User directed that test execution be deferred until development is complete. No build or test pass claimed.
- Profile transfer is manual JSON only; no durable registry, authorization, secret storage, full OpenAPI support, manufacturer dataset verification or live connector yet.
- Next: authenticated tenant-scoped profile registry, OpenAPI operation selection, equipment binding, ingestion diagnostics and read-only connector with egress controls. Reconcile local Tiger baseline before merge.

## Central registry browser integration checkpoint
Added explicit SEIH grants to browser session and preview role policies; wired local preview repository injection and optional browser account injection; implemented scoped profile list/save/bind client and GUI revision selection, new profile mode, save and registered equipment selection. Existing same-origin session and CSRF boundary retained. Pending account runtime composition, production database, stronger profile semantics, vendor connector, diagnostics, localization and final verification. No test execution performed per user instruction.

## Connection health checkpoint
Added scoped binding lookup and persistent status adapter, connection coordinator, authenticated status/check endpoints, browser service injection, local disabled-preview configuration and GUI diagnostic controls. Documentation updated. No live network calls or tests executed. Next: binding generation protection, polling scheduler, durable ingestion, cycle evidence linkage, vault/egress deployment composition, production database and full verification.
