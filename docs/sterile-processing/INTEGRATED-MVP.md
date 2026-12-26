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

## Integrated build and acceptance increment — 25 December 2026

The earlier source-only limitation has been partially resolved. A separate staged checkout was assembled using a prior Ruby working tree and the exact integrated GitHub file contents; 282 source, test and configuration files were matched by Git blob SHA, including the 6 remote-only access-administration files. Two additional bootstrap scripts were pulled by repository path. No other development workspace or real-data store was modified.

| Gate | Result |
| --- | --- |
| Domain TypeScript compilation | Pass |
| Service TypeScript compilation | Pass |
| Package and service HTTP/SQLite regression | 449/449 pass |
| React TypeScript compilation and Vite build | Pass |
| Web regression, including actual Data Matrix encoding and independent decoding | 97/97 pass |
| Chromium browser rehearsal (English) | Pass |

The new integrated HTTP test drives the same preview session bridge and SQLite repository as the Tiger application, using an actual registered fictional sterilizer and the normal processing/packaging/cycle commands. It verifies CSRF and reviewer-only profile operations, version conflicts, disabled connection diagnostics, no transport calls, no alteration of an awaiting-review load, denied operator release, distribution blocked without release, independent reviewer release, and durable profile/diagnostic history after restart. The other MVP regression tests include full receipt through return/reprocessing and recall. The browser test drives reviewer, auditor and operator UI login, restores and replays all six synthetic samples, saves a profile, assigns a registered fictional machine, checks disabled diagnostics, verifies permissions, and detects unexpected browser exceptions or off-origin page requests. It also exposed an unrelated instrument page heading appearing over SEIH; the heading was corrected and the web build and browser rehearsal rerun.

Results were obtained with Node 24.24.0, TypeScript 5.9.3, Express 5.2.1 and jsonwebtoken 9.0.3, and actual bwip-js 4.11.1/@zxing/library 0.21.3. The browser build and rehearsal first passed with compatible cached frontend dependencies, then were rerun successfully with the exact direct frontend versions in the branch lockfile: React/React DOM 19.3.0, React and React DOM types 19.3.0, Vite 7.3.6, bwip-js 4.11.1 and @zxing/library 0.21.3. The staged package set did not use full monorepo frozen-lockfile resolution, so exact transitive resolution is still to be validated on a full checkout. This is not a deployment certificate. The Vite build also issued a nonblocking warning about two large JS chunks; optimize later without changing clinical workflow performance claims.

### Repeatable developer commands

On a fully checked-out integrated branch with Node 24 and the workspace dependencies installed:

- `pnpm sterile:verify-demo` runs the domain and service suites, then builds and tests the web app. The equivalent direct steps were executed locally.
- `pnpm sterile:rehearse-demo` runs the optional browser smoke test after the build. It requires a developer-installed Playwright and Chromium (not part of the shipped product); if installed separately, set TIGER_PLAYWRIGHT_MODULE to the local Playwright JS entrypoint and, if necessary, TIGER_CHROMIUM_EXECUTABLE to the local Chromium executable. The script runs a fresh temporary SQLite database on an ephemeral loopback port, with synthetic fixture records only, and cleans up on exit. It refuses account or non-development mode. No credentials, client data, live equipment, or external deployment required.
- `pnpm sterile:preview` launches the interactive local preview for manual rehearsal.

### Remaining demo gates

Full Spanish SEIH localization, a reusable polished hospital demonstration dataset/workflow presentation, human-led end-to-end rehearsal of the compiled UI, fresh installer packaging, and frozen-lockfile/target environment acceptance. Browser smoke and API regression passes are not production clinical validation. The Azure, administrative, customer support and licensing-production gates are unchanged.

## SEIH localization increment — 25 December 2026

### Requirement and design decisions

The Peru-facing demonstration must allow an operator, reviewer and auditor to use the Sterilization Equipment Integration Hub in Spanish without losing the established English workflow. French is also supported so the workspace stays consistent with the existing Ruby Tiger language selector. The language choice changes presentation only; tenant/facility scope, profile identifiers, revision numbers, JSON keys, API paths, mapping values, sample payloads, canonical equipment response codes, permissions and clinical release rules are unchanged.

- Added a typed English/Spanish/French SEIH dictionary (`apps/sterile-processing/src/seih-text.ts`), with compile-time parity across locales, shared navigation, headings, field labels, actions, instructional/simulation text, status notices, diagnostic categories, table/chart labels and accessible chart descriptions.
- Notices store a semantic key and interpolation values rather than a rendered sentence. Switching language after validation, profile actions or replay re-renders existing notices without clearing the form, telemetry, selections, or persisted profile.
- Known synthetic cycle phases and diagnostic categories are localized in the view; unknown vendor phase values remain literal. Sample readings retain one decimal digit using the selected locale. Pressure/temperature units and UTC timestamps remain explicit. The demonstration profile ID `Example steam sterilizer` is deliberately unchanged for compatibility with existing saved revisions. Technical OpenAPI warnings retain their original diagnostic detail under a localized disclosure; imported vendor field names and specimen JSON remain literal.
- Invalid JSON, invalid endpoint, mapping, profile and sample errors use safe, localized categories rather than rendering raw parser exceptions (which can include pasted input). Known registry API errors are localized; unknown codes fall back to a safe generic message. No validation logic or connector policy was altered.
- The simulation-only warning continues to state that the preview is not connected to a machine, does not constitute clinical validation and cannot authorize release. The existing disabled diagnostics and role-based controls are retained.

### Acceptance evidence

| Gate | Result |
| --- | --- |
| TypeScript web check and Vite 7.3.6 production bundle, with React 19.3.0 | Pass |
| Existing domain/service regression | 449/449 pass |
| Web regression (97 prior + 4 new localization tests) | 101/101 pass |
| Combined automated regression | 550/550 pass |
| Chromium English reviewer/auditor/operator rehearsal | Pass |
| Chromium Spanish reviewer/auditor/operator rehearsal | Pass |
| Switch Spanish → French → Spanish after replay, preserve 6/6 samples and completion notice | Pass |
| Spanish malformed JSON feedback, saved profile/binding, disabled diagnostic, no external browser or connector network | Pass |

The four new localization tests establish semantic notice re-rendering, translation of known codes, literal vendor values, safe handling of unknown/prototype-like codes, parser-error redaction, unchanged profile identity and measurement precision. Chromium tests run the real built web application with a disposable local database and fictional equipment, exercising the existing HTTP permission and CSRF checks. No real clinical data, credentials or equipment were contacted. No new production deployment or licensing enforcement was enabled.

The existing `pnpm sterile:rehearse-demo` command defaults to English; set `TIGER_REHEARSAL_LANGUAGE=es` to run the full Spanish scenario. Playwright/Chromium remain optional development dependencies supplied via the existing environment variables when installed separately. Exact direct frontend dependencies were used; full-workspace frozen-lockfile resolution and target-environment verification remain outstanding. The existing Vite large-chunk warning remains non-blocking.

For a Spanish-language local demonstration, see [DEMO-ES.md](DEMO-ES.md). This guide covers the established fictional workflows and SEIH simulation, not an actual hospital production deployment. The next development gate is a cohesive, repeatable fictional hospital dataset, then the presentation sequence, distribution package and human-led acceptance. French in-workspace locale switching was tested, but not a dedicated full French customer rehearsal.
