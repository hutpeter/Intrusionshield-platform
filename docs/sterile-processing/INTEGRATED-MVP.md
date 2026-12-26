# Tiger integrated demonstration MVP — 25 December 2026

## Scope and baseline

Source integration starts from licensing L2 (17b0698e42d73c671e18935ce3ca942598a9fb9c), retaining later account administration, local account runtime, backup/restore and core licensing changes. SEIH implementation is ported from 99d15d3775efa4075255b851611e58643aa4bab5 using a three-way comparison against 41b532c8fd624b4d5ac2338831f4f06481504c20. The original branches remain intact. Legacy installers and Word files from the SEIH branch are intentionally not copied: they would not represent this integrated build.

- Shared SEIH schema, OpenAPI discovery, mapping, simulation, immutable registry, scoped binding, local SQLite persistence, read-only connector and diagnostic service.
- Integrated browser navigation and service routes retain the core sterile-processing roles and access administration. Preview exposes SEIH only when its repository is configured; only the reviewer can manage with diagnostic support installed. Account mode must explicitly install the repository and diagnostics before its browser exposes management; production is not enabled.
- The fictional example can be restored without clearing persisted profiles or changing clinical records. The UI provides separate import/validation/replay, persistence and diagnostic operations. No real endpoint is contacted in preview.
- Commercial licence migrations and opt-in administration remain present but are not installed or enforced in the local fictional demonstration. Clinical continuity policy and customer-service/onboarding gates are still outstanding for production.

## Local rehearsal (after installing the full workspace)

Use the branch's existing documented local preview command `pnpm sterile:preview`. The launcher builds the normal Tiger web and service packages; see its output for the local URL. Do not run any real-client account or production configuration. Use the preview's fictional data and existing role selector. Work in a local disposable demonstration directory; existing preview state is not automatically erased.

1. Start with the operator. Show the dashboard, instrument/tray registry and barcode/scanning workflow, then the existing fictional cleaning, packaging and cycle examples. Keep all instrument and patient identifiers synthetic.
2. Use Equipment to show registered sterilizers. Switch to reviewer to demonstrate independent inspection, review, release and equipment incident impact. Use the existing demo example actions as needed.
3. Open Equipment integration (simulation). Restore fictional example, validate the sample and mapping, start replay and observe all six samples and temperature/pressure trends. The output is explicitly simulated, not clinical evidence. The fictional example may have an existing persisted revision: load it before saving the next revision, or choose a distinct profile name.
4. As reviewer, load registry and equipment, select a saved revision and assign to a fictional machine. Check connection: the expected result is failed/disabled, zero samples, never a live network connection. Refresh the diagnostic status.
5. Switch to viewer. Verify navigation and isolated replay remain available, but saving/binding/checking are not. Rehearse return, recall and traceability using existing fictional examples, not synthetic SEIH output as evidence for release.
6. Exit preview. No real licences, client data, or approved equipment endpoints are required for this scripted rehearsal.

## Verification record

- 13 existing SEIH package/connector tests passed, plus one new integrated SQLite persistence test (14 total). The latter uses a real temporary SQLite database with the workflow equipment composite key, scope checks, revision history, binding event audit, restart, disabled diagnostic, invalidated status after rebind, and unchanged equipment/release marker. This is component-level verification, not full clinical-system test coverage.
- 21 fetched/merged non-TSX TypeScript files parsed under Node 24's TypeScript transformation; no TypeScript type-check, full dependency installation, React/Vite build, HTTP session test, or browser rehearsal was possible in this source-only workspace.
- Existing 30 licensing targeted tests were reported at L2; they were not rerun for this source integration.
- Next acceptance gate: run full sterile domain/service/web tests, launch the integrated local preview, execute the above script with all roles and inspect UI/Spanish localization and accessibility. The SEIH detailed UI remains English; translation is needed before a Spanish-first customer demonstration.
- Do not copy or market any previous installer as this build. Generate a new release package only after integrated acceptance. Azure deployment, actual vendor read-only evidence, reviewed SQL Server schema and safe licensing/clinical continuity remain separate production gates.
