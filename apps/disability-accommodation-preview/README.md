# Ruby Disability & Accommodation Management — v0.1
Local, synthetic-data functional prototype. No real personal, health or employee records should be entered. Not production-ready, not connected to Ruby identity or shared services, and not a claim of procurement compliance.

## Run
Requires Node.js 24 or newer (no external packages).
```sh
cd apps/disability-accommodation-preview
npm test
npm start
```
Open http://127.0.0.1:4480 on the same computer. The server binds to loopback only. The SQLite demo store is created locally and ignored by Git. Set PORT to change the port or RUBY_DEMO_DB to change the database path. Stop the server before deleting the demo database to reset synthetic records.

## Demo personas and workflow
Select Disability specialist. Open DA-1024 (Alex Rivera, synthetic). Approve the proposed schedule accommodation, move from Planning to Active, add and complete tasks, then move to Monitoring. Complete/cancel the phase and implement/decline the accommodation as applicable before closing. Reopen requires a fresh assessment.

Switch to Department manager to see only authorized departmental work arrangements; proposed arrangements, restricted notes and medical document metadata are not visible. Employee can see own cases, submit accommodation or leave requests, and see shared tasks and plans. Auditor sees de-identified case register and tenant-scoped audit events. Other tenant specialist sees a separate synthetic tenant.

## Implemented
- Browser dashboard, case search/filter, detail workbench; REST API, SQLite persistence and synthetic fixtures.
- Five case categories, intake and state-machine transitions; date and overlap validation, closure gates, optimistic version checks.
- Accommodation proposals/decisions, phased return-to-work plans, case tasks and review dates, ownership, restricted note and functional abilities records, absence and claim reference, document metadata.
- Demo session and server-side tenant/role filtering with restricted field projections; audit events exclude note content.
- Six automated unit/API integration tests. Browser smoke test could not be run because Chrome was unavailable in the execution environment.

## Production integration backlog
Replace demonstration persona selection with Ruby Identity and authoritative tenant membership, role and assignment policies; enforce access at object and field level (including audited reads), secure session lifecycle and CSRF; replace SQLite with SQL Server migrations and Ruby Case Management core; move documents into Ruby Document Management with classification, scans, encryption, retention and controlled access. Provide HRIS, insurer/compensation, identity provisioning, notifications, accessible employee portal, reporting, configurable workflow/SLA and evidence-backed approvals. Add security/privacy and accessibility verification, backup/restore, performance, monitoring, data migration, support, onboarding and licensing gates. Never use this prototype for real employee data.
