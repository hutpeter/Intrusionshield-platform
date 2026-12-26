# Ruby Facilities Management — Build 1.7 operational prototype

A working standalone local demonstration of the CMMS-first MVP, retaining the original domain foundation and adding the operational workbench. The Word requirements/design remains separately maintained. See the repository development register at `docs/ruby-fm/development-progress.md`.

## Run the demo

1. Install Node.js 24 or later if it is not already installed.
2. Extract the demonstration distribution, or from the feature branch open `packages/fm-domain`.
3. On Windows, double-click `Start_Ruby_FMS.cmd`; on macOS/Linux run `npm start` from this folder. No dependency installation is required.
4. Open http://127.0.0.1:4483 in your desktop browser. Keep the server terminal open. Select a demo role in the top-right menu. This is a local role switcher, not authenticated login.
5. To stop, press Ctrl+C in the server terminal. Synthetic records persist at `demo/.local/fm.sqlite`. Only with the server stopped, delete that demo SQLite file to reset the sample estate. Do not use real customer data.

## Suggested demonstration

- Supervisor: dashboard, 3 sites and 9 equipment records, 7 initial reactive requests and generated preventive work. Inspect asset history.
- Requester: submit a service request (location and optional matching asset). Dispatcher: triage and assign it to Alex or Sam with a priority.
- Select the assigned technician: open My Work, start, add notes and labor/material cost, complete. Supervisor: independently verify and close or return. Closed work can be reopened with justification.
- Supervisor: preventive plans, calendar, generate occurrences (repeat the same range to verify idempotency). Technician: start a generated inspection; record each checklist item, fail an item to generate a corrective request. Complete all items before completion.
- Supervisor: in PM Scheduler enable a plan with first date and lookahead; run now or wait up to one minute. The cursor survives restart; pause/resume preserves backlog; review run history. Technician: attach a synthetic PNG/JPEG/PDF (up to 1 MiB, maximum 10 per order) while work is in progress. Supervisor can download evidence; no inline rendering. Supervisor: review reports, audit trail and SLA policies. Asset import accepts an exact-header CSV, validates rows, then commits atomically. Export asset, work or audit CSV as authorized.
- Separate-tenant supervisor persona: no visibility of the primary estate.

### Build 1.5 spare parts and work handoff

- Supervisor: open **Spare parts**. Six synthetic site-level stock records on a fresh database show quantities, units and reorder flags. Register a part at a site, then record a receipt with reference. Export stock and movements. An existing Build 1.4 database receives additive tables automatically; register parts manually in an existing estate rather than silently seeding its stock.
- Technician: open an in-progress work order and issue a part from the same site. Return unused quantities against the original issue. The stock balance, work version and immutable movement/audit entries change in one transaction; over-issue, over-return, stale versions and other tenant/site access are rejected. Quantities are whole units, not financial valuations or automatic entries in the work cost report.
- Dispatcher or supervisor: reassign assigned or on-hold work with a reason. In-progress work must first be placed on hold by its assigned technician; only an eligible technician may be assigned. Old technician access is removed; the due date, work status and evidence remain intact. Reassignment is per work order and does not change a PM plan template.
- PM scheduler: the window is re-read under a SQLite write lock. Occurrences, cursor, run history and audit commit atomically; a savepoint rolls back partial generation on a failed window. A bounded 5-second busy timeout permits competing SQLite connections to wait. Same-file local concurrency tested; no distributed production job lease or SQL Server validation.

## Automated tests

```sh
npm test
```

Native TypeScript and SQLite require Node.js >=24. The demo's HTTP service uses session-derived context rather than trusting caller-provided role or tenant. The role switcher deliberately grants synthetic personas on loopback; do not expose it beyond the local machine. No password authentication, production-grade session controls or real directory exists in this build.

## Scope boundaries

This prototype uses the native Node.js HTTP server, responsive vanilla JavaScript and local SQLite to make the workflows reviewable without modifying shared services. Production target remains the established Ruby React/TypeScript, platform API, SQL Server and shared tenancy/identity/entitlements, workflow, document management and audit infrastructure. No real client data, shared Ruby document storage/malware scanning, notification service, external integrations, distributed job management, production business-hours SLA, full scalability/pagination, WCAG audit, live deployment or user acceptance. CSV export and previews are limited operational functions, not a reporting warehouse. Use the development register for outstanding requirements.

### Build 1.4 additions

Automatic scheduling is opt-in. The single local server ticks once per minute, uses a trusted synthetic service actor and stores the cursor and run history. Failed windows back off for five minutes; earlier windows can catch up in bounded batches. A plan revision may rewind an evaluated empty interval without rewriting generated occurrences. Build 1.5 adds local atomic windows and same-file concurrency verification; this is not a distributed production job lease. Evidence is immutable local SQLite BLOB content with scoped authorization, signature and size validation, SHA-256 verification, forced download, duplicate detection and an audit event. It is not malware-scanned or encrypted by the application; use synthetic files only. Production requires the Ruby document service, scanning/quarantine, retention and authenticated access.

## Build 1.6 service providers, contracts and purchasing

