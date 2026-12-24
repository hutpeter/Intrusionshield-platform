# Ruby Disability & Accommodation Management — development record

## 0.4.0 — 24 December 2026

Baseline: v0.3, commit b0f7f46d6921d236cee90e77db3afdc9279cbe50.

### Structured assessment and approval
- Specialist-only six-section structured assessment: essential duties, functional barriers, employee input, alternatives considered, proposed work adjustment, review/outcome criteria; dates validated against case intake. Drafts may be incomplete; completion requires all sections and a reason. Completion records actor/time/policy version; a new completed revision supersedes the prior record without rewriting its evidence.
- Draft withdrawal is reasoned and retained. Case closure requires resolution of any draft. Case hold blocks completion and workflow decisions.
- Tenant policy settings enable assessment gate for Planning, Active and approval, and independent approval by a different specialist. Defaults are optional for backward compatibility. Settings are versioned and audited, independent approval cannot be enabled with fewer than two specialists. New proposals record author; unattributed legacy proposals must have a specialist explicitly assume proposal responsibility, with reason, before approval by another. Existing approved records retained. Policy version captured with decisions; work queue routes independent review to another known specialist when unambiguous.
- No automatic disability or employment decision, no clinical diagnosis or scoring; approval remains human. Assessment evidence and proposal author details are excluded from employee, manager and auditor projections. Production authorization must refine specialist assignment and delegated reviewer roles.

### Controlled synthetic document workflow
- Local text-only upload and download attached to existing cases, with version checks, role/tenant/case enforcement, safe .txt filenames, UTF-8 format check, 12 KiB maximum, required first-line SYNTHETIC DEMO marker, duplicate content/classification check and SHA-256 integrity verification. Downloads are attachments, not inline execution; read/write audit excludes file content. Attached file metadata stays in specialist-only document register. Existing metadata-only records retained.
- This is a **synthetic fixture vault**, with local SQLite BLOBs. Format and hash checks are not malware scanning, encryption, data loss prevention, production authorization or DMS clearance. No genuine employee or medical data may be used. The separate proposed document-reference adapter remains unconnected to actual Ruby Document Management.

### SQL Server and authenticated workspace foundation
- Added sql/001_dam_schema.sql with tenant-keyed directory, case aggregate, audit, tenant settings, import receipt and outbox structures; migration tracking, composite FKs, version constraints, JSON checks and indexes. Additive, no destructive DDL or data/credentials.
- Asynchronous SQL Server case repository implements parameterized create/get/list/update, expected version checks, transactional audit and rollback, tenant-bound queries, aggregate integrity checks and request-specific provider leases. The repository returns protected aggregates only to trusted internal services; host object/field authorization is mandatory. Directory/settings/outbox/HRIS SQL repositories not yet implemented. The relational header plus protected JSON body is transitional.
- Inspected actual baseline SqlServerProvider.ts and QueryExecutor.ts. Provider uses mutable transaction state and global sql.connect; isolated transaction-scoped lease must be verified. SqlParameter.ts and SqlResult.ts referenced by source were not found at observed paths. No SQL Server runtime or credentials were available. Tests use the interface contract with mocks; SQL script is structurally checked but not executed. See sql/README.md.
- Added explicit Ruby authenticated workspace route-to-resource/action mapping for case, assessments, policy, document, HRIS, reminders, reports and audit. New route checks fail closed for unknown actions/demo login and require host object/field policy. Proposed permission registration, tenant membership/entitlements, verified-session middleware, live shared services and production deployment remain open. The local server stays demo-only.

### API additions
- GET/PUT /api/assessments/policy
- Case PATCH actions assessmentDraft, assessmentEdit, completeAssessment, withdrawAssessment, confirmProposalOwner. Existing approval actions respect the configured policy.
- POST /api/cases/{id}/attachments, GET /api/cases/{id}/attachments/{attachmentId} (synthetic UTF-8 only).

### Verification
- 46 automated tests passed: 30 prior tests, eight assessment/vault tests, six SQL repository/migration contract tests, two workspace permission mapping tests.
- Legacy cases and audit entries retained; local policy and synthetic vault structures are additive. Policy and attachments verified after restart. Frontend/API contract harness expanded to assess policy routes and visibility.
- The real-browser smoke script is extended for assessment draft/completion and synthetic upload/download. Browser executable still unavailable in this environment, so no real-browser or visual review claimed.

### Requirements traceability
| Requirement | v0.4 change |
|---|---|
| DAM-03 / DAM-04 | Structured assessment stages, revision, gate and functional evidence. |
| DAM-05 / DAM-06 | Tracked proposal author, optional independent approval, reason and policy version. |
| DAM-09 / DAM-16 | Synthetic file workflow and integrity; real DMS, malware scanning and retention remain open. |
| DAM-11 | Structural audit and SQL transaction/audit foundation. |
| DAM-13 | Tested route permission mapping and case repository interface; real identity/entitlement connection remains planned. |
| DAM-17 / DAM-20 | Additive SQL migration artifact, provider-scope contract, local data preservation; live deployment/restore tests planned. |

### Next checkpoint
Real-browser acceptance and private preview, verified SQL Server lease and execution in DEV, remaining SQL repositories, actual Ruby Identity and entitlements, real Document Management integration and notification delivery. Review original BCIT RFI and mandatory release gates before any production or procurement compliance claim.


## 0.3.0 — 24 December 2026

Baseline: v0.2, commit e716fec1c37fc3a40e7574ee87d73993a467570d.

