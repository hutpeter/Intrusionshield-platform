# Ruby Facilities Management System — development record

**2026-12-26 | Build 1.1 initial foundation | feature/ruby-facilities-management**

## Requirements baseline

Standalone, licensable and multi-tenant Ruby FMS; shared facility, asset and work capabilities for other Ruby products. CMMS-first operational MVP. Word design: Ruby_Facilities_Management_Requirements_and_Design_v0.1.docx (separate user Library deliverable). Source references:
- S1: PGCPS DBS27-013 (2026) — https://epi2.pgcps.org/contentassets/3fb1e341ac9f45cd8056a7a93422c495/rfp-dbs27-013-facilities-maintenance-cmms-solicitation.pdf
- S2: West Mercia CAFM 11526 — https://www.find-tender.service.gov.uk/Notice/028711-2024
- S3: HIAL HIA-1814 — https://www.find-tender.service.gov.uk/Notice/068854-2025
- S4: NZ MPI AFMIS C0039378 — https://www.gets.govt.nz/MPI/ExternalTenderDetails.htm?id=35543974
- S5: Durham Asset and Space Management — https://www.durhamnc.gov/DocumentCenter/View/12638/Asset-and-Space-Management-Software
- S6: Correctional Service Canada CD 320 — https://www.canada.ca/en/correctional-service/corporate/acts-regulations-policy/commissioners-directives/320.html
- S7 ISO 41001 overview and S8 WCAG 2.2 target — https://www.iso.org/standard/68021.html ; https://www.w3.org/TR/WCAG22/

## Implementation checkpoint

Verified main baseline dcb98e3a475bf54a67b6be2b41c0f0ee977488ff. Checked for facility/asset branch and default branch code matches; no corresponding implementation found in those searches. This does not establish that no other product has reusable asset concepts. New isolated feature branch and package. Preserve Ruby shared identity, licensing, authorization, audit, workflow and production React/Express + SQL Server architecture. Local SQLite is a demonstration adapter; no platform database decision or migration. No modification to main, EDMQ or other branches.

- FM-01/02/03 partial: tenant key, site context, location hierarchy, asset registration/tag lookup, technical metadata and basic condition. No asset edit, retire, full list/import or parent asset.
- FM-04 partial: requests, own-status tracking, dispatcher rejection or transactional conversion to one work order. UUID identifiers rather than user-facing sequence numbers.
- FM-05 partial: role/scoped assignment via injected directory verification, assigned technician start/hold/resume/complete, supervisor return/close/reopen, cancellation. All closure requires different completion and review actor; optimistic version and reason. Actual core identity and directory not connected.
- FM-06 partial: manual priority and explicit future UTC deadline; scoped open/overdue/closed summary. No SLA policy version, response clock, pause policy or calendar computation.
- FM-10 partial: transactional audit, protected against ordinary update/delete, scoped summary. No complete reports or export.
- FM-07/08/09/11 pending: recurring PM, inspections, responsive workbench, labor/cost, attachments, import/export.
- FM-12 future: contractor/stock, booking, condition/capital, Maximo then SAP EAM, ERP/SCADA/EDMQ adapters. No live external integration.

## Verification

2026-12-26: Node v24.24.0 native local test run, 9 passed, 0 failures, 0 skips. Includes hierarchy and duplicate tags, tenant/site isolation and distinct tenant tags, request owner scope, assignment/rejection, invalid transitions, independent reviewer, stale version and no-write denial, asset location integrity, invalid due, unknown assignee and fail-closed directory, reopen/persistence, scoped overdue totals and immutability triggers. Test fixtures are synthetic. No TypeScript compiler build, actual user login, browser/HTTP acceptance, production database, performance, CI or client acceptance claimed.

## Recovery / next step

1. Extend the SQL-local prototype via versioned PM plans, idempotent occurrences, checklists and inspection follow-up; add tests and plan/calendar semantics.
2. Add responsive operational GUI and HTTP service using trusted session-derived context; verify browser and role workflows. Build 1 includes asset update/list/import, work logs, costs, SLA, reports and exports; do not describe current slice as finished MVP.
3. Audit shared Ruby core and EAM contracts for reuse before production migration. Mandatory Admin/Onboarding and Customer Service gates, CI/CD, deployment/security and acceptance remain outstanding. 

## 2026-12-26 | Build 1.2–1.3 operational demonstration

Continued from feature branch foundation, without altering main or the previously delivered Word design. Product architecture remains Ruby shared services / React / SQL Server; the package is a reversible standalone Node 24 + SQLite demonstration adapter to accelerate GUI and workflow review.

