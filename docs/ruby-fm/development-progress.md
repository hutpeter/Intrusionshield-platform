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
