# Ruby Enterprise Energy Data Management & Quality (EDMQ)

Development checkpoint **0.3**, synthetic/local demonstration only. This package is independently runnable using Node.js 24, without installing dependencies. It follows the separate branch/package approach used by Ruby UBM; commercial identity, licensing and platform integrations must be added before production.

## Launch and test

From the root of the Intrusionshield-platform repository on branch `feature/ruby-edmq`:

```sh
node packages/edmq-domain/demo/server.ts
```

Open **http://127.0.0.1:4482** in the browser on the same computer. Data are persisted to `packages/edmq-domain/demo/.local/edmq.sqlite` (ignored by Git). For an ephemeral session, set `EDMQ_DB=:memory:`. The local service binds only to loopback and rejects unexpected Host and cross-origin mutations. Do not expose it as a production service; anyone with local access can simulate the operator and reviewer.

```sh
cd packages/edmq-domain
npm test
```

## Demonstrate

1. Overview: inspect measured quality dimensions, coverage, point count and exceptions across three synthetic sites.
2. Point registry: inspect source metadata, register a new aligned historical point, optionally submit a bounded JSON array of readings. No live protocol driver is enabled.
3. Data explorer: choose a signal; inspect each interval, original values, trusted value and lineage.
4. Exceptions: propose a revision for an eligible missing interval (leave value blank for interpolation when adjacent original readings are valid) or manually correct a range/unit error, with reason.
5. VEE review: approve or reject as the separate simulated reviewer with reason. Approval releases the corrected/estimated interval, preserving original raw events and input lineage. Duplicate and stale-evidence cases remain blocked.
6. Trusted data: inspect/export JSON with measurement point, timestamp, normalized value, quality status, raw IDs, revision ID and rule version.
7. Audit trail: inspect/export registration, ingestion, proposal and decision entries.

The synthetic dataset has three registered points × 24 expected 15-minute slots = 72; 69 slots observed, 70 original events, 66 initially publishable. It includes 3 missing intervals, 1 duplicate, 1 range violation, 1 unit mismatch and 1 late warning. Scores derive from this dataset rather than static dashboard values.

See [development register](../../docs/ruby-edmq/development-progress.md) for scope, decisions, validation and remaining work.

## Prototype 0.2: source onboarding, CSV import and policies

- **Data sources:** create or revise a reusable profile with explicit source type, six CSV header mappings and external-tag-to-registered-point mappings. Profiles are tenant-scoped, versioned and auditable. The source type is metadata; this prototype does not connect to field devices or execute protocols.
- **Historical import:** select a source profile; choose a UTF-8 CSV file or paste text. Use the sample button for a synthetic backfill with the seeded demo profile, then preview and explicitly confirm. Structural validation, new/replayed events and prospective unit/range/duplicate/late findings are shown before writing. Maximum 1 MB of text and 5,000 data records; one invalid structure/mapping/identity rejects the complete batch. Quality-invalid but structurally correct records are imported as raw evidence, then blocked by the critical rules. A preview is rechecked against the CSV hash, profile version, expected counts and current raw-data/policy state in the commit transaction. Existing exact receipts can be returned idempotently. Original UTF-8 text (not binary file bytes), SHA-256 and provenance are retained.
- **Quality policies:** create a complete advisory profile at tenant, site or point scope. Most specific active version wins; null latency uses point cadence, null spike or flatline disables that advisory. Late, absolute adjacent value change and exact unchanged-run findings are warnings only. Missing, duplicate, unit and registered normalized range checks remain mandatory critical rules. Trusted output carries the effective policy version; approvals record their original policy version. Advisory changes recompute current views but do not re-open existing critical corrections merely because a warning threshold changed.
- **Evidence:** import history can inspect retained source text; raw records carry source profile version, external event ID, tag, batch and logical CSV record number. Source event IDs are namespaced to the profile. Source/validation version edits require optimistic expected version. Direct ingestion cannot claim the reserved import namespace.

The default source profile is seeded on new databases. An existing 0.1 local store is migrated additively; if it already has points, create a source profile manually. See the development register for production gaps.

## Prototype 0.3: virtual meters, aggregation and bill comparison

1. **Virtual meters:** confirm physical point measurement semantics (interval energy, cumulative energy, instantaneous or unknown) with a reason. Only active, explicitly classified interval-energy measurements in supported energy units can be used. A changed classification invalidates stale references until the formula is revised. Create a versioned TOTAL, NET or BALANCE from signed, weighted physical or pinned virtual inputs. Supports Wh/kWh/MWh/GWh/kJ/MJ/GJ; no arbitrary formula execution, power integration, cumulative subtraction or cross-cadence resampling. Repeated physical inputs, cycles, unaligned windows and cross-site balance are rejected.
2. **Energy calculations:** choose a target and exact historical UTC period, optionally partitioning by UTC hour/day/month/year. The engine computes each interval from trusted evidence only. Missing/blocked inputs propagate a null interval; a complete total requires 100% trusted coverage, including separately identified approved estimates/corrections. A partial subtotal is clearly distinguished. Buckets at request edges are clipped to the explicitly requested period; interior boundaries that split a sample are rejected.
3. **Bill reconciliation:** manually enter invoice/account references, billed energy and units, tolerance and explicit confirmation of matching site, boundary and period. Preview variance = billed minus metered, percentage relative to positive metered energy. Withheld if incomplete, zero or negative denominator (absolute difference is shown for complete zero/negative baselines only). Record captures immutable comparison and exact evaluated evidence; repeat of an identical current comparison returns the prior record. Stale preview must be refreshed.
4. **Lineage:** calculation JSON contains formula/classification versions, trusted per-interval input values, raw IDs, revision/neighbor evidence IDs, policy versions and issue statuses with SHA-256. Reconciliation exports a retained snapshot, not a live recalculation.

New databases receive explicit synthetic interval-energy classifications and a demo portfolio meter; existing 0.2 databases get additive tables and must have their measurement semantics classified manually. No real account or bill provider is integrated; operator confirmation is not independently verified. No downstream publication certification. Calculations use finite JavaScript numbers and deterministic compensated sums, not settlement-grade decimal accounting; require production numeric, time-zone, boundary, identity and integration validation.
