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