| Requirement | Demonstration implementation | Outstanding |
|---|---|---|
| FM-01 | Tenant/site trusted context, server session persona, separately seeded tenant, deny cross-tenant reads | Actual Ruby identity, onboarding, entitlement/RBAC enforcement and real per-user site assignment |
| FM-02/03 | Site/building/floor/space, asset register, details/history, condition and versioned retirement/update | Full enterprise asset hierarchy, lifecycle/capital planning, document evidence |
| FM-04/05 | Request queue, triage or reject, linked work, technician assignment and start/hold/resume/complete, supervisor review/return/close/reopen; persisted audit | Real user directory, notifications, full assignment/reassignment, secure attachments, sequence numbering |
| FM-06 | Versioned site/priority elapsed response/resolution, fixed assignment deadline snapshot and reason for override | Calendar/business hours, paused clocks, escalation and notification engine |
| FM-07 | Versioned daily/weekly/monthly/annual plans; site local date and DST; idempotent bounded manual generation; calendar | Background scheduling, route scheduling, exception/holiday policies |
| FM-08/09 | Responsive inspection/work screens; required checklist results; immutable evidence and linked corrective request; reset on return/reopen; immutable labor/material/other cost entries | Real mobile/offline, attachments/photo evidence, electronic signature, financial reconciliation |
| FM-10 | Operational dashboard, actual status/priority/SLA/PM/cost totals and CSV exports; scoped audit | BI, actual SQL pagination, retention, formal audit controls and accessibility validation |
| FM-11 | Strict CSV header parsing, preview row issues, digest-pinned atomic import, replay receipt, formula-neutralized export | Enterprise mapping, bulk jobs and size limits improvement, migration reconciliation |
| FM-12 | Integration boundary remains planned; no Maximo, SAP, SCADA, EDMQ or ERP adapter implemented | Production integration contracts and tests |

### Verification
Node v24.24.0; 17 automated tests passed, zero failures/skips. Includes nine initial domain regressions, seven maintenance/domain tests and one HTTP end-to-end test. Tests cover PM month-end/leap-year/DST recurrence, prospective plan versioning, duplicate prevention, inspection completeness and failed-item linkage, SLA policies/deadlines, work costs, CSV preview/atomicity/replay, retirement guards, cross-tenant and persona isolation, request-to-close, HTML template rendering across all 12 screens, HTML escaping and cross-origin mutation denial. JavaScript syntax checked. Local HTTP service startup and synthetic seed verified. No browser engine available for a visual or click-through test; GUI markup tested via VM and workflow through HTTP. No real-user UAT, TypeScript compiler build, CI, production deployment or Windows launcher execution claimed.

### Next checkpoint
Review the runnable GUI and demonstration with the owner. Correct visual/usability gaps; migrate the validated use cases to shared Ruby services, authenticated React and SQL Server. Before production, complete Admin/Onboarding and Customer Service mandatory gates, real authorization and tenant scope, secure documents, accessibility, migrations, integration and cloud release safeguards.

## 2026-12-26 | Build 1.4 automatic maintenance and evidence

Owner requested continuous Word documentation and continuation. Preserve the approved requirements/design as the baseline; maintain a separate living Word development record (Ruby_Facilities_Management_Development_Record.docx) in Library. Extend the local demonstration rather than introduce unverified production infrastructure or modify shared services.

### Implementation

- **FM-07 automatic generation:** add `pm_schedules` and append-only `pm_schedule_runs`. Admin/supervisor enables per-plan scheduling with immutable first date, 0–90 calendar-day lookahead, pause/resume and versioned configuration. Stored processed-through cursor; one window of up to 367 calendar days per plan per tick. Local service ticks every minute under synthetic `fm-scheduler` actor with explicitly enumerated demo tenants; manual run-now available to supervisors/admins. Failure leaves cursor unchanged, records error and retries after five minutes. Generation is transactionally duplicate-safe; if interrupted between generation and cursor commit, replay finds existing occurrences. Prospective plan revision rewinds the evaluated empty range if applicable; existing occurrences remain pinned. One-process scheduler only, not a distributed job lease.
- **FM-08/09 work evidence:** immutable `work_evidence` BLOB and metadata linked to tenant/work; assigned technician can attach only in progress against the latest version. Required description, PNG/JPEG/PDF allowlist, extension and basic signature checks (not full file parsing or malware scanning), strict base64, 1 MiB maximum, ten files per work order, no duplicate content hash within work. SHA-256 integrity check on download; authorized work access enforced for metadata and bytes. Forced attachment download as octet-stream, no inline display; auditable upload with actor and timestamp, files retained after closure/reopen. No production encryption, quarantine, retention policies or shared Ruby DMS yet.
- **Interface:** new PM Scheduler navigation screen with per-plan settings, cursor, run history, outcome and manual run; attach and download evidence within existing work detail.
- **Service:** GET/POST `/api/fm/v1/evidence`, `schedule` and `run-schedules` actions, scheduler/evidence read models. Additive SQLite DDL with no changes to other branches or production DB. Existing seed remains compatible.

