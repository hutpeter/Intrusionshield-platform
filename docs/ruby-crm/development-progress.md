# Ruby CRM — living development register
Updated 2026-12-19 | Build 1 | feature/ruby-crm

## Checkpoints
- M0: approved design and pure profile reconciliation and currency-aware forecasting. Commits 9a82eae, 20af840.
- M1a: account hierarchy, in-memory directory, onboarding replay/version validation and five test cases. Commits a7857ec, 70c5015, 27edbdf.
- M1b: draft SQL Server schema and checkpoint. Commits 4f4ec15, b326ec3.
- M1c: manual contacts, bounded account search/pagination, canonical identifier validation, shared contact ID collision protection and three additional test cases. Commits 4162bad, 3ea0b33.
- Verification: commits confirmed by GitHub; eight test cases authored, not yet executed in repository runtime. SQL migration not applied. No live deployment.
- Remaining M1: align shared-service conventions, persistent repository with transactional event inbox and audit, authorized HTTP endpoints, manual update/delete policies, validation and integration tests, Customer 360 UI. Need explicit owning CRM tenant vs customer organization mapping; no public onboarding event endpoint until trusted producer authentication and mapping exist.
- M2: initial forecast function only. M3–M5 pending.
- Risks: in-memory adapter loses data on restart; existing shared-service availability not verified on branch; public repository must contain only synthetic data and no secrets.
- Maintenance rule: append each checkpoint with commit IDs, actual test outcomes, blockers, and next action; refresh the corresponding Word progress report on each development increment. Do not mark implementation complete without acceptance evidence.

## M1d — service boundary
- Added asynchronous DirectoryRepository contract and DirectoryService permission checks; separate user and onboarding service contexts. Commit 7829854.
- Added two service authorization tests, including wrong-tenant and wrong-actor-kind rejection. Commit 26b2eb0. Ten tests authored overall; execution not verified.
- Context must be supplied by verified authentication middleware, not client JSON. This is not an HTTP server or SQL adapter; no production authentication or persistence yet. Next implement SQL adapter and wire authenticated routes, then execute integration tests.

## M1e — SQL repository
- Implemented parameterized SQL Server repository against injectable driver contract; tenant predicates, account/contact operations, paginated search, serializable profile/inbox processing, SHA-256 replay fingerprint. Commit ff92945.
- Added three mock-driver tests for binding, transaction participation and pre-query tenant rejection. Commit 3452a4e. Total 13 authored; not executed.
- Driver implementation, real SQL Server migration and integration tests, audit transaction, authenticated HTTP routes and shared identity integration remain outstanding. SQL collation/identifier semantics, null row mapping and bigint driver mapping require verification. No database or production deployment performed.

## M1f — SQL driver
- Inspected existing Ruby core SqlServerProvider and dependency versions. Added pool-injected mssql driver with per-transaction connection scope, serializable isolation, explicit parameter binding, commit/rollback and closed-session checks. Commit d203378.
- Aligned mssql and TypeScript dependencies with Ruby core. Commit 360f123. Workspace lockfile regeneration and dependency installation remain pending.
- Existing shared provider uses instance-wide transaction state; this adapter deliberately uses independent transactions to avoid sharing request state across concurrent calls. Integration with shared database configuration remains pending. No live SQL execution; 13 tests previously authored, execution pending. Next: verify tests, database integration, audit and authenticated routes.

## M1g — HTTP and audit foundation
- Added Fetch API handler with injected authentication, permission checks via service, bounded JSON, server-generated IDs, tenant derived only from verified context, account search/create and contact list/create routes. Commit a1f03f7.
- Four route test cases added; total 17 authored, execution pending. Commit 3042e9b.
- Draft audit migration added; audit writes are NOT yet wired into mutation transactions. Live identity verifier, HTTP server wiring, database migration, error mapping and integration tests remain pending. Onboarding is intentionally not exposed as a public HTTP endpoint.

## M1h — transactional audit and CI
- Verified actor context propagated to repository writes (dbc004f); SQL account/contact creation and first-time onboarding processing now write audit metadata in the same transaction (0b55937). Event replay does not duplicate audit records. The in-memory adapter remains a demo, not a durable audited store.
- Updated SQL mock tests and added two cases (fae2fe0); 19 test cases authored. Added branch-only dependency-free Node 24 CI workflow (afdae78). GitHub run 50528440627 observed queued; no pass/fail result yet. Local direct GitHub checkout failed DNS resolution. CI does not exercise live SQL or mssql driver.
- Next: inspect CI results, repair failures, run SQL integration tests, bind live identity and HTTP server, implement Customer 360. Audit access permissions, retention, immutability, and real rollback behavior still require validation.

- CI follow-up: GitHub Actions run 50528440627 completed with conclusion success. Individual test log not inspected; no claim of live database integration. Run: https://github.com/hutpeter/Intrusionshield-platform/actions/runs/50528440627