### HRIS directory and import reconciliation
- Tenant-keyed employee directory seeded with the existing synthetic local employee identities. Canonical CSV schema: externalId, name, department, site, status (Active or Inactive). Header order can vary; quoted fields are supported. No diagnosis, medical or other fields are accepted. Batch limit: 100.
- Preview validates every row, normalizes external IDs, flags duplicates and invalid fields, classifies create/update/unchanged, and does not change the roster. Apply requires the exact normalized preview digest and roster revision; revalidation occurs inside a transaction. Stale or changed batches are rejected; identical replay returns the original receipt without duplicate writes. Missing employees in a CSV are not implicitly deleted.
- New entries retain tenant-local generated employee IDs; existing identities are matched by external ID rather than name. Inactive employees are excluded from new case intake. Existing cases remain available according to current demo policy.
- HRIS reference changes refresh employee name, department, site and status in linked cases, including closed case reference fields, with a version increment and audit event. Restricted notes and decision evidence are untouched. Manager authorization uses the refreshed department, preventing access based on an obsolete department. Production HRIS/identity integration must use authoritative reporting hierarchy and approved access policy.
- New UI: employee directory, CSV validation/preview, confirm/apply, import receipts. Specialists can run synthetic imports; production must restrict this to authorized integration administrators.

### Reminders and escalation
- Versioned tenant rules: independent review/task switches, lead times of 0–30 calendar days, escalation threshold of 1–30 days overdue. Defaults: seven days before review, three before task, three days overdue for escalation.
- On-demand local outbox based on chosen evaluation date. Stable deduplication includes obligation, due date, recipient and stage. Previously reviewed entries do not reappear for the identical obligation; superseded eligible entries can be reactivated. Pending entries are invalidated when a task completes, ownership or due date changes, or the case closes; holds do not pause obligations.
- Entries carry case/task identifiers, obligation type, due date, assigned specialist and reminder stage, not sensitive notes or employee names. Unassigned work targets an internal unassigned queue. Specialists can mark an entry internally reviewed; this does not mark an obligation complete or send anything.
- No scheduler, external email, SMS, delivery transport, or production escalation routing is connected. The manual outbox is not a claim of completed notification delivery.

### Management reporting
- Tenant-scoped current-state snapshot for specialists and auditors. Metrics: open/closed/held/unassigned, upcoming and overdue reviews, overdue tasks, median open case age, stage/type distributions, age buckets, accommodation and return-to-work counts.
- Department breakdown is withheld in its entirety unless at least two departments each have at least three cases, to avoid small cells and straightforward complement inference. No employee-level data is returned. The demonstration is not a formal privacy disclosure control; production suppression, exports and longitudinal analyses require validation.
- The evaluation date calculates calendar-day aging and due status; this is not historical state reconstruction or trend reporting.

### Document service boundary
- Added ruby-document-bridge.mjs, a proposed and tested metadata-linking contract. It requires a verified specialist actor, explicit tenant/case authorization, tenant/case/document matching, clean malware-scan status, availability, approved classification and retention policy identifier. It returns only approved metadata, with no direct URL, binary or credential.
- No actual shared document service was verified on the current repository baseline; the bridge is not wired into the local case document register. Live document uploads, access grants, secure download and retention remain planned. No sensitive employee documents may be entered in the demo.

### API additions
- GET /api/hris/directory, POST /api/hris/preview, POST /api/hris/apply, GET /api/hris/history
- GET /api/reminders/rules, PUT /api/reminders/rules, GET /api/reminders/outbox, POST /api/reminders/generate, POST /api/reminders/outbox/{id}/review
- GET /api/reports/management
- Existing GET /api/people now returns active roster entries only. Existing case records retain their local IDs.

### Verification
- 30 automated tests passed: 17 retained regression tests, 11 enterprise workflow/CSV/API tests and two document adapter tests.
- Existing v0.1/v0.2 case and audit data retained; HRIS, import receipt, reminder rule and outbox tables are additive. HRIS and reminder/outbox restart persistence and optimistic conflict handling verified.
- Frontend contract harness expanded to HRIS, reminders and reports navigation with actual HTTP endpoints. Browser smoke script extended. Browser executable remains unavailable in the execution environment; no full browser/layout test claimed.

### Requirements traceability (delta)
| Requirement | v0.3 change |
|---|---|
| DAM-02 | Active authoritative synthetic directory, linked reference synchronization. |
| DAM-08 / DAM-15 | Versioned reminder rules, deduplicated internal outbox, invalidation and review. External delivery and scheduling planned. |
| DAM-09 / DAM-16 | Proposed document metadata reference adapter with classification/clearance/retention safeguards; real DMS not connected. |
| DAM-11 | Audit events for import, linked case sync, rules, outbox generation/review and reporting. |
| DAM-12 / DAM-21 | Current-state aggregate management reporting, age/due calculations and whole-department suppression. |
| DAM-14 | CSV canonical import, dry run, identity mapping, row validation, revision checks, idempotency, receipts, inactive handling. Live HRIS adapters and mapping profiles planned. |
| DAM-20 | Local upgrade preserves existing case data. Production migration, admin portal and support remain planned. |

### Next checkpoint
1. Conduct real-browser acceptance and publish a private synthetic preview if requested/authorized.
2. Connect actual Ruby identity/entitlement and document services; implement tenant-keyed SQL Server persistence and migration.
3. Establish HRIS source adapters, mapping profiles and scheduled imports; notification transport with approved templates, subscriber routing, retries and operational safeguards.
4. Review original BCIT solicitation, accessibility, privacy/security and production go-live gates.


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