### Verification

22 automated tests passed, 0 failures, 0 skips, Node v24.24.0. Previous 17 tests retained (expanded HTTP case covers 13 screens, upload/download equality, role denial, run-now/idempotency). Five additional tests cover scheduler pause/resume, restart cursor, site/tenant denial, replay, failure/5-minute retry, revision rewind, file gate and integrity/review retention, and actual background timer generating work without manual run. JavaScript syntax check passed. Browser click-through, Windows launcher execution, production authorization and malware scanning, real integrations, CI and user acceptance remain outstanding.

### Next checkpoint

Review the running workbench with the owner. Connect Ruby Identity/Entitlements, shared Document Management (scan/quarantine, encryption, retention, legal hold), and production scheduler with durable multi-instance leases and service-principal scoping. Extend contractor and spare-parts workflows after the core review; architect Maximo coexistence first, then SAP EAM and Ruby EMS/SCADA. Keep Admin/Onboarding and Customer Service gates mandatory before go-live.

## 2026-12-26 | Build 1.5 spare parts, work handoff and scheduler atomicity

Continued from verified Build 1.4 parent da4916220e2dd1872538e07928a0ab65f9c9cb84. Local prototype only; original requirements/design remains unchanged.

- **FM-09/12 spare-parts inventory:** site-specific SKU (uppercase canonical identity per tenant/site), description, unit, integer on-hand and reorder level; receipt with reference; low/out-of-stock read model; immutable receipt/issue/return movement rows, each with actor, date, balance and linked work/issue. Assigned technicians issue only to in-progress work at the same site; returns reference the original issue and are bounded by its unreturned quantity. Stock and work versions, balances and audit commit atomically. No automatic material cost, inventory valuation, purchasing, stock transfers, reservations or fractional quantities. Fresh synthetic estate has six stock records; additive schema on existing databases without reseeding.
- **FM-05 reassignment:** supervisor/dispatcher, assigned/on-hold status only, required reason, verified eligible technician within site and tenant, optimistic work version. Work status, deadline, completion history, checklist and evidence retained; old assignee loses access; new assignee can resume and return unused previously issued material. Does not change the PM plan assignee.
- **FM-07 scheduler hardening:** Baseline split generation and cursor/run history into separate transactions, leaving generated work after injected run-history failure. Concurrent same-file workers could hit SQLite lock errors. Begin immediate plus bounded busy timeout; current schedule/cursor reread under lock; generation savepoint within the outer transaction; successful occurrences, cursor, run record and audit commit together. Failure history and retry persist only after partial generation rolls back. Local competing connections serialized; production distributed lease, multi-host worker, failover and SQL Server parity not demonstrated.
- **GUI/API:** Spare Parts navigation and register, receipt, low stock, movement history and CSV exports, issue/return controls in work-detail and handoff action. Session-derived roles and tenant scope. Build 1.4 persistent schema is additively extended.
- **Verification:** Node 24.24.0; 29/29 automated tests, zero failed/skipped (22 prior, seven additional). Native JavaScript check passed. Expanded HTTP acceptance verifies 14 screens via rendered HTML, material flows, handoff, CSV and tenant isolation. Build 1.4 negative comparison: fault injection left 3 generated orders instead of 0; two-worker test failed with database locked. Build 1.5: both passed; injected failure rolls back all 3 generated orders, next retry creates exactly 3; two workers generate one 31-order window and one run history record with correct cursor. Mid-window authorization failure rolls back earlier generated records and preserves failure record. Stock over-issue, partial/over-return, isolated access, stale two-connection mutation, ledger immutability/reopen and reassigned owner access tested. Detailed reproduction: docs/ruby-fm/build-1.5-test-evidence.md.
- **Browser limitation:** local Chromium launcher exists but browser binary is missing; Playwright launch failed (exit 127), so no visual browser click-through, Windows launcher execution, real-user UAT, compiler build, remote CI or production deployment claimed.
- **Engineering evidence:** comparative experiment on atomic scheduler window recovery under failure and concurrency; actual baseline comparison and verification recorded in the linked test evidence.

