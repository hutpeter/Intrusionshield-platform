# Ruby Disability & Accommodation Management — v0.5
Local, synthetic-data functional prototype. No real personal, health or employee records should be entered. Not production-ready, not connected to Ruby identity or shared services, and not a claim of procurement compliance.

## Run
Requires Node.js 24 or newer (no external packages).
```sh
cd apps/disability-accommodation-preview
npm test
npm start
```
Open http://127.0.0.1:4480 on the same computer. The server binds to loopback only. The SQLite demo store is created locally and ignored by Git. Set PORT to change the port or RUBY_DEMO_DB to change the database path. Stop the server before deleting the demo database to reset synthetic records. Existing v0.1/v0.2/v0.3 data is upgraded additively on open.

## Demo personas and workflow
Select Disability specialist (Morgan Ellis). Choose Work queue and filter to assigned work. Open DA-1024 (Alex Rivera, synthetic). Approve the proposed schedule accommodation, enter a reason, move from Planning to Active with a reason, add and complete tasks, then move to Monitoring. Complete/cancel the phase and implement/decline the accommodation as applicable before closing. Reopen requires a fresh assessment and reason. Assign the case to Jamie Park to demonstrate a handoff, or place it on hold/resume with reasons.

Switch to Department manager to see only authorized departmental work arrangements; proposed arrangements, restricted notes, correspondence, history and medical document metadata are not visible. Employee can see own cases, submit accommodation or leave requests, see shared tasks and plans, acknowledge receipt of an approved arrangement and exchange shared correspondence. Auditor sees de-identified case register and tenant-scoped audit events. Other tenant specialist sees a separate synthetic tenant.


## v0.5 private browser review
The hosted demonstration uses the same UI, common case workflow engine, authorization projections, work queue and report calculations, with browser-only synthetic case and HRIS data. Select a fictional persona; all changes are in memory and reset on page reload. Switching personas preserves edits within the current page, which makes cross-role review practical. File attachment/download are intentionally excluded from hosting; register document metadata only. Real authentication, server-side access enforcement, durable audit and shared Ruby integrations are **not** represented by the browser adapter. All fixture data is inspectable by a browser user; never enter real employee information.
 
Build a reproducible static distribution from the local server source and fictional database fixtures:
```sh
npm run build:preview
```
The output is preview/dist, deployable to a static host. The full local server remains the reference for persistence, transactional updates and controlled synthetic fixture files.

## v0.4 capabilities
- **Assessment policy:** configure mandatory completed structured assessments and independent approval. Existing tenant defaults remain optional; stricter settings affect future stage/approval decisions. A legacy unattributed proposal must have a specialist assume responsibility before independent approval.
- **Structured assessment:** draft, edit, complete, withdraw and preserve prior completed revisions. Specialist-only evidence is never projected to manager, employee or auditor.
- **Document register:** upload/download a synthetic UTF-8 .txt fixture up to 12 KiB, with SYNTHETIC DEMO on its first line. Specialist, tenant and case scope enforced, integrity hash verified, audit logged. No real medical or employee documents; fixture validation is not malware scanning, encryption or production DMS.
- **SQL Server foundation:** additive migration and tested asynchronous case repository contract, no live SQL Server connection. See [SQL Server integration notes](sql/README.md).
- **Ruby workspace boundary:** explicit route-to-permission mapping tested against the verified identity authorization interface; no real authentication service connected.

## v0.3 screens
- **HRIS directory:** use Preview CSV import with the supplied fictional template; inspect validation and reconciliation, then apply the reviewed batch. Existing employees match by external ID; inactive employees cannot open new cases. Imported department changes refresh case references and manager scope. Never upload real HRIS data.
- **Reminders:** edit review/task lead times and overdue escalation threshold, generate the local outbox, and mark an item internally reviewed. There is no email, SMS or background scheduler.
- **Reports:** view current case status, review/task due metrics, case age, plan and accommodation counts. Small department breakdowns are withheld.
- Verified document-reference adapter tests are available, but the proposed bridge is not connected to a live Ruby Document Management service. The local text-only synthetic vault is separate.

## Implemented
- Browser dashboard, case register, work queue and detail workbench; REST API, SQLite persistence and synthetic fixtures.
- Five case categories, intake and state-machine transitions; date and overlap validation, closure gates, optimistic version checks, case holds.
- Accommodation proposals and phase decisions with mandatory rationale, actor, timestamp and history; employee receipt acknowledgement, phased return-to-work plans, tasks with assigned specialist and review dates, case ownership.
- Restricted note, functional abilities, absence and claim reference, document metadata, internal/shared correspondence.
- Demo sessions and server-side tenant/role filtering with restricted field projections; write and authorized read events, structured audit change metadata excluding sensitive reasons and note/message bodies.
- Tested Ruby identity authorization adapter boundary (not connected to Ruby production services); additive upgrade of v0.1 demo data.
- 51 automated tests including a frontend-to-HTTP contract harness (minimal DOM stub, not a browser). Optional real-browser smoke test requires a working Playwright Chromium installation; it is not included in npm test. Run `node test/browser-smoke.cjs` with Playwright installed separately or set PLAYWRIGHT_MODULE to the installed module path and CHROME_PATH to a browser executable. v0.5 browser-only build also received real-browser visual and interactive checks (dashboard, case detail, task completion, persona switching and employee view); the optional full server browser-smoke script was not executed.

See [development record](DEVELOPMENT.md) for implementation detail, integration contracts, traceability and remaining tasks.

## Production integration backlog
Replace demonstration persona selection with Ruby Identity and authoritative tenant membership, role and assignment policies; enforce access at object and field level (including audited reads), secure session lifecycle and CSRF; replace SQLite with SQL Server migrations and Ruby Case Management core; move documents into Ruby Document Management with classification, scans, encryption, retention and controlled access. Provide HRIS, insurer/compensation, identity provisioning, notifications, accessible employee portal, reporting, configurable workflow/SLA and evidence-backed approvals. Add security/privacy and accessibility verification, backup/restore, performance, monitoring, data migration, support, onboarding and licensing gates. Never use this prototype for real employee data.