## M1i — account updates and Customer 360
- Verified previous CI job logs: 19 tests, 19 passed, 0 failed (run 50528440627).
- Added scoped account updates (b78b161), permission and Customer 360 service (55b0894), SQL update with transactional audit (d8e4158), GET/PATCH detail routes (cc0269d), authorization test (c8aa3b4), and escaped read-only HTML view (f592187). Twenty tests authored; new run pending verification. Account editing uses last-write-wins; optimistic concurrency remains outstanding. View is not yet mounted in a running frontend. No live database or identity integration.

## M1j — interactive customer directory
- Verified M1i CI logs: 20 tests, 20 passed, 0 failed (run 50529736602).
- Added interactive customer directory and Customer 360 navigation using same-origin API calls, search, pagination, loading/error states and stale-response guards (d68da62). Added responsive CSS (7593814) and shell styling hook (fb5b467).
- Browser UI is not yet mounted in a running application or browser-tested; integration with authenticated Ruby shell, CSS loading and frontend build/type-check remain outstanding. No live database or identity integration. Next: mount portal, add creation/edit forms, optimistic concurrency, sales pipeline and integration tests.

## M1k — interactive forms
- Verified M1j CI logs: 20 tests, 20 passed, 0 failed (run 50530282872).
- Added account creation/edit and contact creation forms, native field validation, in-flight submit guard, API submission, refresh and feedback (96cdd1f). Browser testing and frontend mounting remain pending. Contact editing, optimistic concurrency, server-side idempotency for manual creates, live identity and SQL integration remain outstanding. Next: runnable portal and browser tests, followed by sales pipeline.

## M1l — local demo portal
- Verified M1k CI: 20 passed, 0 failed (run 50530659834).
- Added loopback-only HTTP demo server, synthetic seed accounts, local session cookie and origin/host checks; browser entry and HTTP round-trip test (fd4dc80, 90ab7b1, b419e03, 4fd3cb9). Added build/start scripts and asset allowlist (f4f8c31, c75e348).
- Run locally with Node 24: install package dependencies in workspace, then from packages/crm-domain run npm run demo; visit http://127.0.0.1:4780. Demo uses memory, resets on restart, and is not production authentication; never expose to network or enter real data. Build and browser operation not yet verified. 21 tests authored; new CI pending. Next: verify browser build and demo smoke test; optimistic concurrency, contact editing, sales pipeline, live identity/SQL integration.

## Scope addition — vendor advertising (2026-12-21)
- User requests Ruby platform administrators upload vendor advertisements for display in the CRM header, with vendor fees to be introduced later.
- Track requirements and acceptance criteria in [issue #97](https://github.com/hutpeter/Intrusionshield-platform/issues/97).
- Planned implementation: admin-only secure image upload and campaign lifecycle, responsive clearly labelled sponsored header placement, configurable tenant eligibility (disabled by default), scheduling, aggregate delivery metrics and audit. No third-party scripts, individual profiling or CRM customer-data disclosure.
- Design for future monetization via stable vendor/campaign/placement identifiers and aggregate metrics. Pricing, invoices, payment collection and vendor self-service are deferred.
- Status: scope recorded, not implemented or tested. Production enablement depends on verified platform-admin authorization, storage, tenant policy and isolation. Do not interrupt existing CRM development milestones without an explicit reprioritization.

## A1 — Ruby Core advertising domain (2026-12-21)
- User approved reusable platform capability with CRM as first consumer, and ongoing Word progress updates. Package: `packages/advertising-domain` (separate from CRM code); commits cb63da4, f1b3677, bc242e92.
- Implemented reference in-memory service: verified-context platform administrator role AND advertising.manage permission; approved raster media metadata contract; draft/create/edit/publish/pause/resume/archive with optimistic version checks; UTC schedules; explicit tenant opt-in and campaign audience; product/placement/locale selection; deterministic minute rotation; sponsored delivery DTO and admin audit history. No CRM records are read.
- Local Node 24 test run: 6 passed, 0 failed. Covers platform admin/permission, default-off and draft behavior, tenant/product/placement/locale isolation, pause/resume/expiry/opt-out, invalid media/URL/schedule/audience, optimistic versions and audit.
- This is only a domain checkpoint: media approval is injected trusted metadata, not an actual image upload or image decoder. In-memory store/audit are not durable and no production identity or authorization middleware is wired. No aggregate delivery metrics, admin UI, API, CRM header rendering or cross-product deployment yet.
- A2: build durable campaign/audit store and secure upload (decode/re-encode raster, size and dimensions checks, approved object storage); bind platform identity and server-derived audience. A3: admin campaign console and CRM first header integration with same-origin media delivery, no-referrer vendor links and privacy-preserving metrics; test accessibility, isolation, expiry, fail-closed behavior. A4: additional product adapters only as approved. Pricing and billing remain deferred; existing go-live gates apply.