- Supervisor: **Service providers** registers a contractor, supplier or both at an individual site, with business contact and canonical code. Deactivation prevents new contracts, new referrals, approvals and orders with that vendor; existing service milestones and already ordered deliveries remain recordable.
- Supervisor: **Service contracts** registers immutable terms, inclusive site-local start/end dates, scope and elapsed response/resolution minutes. View expiry status and contracts due to expire within 60 days. Multiple contracts and renewal records may be registered with distinct references; amendments, attachments and insurance/compliance qualification are not implemented.
- Dispatcher/supervisor/admin: open an active internal work order, choose **Refer to contractor** using an in-effect same-site contract. The referral snapshots external SLA deadlines from the referral timestamp. Record acknowledgement and completion (or cancellation) with a note from Service contracts. Internal assigned technician remains accountable; the internal order cannot be closed or canceled while a referral is still open. One referral per work order, including after closure/reopen; no external portal, dispatch message, invoicing or supplier SLA calendars.
- Dispatcher/supervisor/admin: **Spare parts → Request purchase** against an active same-site supplier. Enter integer quantity, estimated unit price in CAD/USD/EUR/GBP and justification; a different supervisor/admin approves or rejects. Once approved, record the external purchase-order reference; no order is transmitted. View progress in **Purchase requests**. Cancel before ordering only; ordered/partially delivered requests cannot be canceled in this MVP.
- Supervisor/admin: receive against the ordered request with a distinct delivery reference and quantity. Partial receipt is supported; the remaining quantity, immutable delivery record, stock movement, balance and audit update in a single transaction. Stale request/stock versions, duplicate delivery references and over-receipts are rejected. Stock quantities and estimated purchase amounts remain separate from actual work costs; no inventory valuation, supplier invoice, payment, credit note or ERP posting.
- Contract and purchase CSV export is management-scoped. Three synthetic providers, two contracts, one contractor referral and one purchase request are seeded on a new demonstration estate only. Existing 1.5 databases gain additive empty commercial tables and retain existing data. One local environment only; no live Azure infrastructure is provisioned or deployed.

## Build 1.7 calendars and contractor credentials

- Supervisor: open SLA policies & calendars, configure site weekdays (0=Sunday), one same-day local business window (closing 24:00 allowed) and explicit excluded local dates. Create immutable version for changes. Select version when creating a site/priority SLA policy or registering service contract. Otherwise elapsed 24/7 remains default. Work due from request creation; contractor referral due from referral time. Existing deadlines not recomputed. Algorithm counts actual elapsed time in open wall-time windows, DST gaps and repeated hours; five-year horizon, no overnight/split shifts, paused clocks, public holiday feed or retroactive updates.
- Supervisor: Service providers → Details. Set optional insurance/certification requirements via versioned policy. Register evidence references, issuing body and valid dates; review expiry and revoke with reason. Both required kinds must have at least one currently valid unrevoked record for new referral. Existing engagements can finish; purchases unaffected. Renewal uses new reference. No document upload, issuer validation or legal compliance determination.
- New demo includes one weekday calendar, one P3 policy, one business-hours contract and two synthetic credentials. Existing estates add empty calendar/credential/policy tables without reseeding; old policies/contracts remain elapsed and old deadlines unchanged.
- Management exports credential evidence, contract clock/compliance and recorded work-cost CSV. Costs separate from estimates and stock counts; not finance ledger.
- src/platform-access.ts is a fail-closed host integration interface tested with simulated trusted session, entitlement, resource/action and role/site authorization; no public production router, Core adapter or actual login. See docs/ruby-fm/platform-integration-plan.md for platform interfaces and planned SQL Server/Maximo work. Do not expose synthetic role switcher over public Azure.

## Build 1.8 estate integration foundation

The existing loopback demo is unchanged. New production-facing modules are separated under src/ruby-host.ts, src/estate-http.ts, src/estate-snapshot.ts, src/estate-sql.ts and src/maximo-preview.ts. The estate HTTP handler requires injected real platform session/capability/RBAC/context policy and site mapping. The SQL read mirror migration sql/001_estate_read_model.sql is NOT applied automatically. The import is explicit operator-only, source SQLite read-only, digest-pinned, one-time per target tenant with verification before commit and receipt replay. Only estate locations and assets are copied; no operational workflow data. Normalized Maximo preview is read-only and not a live connector. Do not use the demo persona selector in production. Run npm test for 50 tests; SQL behaviors are simulated, not SQL Server engine-tested. See docs/ruby-fm/estate-integration-runbook.md and build-1.8-test-evidence.md in the repository (included in the demo distribution).

## Build 1.9 reactive work pilot

Separate mountable HTTP routes under /api/fm/pilot/v1/sites/:siteId, with licensed host authorization, server-owned technician directory and SLA policy resolver. Pilot workflow: submit, reject or assign, start/hold/resume/complete, supervisor return/close/reopen, dispatcher/supervisor cancel and reassignment while assigned/on hold. Tenant/site/owner filters, optimistic versions, site transaction lock, linked audit and idempotent client command UUID receipt. Every write requires an explicit commandId; retry identical normalized command and ID after ambiguous 5xx. Original SLA response/resolution deadlines and policy/calendar snapshot retained. Recent audit read is management-only (200, truncated indicator). This is a pilot against the Build 1.8 estate mirror, not replacement operational FMS; no migration of legacy work, PM, contractor, checklist, materials or attachments. The demo GUI remains unchanged.

Run npm test (57 local tests). New tests execute translated SQL on actual SQLite with transactions and foreign keys; application lock and ambiguous commit modeled. SQL Server-specific DDL/driver/locks have not run. A gated operator-only real-engine acceptance runner is available via npm run test:sqlserver, requiring a manually created disposable LOCAL SQL Server database named RubyFmsTest_*, local built Ruby Core, explicit confirmation and separately supplied credentials. Never target Azure/customer data. See docs/ruby-fm/reactive-pilot-runbook.md.
