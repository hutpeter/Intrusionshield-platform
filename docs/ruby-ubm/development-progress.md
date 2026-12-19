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
