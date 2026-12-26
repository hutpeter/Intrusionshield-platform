# Build 1.7 verification evidence

26 December 2026. Node.js 24.24.0. Synthetic data. Verified branch parent Build 1.6 commit aa64162111841de3e6464403020ab4b857330572.

Run npm test from packages/fm-domain; node --check demo/public/app.js. Baseline suite retained (35); Build 1.7 result 42 passing, zero failing/skipped. Six new cases in test/business-calendar.test.ts and one HTTP/VM case in test/demo.test.ts.

| Scenario | Observed |
|---|---|
| Weekend and excluded dates | Toronto Friday 2026-12-25 16:30 local + 90 business minutes, Monday excluded: Tuesday 2026-12-29 10:00 local (15:00 UTC). End boundary and fractional starting second validated. |
| Spring and fall clock change | Toronto 2026-03-08 01:00 local + 120 open minutes ends 04:00 local; nonexistent hour contributes zero. On 2026-11-01, 01:15–01:45 window occurs twice; +45 actual open minutes from first opening ends at second 01:30 (06:30 UTC). Lord Howe 30-minute transition and Kathmandu fractional offset also passed. |
| Independent calculation | Optimized offset-segment algorithm matched independent minute-walk oracle across four spring/fall, Lord Howe and holiday cases. Finite test cases, not proof for all IANA transitions. Six-hour segments locate offset changes by bisection when endpoint offsets differ; assume no multiple compensating offset changes within one six-hour segment. Five-year search horizon. |
| Version pinning | Calendar v1 excludes Monday; v2 includes Monday. Old SLA policy continues using v1 until new policy created. Existing due unchanged. Elapsed 24/7 fallback unchanged. Contract referral pins contract calendar. |
| Contractor compliance | Missing/expired/revoked required evidence prevents new referral; local midnight expiry, distinct renewal reference and audit evidence; prior engagement deadline unchanged. |
| Auth integration seam | Verified host stub identity/tenant over spoofed body claims; no session/entitlement/permission, inactive membership, invalid identity, out-of-site and host outage deny. Scope narrowed and frozen. No live Core adapter exercised. |
| HTTP/VM | Three updated screens rendered, versioned calendar and policy, pinned deadline, revoke and renew, blocked/allowed referral, credentials and work-cost CSV, unauthorized and separate tenant denial. |
| Actual Build 1.6 upgrade | Seeded original Build 1.6; reopened with 1.7. Exact prior rows incl. all deadlines, UUIDs, quantities, 12 locations, 9 assets, 10 orders, 6 stock, 3 vendors, 2 contracts, 1 engagement, 1 purchase, 78 audit events. New calendar table empty, no credentials or policies seeded; old clocks elapsed. |

Baseline had no business-hours or contractor compliance capability. Independent calculation verifies new functionality, not measured failed baseline or determination of qualifying technological uncertainty, advancement or eligibility. No real hours/costs inferred. No browser, remote CI, SQL Server, Maximo, real authentication, live Azure or UAT verification.
