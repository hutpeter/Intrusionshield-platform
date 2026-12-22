# Enterprise privacy analytics and reporting
Checkpoint 8 | Ruby Enterprise Privacy & Incident Management | 2026-12-22

## Access and scope

The service uses the existing tenant-scoped repository. It requires list plus analytics, work-queue or breach-register permission at tenant scope, then both read and the relevant report permission on every case. No caller-supplied tenant, identity or organization scope is accepted. Assignment filtering uses the authenticated identity as case owner or investigator. Organizational hierarchy/department reporting is a future shared directory integration, not an inferred assignment.

Authorized rows are projected into report fields only. Executive aggregates include no incident titles, case IDs, evidence, root cause narratives, personal identities or task contents. Register and queue rows expose only case ID/version, title, category, classification, current severity/stage/risk/decision, reported date, affected count, current review/root cause category, obligation/task counts, priority reasons and nearest fixed deadline. Titles are still potentially sensitive and restricted by case permission. No CSV or public report sharing endpoint is included.

The service scans in 100-record native repository pages, checks scope/duplicate IDs, validates authorized records against the integrity chain and fails over 5,000 scanned tenant records instead of quietly returning incomplete totals. No global list query. Scan limit is intentionally conservative; production-scale SQL indexed summary projections or a tenant-isolated warehouse with explicit ABAC visibility are needed. Reports are computed on current case state, not a frozen transactional historical snapshot. Concurrent mutations can affect page-to-page results; offset pages are display-only and not certified exports.

## Definitions

| Metric | Definition |
|---|---|
| Reported cohort | Case reportedAt >= from and < to, UTC, optional bounds; no filtering by occurrence or closure date |
| Open/closed | Current case stage, not historic status at cohort end |
| Confirmed breaches | Current breach classification CONFIRMED, regardless of human reportability/risk determination |
| Current risk/determination | Latest assessment in current review cycle; unassessed or undetermined remains separate |
| Affected sum | Sum of known reported affected-person counts across confirmed cases; unknown counts excluded and separately counted; individuals may overlap across incidents |
| Deadline states | Every obligation, including prior review cycles, classified using the same server clock per report |
| Managed notice decision | Required if any NOTICE/managed obligation approved or done; pending if none required and any pending; not required if all explicitly managed obligations are not required; not evaluated if none exist. This is an operational notice decision, not a jurisdictional legal ruling or a claim that no laws apply. |
| Notice performance | Managed notice obligations only; completed on-time/late/unknown timing based on actual recorded completion, with pending decision, approved open and not required separate. Untyped legacy manual obligations are not inferred as notices. |
| Root cause | Current review-cycle controlled category; absent classification is UNKNOWN, not an implicit assignment of textual root cause |
| Response performance | Mean hours from reportedAt to first recorded TRIAGE transition, first CONTAINMENT transition (start, not completion), and latest recorded CLOSED transition for currently closed cases. Each measure returns its own sample count and null if no samples. |
| Monthly trend | Counts by UTC reported month of current selected cohort; zero months without cases omitted |
| Corrective tasks | Existing open/completed task counts, including prior cycles; no SLA or completion-time inference |

Root cause categories: HUMAN_ERROR, PROCESS_FAILURE, TECHNICAL_FAILURE, THIRD_PARTY, MALICIOUS_ACTIVITY, PHYSICAL_LOSS, OTHER, UNKNOWN. Classification requires root-cause permission, a rationale and investigation through lessons stage. Each revision records actor/time/cycle; reassessment leaves old classifications intact and new review unclassified until explicitly categorized.

Work queue includes open cases and unresolved deadline work; urgency ordering is overdue, due soon, missing clock, qualitative timing, pending determination, pending notice, high severity, triage required, open tasks, active investigation. Then nearest explicit deadline, descending severity, report date and case ID. Multiple reasons can apply. Confirmed breach register sorts reported date descending then ID. Queue/register offset pages 1–100 rows, explicit total and nextOffset.

## REST endpoints

All endpoints relative to /api/v1/privacy/incidents. Authenticated no-store responses, exact query/body schema.

- GET /analytics — aggregates; optional from/to (timestamps with timezone), category, severity, stage, mine=true|false.
- GET /work-queue — same filters plus offset=0 and limit=50 (max 100).
- GET /breach-register — same filters/page; CONFIRMED cases only.
- POST /:id/root-cause — category, reason; strong If-Match version and independent root-cause action permission.

Production permissions must be registered in Ruby administration and composed with RBAC/ABAC. No automated legal determinations. Report JSON is for authorized operational use; document/CSV/PDF export, accessibility/visual browser qualification, localization and signed regulatory report generation remain to be implemented.

## Workbench demonstration and validation

Run `node --experimental-transform-types packages/core/demo/privacy-incidents/server.mjs` and open `http://127.0.0.1:4318` on the same machine. The synthetic overview, work queue and breach register use the service analytics APIs. Seven seeded cases include confirmed/non-required, unknown counts, overdue work, tasks, categories and completed cases. Date filters convert inclusive UTC calendar dates to a half-open timestamp interval; drill-down opens the existing case workbench. No external sends, real records or persistence in demo.

Eight additional acceptance tests cover foreign/read/report permission filtering, minimized projection, confirmed versus suspected, zero/unknown counts, deterministic pagination, cohort/assignment filters, urgency, notice timing, structured root cause and response metrics, bounded paging/corrupt scope and HTTP validation. 54 total privacy tests plus expanded HTTP smoke pass. Browser binary is missing locally; JavaScript syntax and HTTP routes were verified, but visual interaction was not. Live SQL integration, enterprise read models, DMS/identity/compliance integration, approved regulatory content and production release gates remain outstanding.
