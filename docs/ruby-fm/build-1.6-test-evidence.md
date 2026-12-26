# Build 1.6 verification evidence

26 December 2026. Node.js v24.24.0; local synthetic data.

## Verification

Run `npm test` and `node --check demo/public/app.js` from packages/fm-domain. Baseline 1.5: 29 tests pass. Build 1.6: 35 tests pass, zero failing or skipped; 5 new domain tests in `test/commercial.test.ts`, 1 new HTTP/VM test in `test/demo.test.ts`. Existing tests retained. The HTTP test verifies new navigation view HTML via render functions, commercial actions through actual local HTTP, escaped provider text, receipt details, CSV and role/tenant isolation; no browser click-through.

| Scenario | Observed result |
|---|---|
| Site-local contract date | At 03:00 UTC Dec 26 (Toronto Dec 25), contract ending Dec 25 is active until local midnight. Invalid dates/terms and supplier-only vendor rejected. |
| Contractor SLA and internal ownership | Referral has response due 03:15 UTC, resolution due 04:00 UTC; response at +16 min and completion +61 min indicate breaches. Internal deadline/assignee unchanged. Closure rejects open referral; contractor service completion does not change work status. |
| Independent approval / eligibility | Creator and dispatcher approval denied; different supervisor accepts, duplicate external order ref rejected. Reject/cancel supported before order only. Out-of-site/tenant and wrong roles denied. |
| Receipt bounds | Request 5 units, receive 2 then 3 against distinct delivery refs; balance 5, status RECEIVED, 2 immutable receipts linked to 2 stock movements. Duplicate/stale/over receipts rejected. Actual work cost report does not include estimates. |
| Injected delivery write failure | Abort INSERT on fm_purchase_receipts after movement and stock update; observed zero stock count, initial version, zero received, zero movements/receipts and no receipt audit. Remove trigger, retry: 2 stock units, exactly one linked movement and receipt. Separate connection with stale expected versions rejects retry; reopen persists. |
| Upgrade with existing Build 1.5 database | Before and after: 12 locations, 9 assets, 10 work orders, 6 stock records with exactly matching UUIDs/quantities, 71 audit events. New vendors/contracts/engagements/purchases lists empty; no reseed. |
| HTTP workflow | 12 purchased units, 5 then 7 received, duplicate delivery denied, full receipt visible; completed contractor referral and new referral; 3 new HTML pages, escaped user input, scoped CSV, cross-tenant and technician denial. |

## Boundaries

Purchase receipt fault test is a correctness/recovery verification of newly developed functionality, not a measured failed baseline or evidence by itself of scientific/technological uncertainty. Standard transactional controls; no claim of tax eligibility. No production SQL Server, remote CI, distributed receipt concurrency, real authentication, Windows, visual browser or Azure deployment verification. No real vendors contacted or orders sent.
