# Ruby Disability & Accommodation Management — development record

## 0.2.0 — 24 December 2026

Baseline: v0.1, commit 376104f4b6d9ee5d3fb208267ee319df9e8c01c2, dedicated isolated application on the Ruby repository feature branch.

### Completed
- Specialist directory within the tenant, case ownership and task assignment, with explicit unassigned option, assignment rationale and history. Second fictional specialist supports assignment handoffs.
- Server-computed work queue: overdue and upcoming review/task dates, unassigned intake, accommodation and return-to-work decisions, held cases. Filters for assigned-to-me, unassigned and work-item type. Calendar-day review horizon is seven days (UTC date basis).
- Case hold/resume with reason and actor. Holds block stage and approval decisions but do not pause task or review deadlines.
- Evidence-backed stage, accommodation and plan decisions: mandatory reason, actor, timestamp, subject and prior/new status. Restricted history is only visible to specialists. No automatic employment decision is made.
- Employee receipt acknowledgement on an approved arrangement or plan (not consent or agreement to employment terms). Only the employee whose case it is may acknowledge, once.
- Case correspondence shared with the employee or separately marked internal; employee replies remain employee-shared. No external notifications or email delivery.
- Audit extension: tenant-scoped case detail, list and queue read events; structural before/after metadata for writes while excluding decision reasons, correspondence and note content. Audit remains a local, mutable SQLite database and is not an immutable production audit system.
- Additive local migration for v0.1 case owner fields and audit columns, with regression test. Existing historical entries preserved; unknown legacy owners become unassigned rather than mapped across tenants.
- New HTTP routes: GET /api/specialists, GET /api/work-queue. Existing version-checked PATCH supports assign, taskAssign, hold, resume, message, acknowledge, and mandatory reason on workflow decisions. No change to main or package lockfile.

### Ruby integration contract inspection
Verified the actual source files on the baseline branch:
- packages/identity/src/types/identity.ts: Identity.id, tenantId, type and status.
- packages/identity/src/types/authorization.ts: AuthorizationContext.identityId, tenantId, roles and attributes; AuthorizationRequest.resource, action, context.
- packages/identity/src/services/authorization-service.ts: service returns allow/deny for exact resource/action based on repository permissions.
- packages/database/src/providers/IDatabaseProvider.ts: connect/disconnect, query/execute and transaction lifecycle.

Implemented and unit-tested ruby-identity-bridge.mjs, which accepts only host-verified active user identity and matching authorization context, requests an explicit DAM resource/action authorization, and resolves a trusted tenant-specific profile. It fails closed when the adapter or mapping is unavailable. It is an integration seam, not wired to authenticated production Ruby services; it intentionally does not replace object/field policies. The current demo remains isolated and uses persona selection.

The baseline branch has workflow and notification service directories but their readme files are empty; production callable contracts were not established during this milestone. No shared Case Management service was verified on this baseline. A later integration must reconcile current product branches with the actual platform services rather than assume these placeholders are implemented. SQL Server repository and migration are outstanding.

### Verification
- 17 passing automated tests: original six regression tests, eight operational workflow and migration tests, two Ruby identity bridge tests and one client/server frontend contract test. The frontend test invokes the actual UI module against the HTTP API using a minimal DOM stub; it verifies navigation, filtering and role-projected markup, not browser layout or full end-to-end behavior.
- Syntax checked server and front-end modules.
- Optional real-browser test added (test/browser-smoke.cjs). Chromium executable is still unavailable locally; real-browser execution and visual review remain pending.

### Requirements traceability (delta from DAM v0.1 design)
| Requirement | v0.2 change |
|---|---|
| DAM-03 | Named assignments, hold/resume, dated work queue. Policy-configurable workflows and escalations remain partial. |
| DAM-05 | Decision rationale/history, actor and timestamp. Delegation and independent approvals remain planned. |
| DAM-06 | Phase decision history and employee receipt acknowledgement. |
| DAM-08 | Assigned tasks, work queue, overdue calculation. Automated reminders/escalation remain planned. |
| DAM-10 / 19 | Employee correspondence and acknowledgement; no manager access to messages or reasons. |
| DAM-11 | Read/write audit with structured metadata. Immutable export/disclosure audit remains planned. |
| DAM-13 | Tested Ruby authorization integration boundary; production identity, mapping, assignment-aware permissions and entitlements remain planned. |
| DAM-15 | Case correspondence only; templates, external notification delivery and policy configuration planned. |

### Next checkpoint
1. Real-browser acceptance with specialist, manager and employee personas; create private synthetic-data preview only after verification.
2. Connect real identity, entitlement and assignment policies and implement tenant-keyed relational SQL Server repository with migrations and transactions.
3. HRIS import validation/mapping/reconciliation; secure document service integration; notification outbox, approved templates and delivery retry.
4. Obtain original BCIT RFI and validate traceability, privacy, accessibility, security and production go-live gates.

This is a synthetic local demonstration; do not enter actual employee or medical information. No production security, procurement compliance or hosted availability is claimed.
