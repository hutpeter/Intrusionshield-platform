# Ruby FMS Build 1.8 test evidence
Recorded 26 December 2026. Baseline branch 032c57c69d3ed70e0c7d1ff1abfb258044e20f95. Baseline 42/42 local tests passed before editing. Package version 0.8.0; Node v24.24.0.

## Reproduce
From packages/fm-domain, run npm test (Node 24+). Eight new tests in test/estate.test.ts plus 42 existing tests: **50 passed, 0 failed, 0 skipped**. Node --check on new modules and demo app.js passed. No TypeScript compiler available; the native runtime strips types.

| Test | Observed result |
|---|---|
| Actual SQLite snapshot | Read-only connection reads one source tenant in one transaction; stable digest regardless of input row order; original UUID, updated version and metadata preserved; wrong ancestry, foreign tenant, duplicate tags and missing source rejected. |
| Initial import and replay | Simulated provider: one receipt/one estate, original UUIDs/versions, explicit target tenant mapping; digest mismatch denied before connecting; exact replay verifies readback; changed snapshot denied; same IDs in a separate tenant allowed. |
| Fault injection | Simulated receipt insert failure after data inserts: zero persisted rows or receipt; mismatched readback and lock denial roll back; subsequent retry succeeds. |
| Concurrency and ambiguity | Simulated serial import lock: two concurrent requests return one IMPORTED and one ALREADY_IMPORTED, with two separate provider instances. Reused provider refused. Simulated lost COMMIT reply returns an unknown outcome; exact retry verifies receipt and readback. |
| Query scoping | SQL strings require tenant and site predicates with bound parameters; bounded cursor paging, invalid cursor/site rejected; simulated wrong-tenant result denied. |
| Maximo preview | Configured match, different description, tag collision, duplicate external key, missing mapping, other source site, unmapped candidate, invalid row and wrong-site bound asset classified; no writes; hash retained. |
| Ruby access adapter | Mocked session, capability and contextual policy plus RBAC: expiry/inactive membership, missing entitlement, RBAC deny, ABAC deny and excluded site rejected. |
| HTTP | Real loopback HTTP with simulated host and database: missing/forged bearer, spoofed tenant header/query/body, excluded site, duplicated query parameter, denied entitlement/RBAC/ABAC, requester projection, unauthorized mapped source or missing underlying read permission; successful authorized preview. No public listener. |

### Compatibility with actual Ruby identity class
Fetched packages/identity/src/services/authorization-service.ts from the feature branch. Exact Git blob aa5f7be3535d38b88fce2ba957d7ab13e5750159, independently checked with git hash-object. Ran that class with Node --experimental-transform-types using an injected synthetic permission repository, wired directly into rubyHost() and FmsAccessBoundary. Grant read permission → allowed; remove permission → denied. This is a real code-level compatibility check, NOT live Ruby login, entitlement, shared directory or SQL Server integration. All other host dependencies were synthetic. Core provider contract and exports verified in branch:
- packages/core/src/database/providers/IDatabaseProvider.ts
- packages/core/src/database/providers/SqlServerProvider.ts (blob 1722df3d88cbbbc2b29d20ddb4e40859659f83e9)
- packages/core/src/database/index.ts and providers/index.ts
The SQL test double verifies parameter/context calls and failure handling, **not actual T-SQL execution, foreign keys, isolation, timeouts, locks, encryption or driver behavior**. No SQL Server/SQL CLI or Azure credentials available; no real Maximo credentials/API/sample export, no browser/Windows launcher/UAT or CI verification. Existing operational demo unchanged.

These are routine engineering verification tests, not evidence of eligibility or a demonstrated failed conventional baseline for SR&ED. Actual work timings, labour, costs and claimant records are not known.