Next: integrate shared authentication and entitlement contracts and production SQL Server transaction/lease design; contractor and procurement/stock controls, service escalation, Maximo coexistence contract, browser/user review and production acceptance gates. No unrelated Ruby products or main branch modifications.

## 2026-12-26 | Build 1.6 service providers, contracts and purchasing

Baseline verified: FMS branch Build 1.5 commit f3c10c1433baffb1afd835a76fcc06ec02c10ee2. Build 1.6 package version 0.6.0, local synthetic prototype.

- **FM-12 provider and contract register:** site-scoped contractor/supplier/both with contact, canonical code and audited active/inactive status. Immutable contract terms, inclusive site-local validity, scope, reference, elapsed response/resolution targets, expiry and renewal review. Existing orders/service can finish after a vendor becomes inactive; new commitments require eligibility. No vendor portal, automated notifications, amendment workflow, qualifications, attachments or invoice.
- **FM-05 / FM-06 contractor service:** a dispatcher/supervisor/admin can refer an assigned, in-progress or on-hold internal work order under one active same-site contract, with version, reason and timestamped external SLA snapshot. Internal technician assignment and due date unchanged. Internal managers record acknowledgment, completion or cancellation with notes; response/resolution breach reflects internal recording time. Active referral blocks work close/cancel. One referral per work order (including reopened work); no business-hours or paused SLA, actual contractor contact, independent contractor execution verification, or reassignment of referral.
- **FM-09 / FM-12 replenishment:** single site stock-item requisition; supplier eligibility, positive whole quantity, estimated minor-unit price in four supported two-decimal currency codes, safe integer total; separate independent supervisor/admin approval/rejection; external order reference recorded after approval, not sent. Cancellation only before ordering. Partial delivery, immutable receipt with unique uppercase delivery reference per request, stock and request version checks, bounded remaining quantity. Stock ledger movement, receipt, purchase quantity/status and audit commit in one write transaction; no cost posting, accounting valuation, invoicing, returns-to-vendor or ERP integration.
- **FM-10 UI/API:** add Service Providers, Service Contracts, Purchase Requests; provider configuration, contract register, service milestone actions, request/approval/order/receipt modal flows; purchase action from stock list, contractor referral from work detail. Management contract/purchase CSV. Requesters/technicians blocked from commercial read/write; auditors read only. Existing 14 HTML-rendered screens and new 3 screens tested.
- **Verification:** 35/35 native Node 24.24.0 tests (29 retained, six new), zero failed/skipped. Injection of receipt insertion failure after stock movement: stock count/version, receipt, purchase received quantity and audit remain unchanged; retry records one movement/receipt and two competing connections reject stale version. Actual fresh 1.5 seed reopened with 1.6: 12 locations, nine assets, 10 orders, six stock records with identical UUIDs and quantities, 71 audit events unchanged; four new commercial read models empty. Browser click-through, Windows launcher, production DB, authentication, CI and UAT not verified. Details: docs/ruby-fm/build-1.6-test-evidence.md.
- **Release decisions:** user requested one Azure pay-as-you-go environment until customers; no additional environments provisioned. Local synthetic role-switcher remains loopback-only and must not be deployed as public authenticated application. Use shared Ruby identity, licensing and SQL Server in production, tested build/deployment with backups and rollback; no live deployment yet. Existing Admin/Onboarding and Customer Service mandatory gates persist.

Next: production identity/entitlement and SQL Server adapters (including commercial transactions), Maximo interoperability design, business calendar SLA, contractor compliance, vendor returns/order cancellation and cost reconciliation. Build 1.6 implements routine commercial workflows and standard transactional controls; retain test evidence without presuming SR&ED eligibility.

## 2026-12-26 | Build 1.7 business-hours SLAs, credentials and platform access boundary

Verified Build 1.6 parent aa64162111841de3e6464403020ab4b857330572. Package 0.7.0; standalone local prototype.

