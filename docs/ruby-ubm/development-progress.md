# Ruby Utility Bill Management — development register
2026-12-19 | MVP | feature/ruby-ubm
Authorization: user approved starting MVP following detailed system design v0.1.
Baseline: separate branch from main; no CRM or Tiger changes.
Workspace uses packages/*; existing core uses mssql. Specific EMS/telemetry service and shared document/identity integration contracts have not yet been verified.
## U0/U1 — foundation
- Workspace package (08a93c4); in-memory utility accounts and bill ledger (15456da); six tests authored (88d9d0e).
- Tenant-scoped account and invoice uniqueness, integer-minor-unit money, account units/currency, strict dates, half-open billing periods, overlap and totals validation, evidence reference, approval gating and replacement-aware approved totals.
- This is not a durable accounting system. Source document references are not validated against actual storage; credit-note, same-invoice revisions, exception resolution, actor audit, concurrent updates, currency exponent validation and unit conversions require explicit implementation. No actual document ingestion, ERP or SQL connection.
- MVP objective: 500 synthetic accounts and up to 30,000 historical records, CSV import preview/commit, representative PDF extraction with review, audit exceptions, reports, simulated ERP export, runnable demo. Verify Miami RFQ and addenda before claiming compliance; no eligibility assurance.
- Next: historical import mapping and bounded batch validation, index-based scalability, persistence schema, source document handling, demo portal. CI status pending until logs verified.

## U2a — historical CSV imports
- U1 CI run 50534590998 verified from job logs: six passed, zero failed.
- Added bounded CSV parsing, configurable field mapping, isolated dry-run preview, per-row validation and explicit partial commit into review; stable invoice identifiers and repeat-import detection (8fcec6b).
- Added four CSV import tests (1d52c55); ten tests authored overall. Latest execution not yet verified. Preview currently uses an in-memory shadow ledger and scans records; 30,000-row performance has not been established. Original evidence storage, persistent import batches, rollback, Excel support and actor audit remain pending.
- Next: optimize account and period indexes; synthetic dataset and volume test; SQL persistence and dashboard. Maintain Word decision/progress record alongside this register.

## U2b — historical import scale
- Verified U2a CI logs: 10 passed, zero failed, run 50534875207.
- Indexed account uniqueness, account-scoped bill lookup and supersession (5a21d34); no longer scans whole tenant for each overlap check.
- Deterministic synthetic portfolio generator (b6d0519) covers 500 electricity accounts, 125 facilities and 60 months, producing 30,000 invoice rows with synthetic evidence identifiers. Volume test (5c77a88) exercises preview, commit, approvals, exact total reconciliation and tenant isolation. Eleven tests authored; volume result pending verification. No real customer data or documents.
- Next: inspect volume CI, correct revision semantics if needed, SQL schema and persistence, import batch audit/rollback, dashboard. In-memory performance does not establish database or production capacity.

## U2b — verified end-of-day pause (2026-12-19)
- GitHub Actions run 50546031533 completed successfully: 11 tests, 11 passed, zero failures. Job logs confirm 500 synthetic utility accounts, 30,000 historical invoices, preview 552 ms, commit 506 ms, approval processing 97 ms, and exact approved total USD 8,996,400. These are in-memory CI measurements, not production/database benchmarks.
- User approved stopping at this stable checkpoint. No further implementation authorized for today; preserve branch and test evidence.
- Restart priority: runnable interactive UBM front end, executive dashboard, account and bill management, historical import wizard, exceptions/review, analytics, ERP and provider configuration. Connect to tested in-memory logic for demonstration first; persistent SQL, real document ingestion, live integrations, identity and production acceptance remain pending. No changes to CRM or Tiger.

## U3a — runnable frontend baseline (2026-12-21)
- Resumed with user authorization on feature/ruby-ubm. Local-only, dependency-free HTML/CSS/JavaScript frontend served by Node 24; uses existing TypeScript ledger and CSV implementation. This avoids changes to the main shared portal; React/Vite integration remains planned.
- Eight views: executive dashboard, accounts, bills, historical CSV import with editable mapping and explicit preview/commit, review/exceptions, analytics, generic ERP CSV and simulated acknowledgement, provider draft profiles. Demo seeds 500 accounts, 125 facilities, 30,000 historical invoices plus one missing-evidence example; 500 clean December 2025 invoices left in review. No persistent storage or live integration.
- Start from repository root: `node packages/ubm-domain/demo/server.ts`; open http://127.0.0.1:4480. Synthetic data only; loopback bind; reset on restart. No production authorization.
- Local Node 24.24.0 regression and HTTP acceptance run: 12 passed, zero failed; full-scale reconciliation USD 8,996,400 (1,129 ms preview, 888 ms commit, 155 ms approval; in-memory only). JS syntax check passed. Chromium end-to-end test attempted but local executable missing; visual/responsive browser acceptance remains pending. GitHub CI not yet verified for this increment.
- Code checkpoint e13ca251cf946d97dac59b174a937037843d96bc. Next: browser verification, evidence upload and extraction, durable SQL schema, workflow/exception correction, audit trail, import batch rollback and true ERP/EMS integration. No changes to CRM or Tiger.

## U3b — PDF evidence, correction, export and reconciliation (2026-12-21)
- Commercial decision: user reported Miami Beach RFQ 2027-012-WG requires three references of similar sites; user classified opportunity NO BID. Continue Ruby UBM as a standalone licensable product and EMS extension; maintain general UBM procurement watch. No qualification or tender response is claimed.
- Local synthetic-only evidence workflow: bounded PDF upload (8 MB, 10 pages, 20 documents per session), SHA-256 exact-byte duplicate detection, private temporary original-file retention, page PNG preview, Poppler text extraction and English Tesseract OCR fallback. Explicit known-label candidates carry page, extraction method and source line; no guessed monetary decimal conversions or automatic approval. Side-by-side original page and editable extracted values; human confirmation required before staging.
- Review correction preserves account/invoice identity, checks stale snapshot and reason, revalidates values via domain logic, blocks approved-bill edits, records before/after session audit events. Audit actor is a local unverified operator; no durable audit or live identity.
- Approved-only immutable generic CSV export batches include SHA-256, row count, currency totals and idempotent batch preparation; simulated acknowledgement checks batch checksum. Manual EMS comparison checks dates/units and requires scope/coverage confirmation; no live ERP or telemetry.
- Draft SQL schema (packages/ubm-domain/database/001_ubm_schema.draft.sql) proposes tenant-composite keys and evidence/provenance, import, ledger/revision, audit and export entities; exact minor units with exponent. SQL Server not available; migration not run or wired into demo. Confirm core contracts and monetary design before applying.
- Local Node 24: 14 tests passed, 0 failed, 0 skipped. Digital-PDF test covers original bytes, hash/duplicate, page PNG, staged workflow, unresolved exception block, correction/version check and approved-bill immutability; regression included export checksum/idempotency and manual EMS comparison. 30,000 synthetic bills reconciled USD 8,996,400; preview 1,349 ms, commit 964 ms, approval 197 ms (in-memory). Separate synthetic image-only PDF OCR exercise extracted 12 fields; invoice number had O/0 confusion (11 of 12 exact); human review is essential. JavaScript syntax checks passed. Browser visual acceptance still blocked by missing Chromium binary; latest GitHub CI not verified.
- Code checkpoint 08148c83209a7c3eebb7efbe6ff296586d201e83. Next: verify browser UI, establish isolated SQL Server migration and repository adapter, test restore and rollback, durable audit and identity, improve provider mapping/normalization with representative fixtures, actual authorized ERP and EMS contracts. No CRM, Tiger or shared main changes.


## U3c — guarded historical import rollback (2026-12-21)
- Resume from U3b on feature/ruby-ubm; Miami remains NO BID. Committed CSV batches now retain source SHA-256, currency totals, counts, rejected-row diagnostics CSV and creation/rollback metadata. Import UI offers reasoned, explicit rollback only for unchanged review invoices. All-or-nothing ledger validation prevents removing approved, corrected, superseded, missing or cross-tenant records. Removes duplicate and overlap indexes for intentional reimport; batch and before/after audit remain in session. Account and provider creation audited.
- Local Node 24.24.0: 17 tests passed, 0 failed, 0 skipped (including original regressions and three new rollback tests). 500 accounts, 30,000 synthetic bills, USD 8,996,400 approved total; preview 1,453 ms, commit 1,207 ms, approval 422 ms. JS syntax check passed. Browser executable still missing; SQL Server unavailable. SQL rollback transaction acceptance design added; no production migration, durable audit or live integration. No CRM/Tiger/shared-main changes.
- Next: SQL adapter and migration against isolated SQL Server, tenant and concurrent rollback/approval integration tests, browser visual acceptance, provider profiles, authorized ERP and EMS integration. Session demo remains synthetic-only.

- Verified GitHub Actions run 50819100285 for code checkpoint 37cbf2156e8a148ebdc8c5ad81a5df2bac722bd9: 17 tests discovered; 16 passed, 0 failed, 1 PDF ingestion integration test skipped on runner. All rollback tests passed. Local 17/17 including PDF. CI in-memory benchmark: 653 ms preview, 602 ms commit, 116 ms approval; USD 8,996,400 reconciled.
