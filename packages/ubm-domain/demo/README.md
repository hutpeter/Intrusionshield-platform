# Ruby UBM local demo — U3a

From the repository root (Node.js 24):
```sh
node packages/ubm-domain/demo/server.ts
```
Open http://127.0.0.1:4480 in a browser. To change the port, set UBM_PORT. The server binds to loopback only. Do not expose it through a proxy or use customer data.

The synthetic baseline includes 500 electricity accounts, 125 facilities, 30,000 monthly invoices and one intentionally flagged missing-evidence invoice. December 2025 invoices are left in review, as is the extra example. The approved totals are not the full U2b reconciliation until all clean invoices are approved.

- Overview and analytics: approved totals separately by currency, billing-start-month breakdown.
- Accounts: search, paging, create account (USD/CAD/EUR, two decimal minor units).
- Bills: search, paging, review/approved and exception filters, approval enforced by existing ledger.
- Historical import: download template, editable column mappings, dry-run preview (first 100 rows shown), counts and explicit partial commit. Records enter review. Source references are synthetic/unverified; no actual document retention.
- Exports: generic approved invoice CSV with formula-injection protection, draft target setting, simulated acknowledgement; not a Munis or INFOR integration.
- Provider profiles: draft metadata only; no secrets, network calls or live providers.

All changes are in-memory and reset when the process restarts. Production identity, entitlement, persistence, review correction, audit, evidence handling, and real integration are pending. The single-session demo uses the existing UBM TypeScript domain and dependency-free HTML/CSS/JavaScript; the eventual integrated portal remains React/TypeScript/Vite as specified.

Run automated acceptance tests:
```sh
node --test packages/ubm-domain/test/*.test.ts
```

## U3b — original invoice review
Install Poppler tools (`pdfinfo`, `pdftotext`, `pdftoppm`) and English Tesseract OCR on the demo host; each command must be on PATH. The PDF screen accepts synthetic PDFs up to 8 MB and 10 pages, at most 20 per session, uses SHA-256 deduplication and retains exact original bytes in a private temporary directory until server close. A crash may leave temporary synthetic files, so never upload customer data. Digital text extraction and raster/OCR fallback propose only explicit known labels; conflicting values are omitted and non-minor-unit monetary labels require manual entry. Review the page image and candidates, verify every field, then stage the bill. A separate approval uses ledger validation. Review records support corrections with a reason and stale-version guard; audited before/after values are session-only. Approved bills cannot be corrected through this path. This is not a hardened document parsing sandbox, malware scanner, source authenticity check, or production audit ledger.

A draft SQL Server schema is under `../database`; it has not been run or connected to the demo.

The ERP screen prepares an immutable approved-bill CSV snapshot, with SHA-256, row count, totals by currency, and an idempotent batch ID. Download is tied to that batch; acknowledgement is explicitly a simulation matched to its checksum. It is not vendor-format-certified and does not execute payments. A manual EMS comparison is available from approved bill details; matching exclusive dates and unit are checked, and the operator must confirm matching meter boundaries and interval coverage. No live EMS telemetry is used.

## U3c — controlled historical-import rollback (session only)
Committed CSV batches retain original input SHA-256, creation time, accepted/rejected/flagged counts, accepted totals by currency, and rejected row diagnostics (downloadable CSV). The import view exposes a rollback only for unchanged review records. Operator must provide a reason and explicit confirmation; the ledger validates every immutable original record before touching any index. Approved, edited, superseded, foreign-tenant or missing records block the entire operation. Rollback releases duplicate and overlap indexes for the removed records so an intentionally corrected source can be reimported; prior batch metadata, source hash, rejected diagnostics and before/after audit snapshots remain in session. Seed records and PDF evidence imports are not rollback targets. Account creation and provider draft events now appear in Activity History. This is not durable storage, authenticated authorization or a production financial reversal. No actual CSV source bytes are retained after commit.