- **FM-06:** versioned site business calendar (distinct weekdays, single same-day local window, up to 366 explicit excluded dates). Version pinned in new site/priority policy or contract; reactive deadlines from request creation, contractor deadlines from referral. Old policies/contracts elapsed, existing due snapshots unchanged. Actual elapsed time in open local wall-time windows; gap does not count, repeated working time counts twice, fractional offsets supported. Bounded five-year horizon; no holiday feed, overnight/split shifts or paused clocks. Calendar version and mapping immutable. Independent minute-walk oracle across four finite cases; offset-stable segment approximation and IANA runtime zones, not universal proof.
- **FM-12:** versioned vendor-specific contractor insurance and certification flags; immutable credential reference/issuer/validity, append-only revocation reason, site-local expiry status. New referral blocked if any required evidence kind missing, future, expired or revoked. Prior engagements retained; procurement unaffected; default not required. Record policy and valid credential IDs in referral audit. UI provider detail with expiry visibility and credential CSV; no live registry checks or document uploads.
- **FM-01/10:** trusted host boundary for verified session identity, capability/dependency entitlement, RBAC/ABAC decision and authorized site scope; registered capability injected; errors deny. Scoped frozen Context, no role or tenant from caller request. Mocked tests only, not connected to Core, authentication service or local demo. Reviewed Core project state, Identity AuthorizationService and Core SqlServerProvider. Actual wiring/SQL Server migration and Maximo coexistence plan in docs/ruby-fm/platform-integration-plan.md; no external API or DB operations.
- **GUI/exports:** SLA calendar configuration/history/policy selection, contract clock and compliance status, credential register/revoke/detail, credential CSV and work-cost CSV for reconciliation. Actual work costs separate from purchase estimates and stock quantities. New estate seeds one calendar, P3 policy, business contract and two credentials; old estates preserve prior records without reseeding.
- **Verification:** 42/42 native Node 24.24.0 tests, 35 retained and seven added, zero failing/skipped. JavaScript syntax pass. Independent minute-walk comparison (4 cases); weekend/holiday, DST gaps/folds, half-hour shift, fractional zone, boundary seconds; snapshot retention, scoped denial, expiry/revocation/renewal, referrals, host fail-closed and HTTP/VM. Actual upgrade from verified 1.6 seed: all prior read models equal; 12 locations, 9 assets, 10 orders, six stock records, three vendors, two contracts, one engagement, one purchase, 78 audit records; original UTC deadlines unchanged. New calendar and compliance records empty. See docs/ruby-fm/build-1.7-test-evidence.md.
- **Boundary:** no live SQL Server, Maximo, actual Ruby session integration, external credential verification, browser click-through, Windows launcher or Azure deployment. Single Azure pay-as-you-go environment remains owner decision; local demo loopback-only. Prior requirement design and mandatory onboarding/customer service production gates preserved.

Next: production Express/React/shared host bindings, transactional SQL Server FMS repositories and migration/recovery testing, Maximo read-only staging and identity mapping, financial reconciliation and browser/UAT.

## 2026-12-26 | Build 1.8 estate integration slice

Build 1.7 parent 032c57c69d3ed70e0c7d1ff1abfb258044e20f95 confirmed, baseline 42/42. Package 0.8.0. First bounded production-facing read-model slice only; local prototype GUI/workflows remain unchanged.

- Ruby host adapter consumes the actual Identity AuthorizationService request/decision shape plus injected verified session, entitlement/dependency and contextual site/role policy functions. Exact branch class tested with a synthetic repository; no live security services or capability registration.
- Isolated FMS SQL Server DDL and version receipt for location/asset read mirror and import receipt. Async parameterized repository, per-operation provider, tenant/site predicate, paged results, defensive scope check. Authenticated mountable HTTP read routes and reduced requester projection. No writes through HTTP.
- Operator-only one-time read-only SQLite estate export, hierarchy and field validation, canonical SHA-256 digest review, explicit target tenant, parent-first SQL inserts, per-tenant application lock, exact readback and transaction receipt. Exact replay verifies data; changed/nonempty target rejected. Fault tests use simulated SQL provider; real DDL not applied.
- Maximo-compatible normalized offline asset reconciliation preview scoped by server-owned source/org/site and identity mappings; matched/different/new candidate/conflict/invalid, row hash. No actual Maximo API or operation, persistent staging or outbound changes.
- 50/50 automated tests (42 retained + 8 additional), zero failed/skipped. Actual SQLite snapshot and loopback HTTP; SQL interactions, locks and commit/rollback modeled by fake provider. Exact Ruby AuthorizationService allowed/denied compatibility check. Native syntax checks pass. See build-1.8-test-evidence.md and estate-integration-runbook.md for limits, privileges, host composition and validation.
- No Azure deployment/provisioning, SQL engine validation, production credentials, full database migration, live host wiring, React integration, UAT or remote CI. Single environment and mandatory Ruby gates preserved. Evidence retained without presuming SR&ED eligibility.

Next Build 1.9: real host composition and capability registration in coordinated shared branch; disposable SQL Server integration tests and transactional operational schema/work slice; authenticated React. Maximo source adapter and persistent review queue after estate validation.
