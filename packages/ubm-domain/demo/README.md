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
