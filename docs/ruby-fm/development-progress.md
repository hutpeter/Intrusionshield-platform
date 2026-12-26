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
