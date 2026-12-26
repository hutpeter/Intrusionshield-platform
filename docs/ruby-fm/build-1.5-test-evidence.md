# Build 1.5 verification evidence

Date: 26 December 2026. Node.js 24.24.0 native test runner. All fixtures synthetic. 

## Scheduler comparative verification

**Baseline:** Build 1.4 commit da4916220e2dd1872538e07928a0ab65f9c9cb84. In the original code, generation commits before a separate cursor/run transaction. The candidate scan reads state before the write transaction. No SQLite busy timeout was configured.

**Technical question:** can a local same-file scheduler preserve occurrence/cursor/history invariants during write failure or simultaneous workers? This is a software engineering question; the chosen implementation uses standard database transaction mechanisms.

**Test procedure:** run the new automation tests against the unmodified baseline source in a scratch copy, then against the changed implementation. Inject a trigger that aborts pm_schedule_runs insertion after occurrence generation/cursor update. Run two Worker threads, each creating an independent SQLite connection to one shared file, both released by a shared barrier, generating 31 daily occurrences. Check unique work count, single history row and cursor. Simulate directory denial partway through a window.

**Observed baseline results:** 2 tests selected, 0 passed, 2 failed. Injected history-commit failure left 3 orders where expected 0 (assertion: 3 !== 0). Competing workers returned "Error: database is locked". These are observed local failures, not production incidents.

**Change:** bounded busy timeout (5000 ms), BEGIN IMMEDIATE and locked reread of the latest schedule, SAVEPOINT for generation, single success transaction for generated work, cursor, run history and audit, rollback of partial generation on failed authorization. Keep idempotent occurrence key.

**Observed Build 1.5 results:** both comparison cases passed. Injected failure leaves 0 orders, null cursor and 0 run entries; after dropping the fault trigger, one successful run creates exactly 3 orders and no further due run. Simultaneous workers return one successful result, 31 orders, 1 history row and cursor 2027-01-25. Mid-window authorization denial leaves 0 orders, cursor null and a failed history entry. No database lock timeout occurred in the observed revised case. No production-scale, distributed failover or SQL Server parity result established.

## Full suite

Run from packages/fm-domain:
```sh
npm test
node --check demo/public/app.js
```
29 tests passed, 0 failed, 0 skipped. Reproducible tests: test/automation.test.ts (7 schedule/evidence cases total, including 3 added); test/stock.test.ts (4 added); test/demo.test.ts (expanded HTTP/VM acceptance and automatic scheduler); test/fm.test.ts and test/pm.test.ts prior regression coverage. Exact results may vary on different environments; machine run time does not measure labour.

Browser attempted: Python Playwright with /usr/bin/chromium; executable wrapper failed with "/usr/lib/chromium/chromium: not found", process exit 127. HTML template and action/detail rendering + actual HTTP workflows verified, but not graphical/click-through acceptance. Production integrations and remote CI not verified.
