# Regulatory compliance integration and deadline tracking

Checkpoint 5 | Ruby Enterprise Privacy & Incident Management | 2026-12-21

## Boundary and control model

The incident engine records facts and workflow decisions; a trusted tenant-scoped Compliance Framework Engine supplies candidate regulatory policy packs through `RegulatoryCatalogPort`. The catalog is responsible for applicability review and access control. Recorded jurisdictions and organization roles are evidence for review, never authority to select or approve rules. A rule preview proposes obligations; it does not determine whether a legal notification is required. Operational severity is independent of that determination.

Each approved pack identifies framework, jurisdiction, version, effective interval, reviewer/review time and rule definitions. Rules identify recipient, legal basis, source, clock, elapsed minutes or qualitative timing, and internal warning window. The engine rejects missing, unapproved, retired, expired, invalid, duplicate or cross-tenant packs. An existing rule version cannot silently change its substantive content. Rule metadata, digest, original deadlines and subsequent corrections are preserved on the case. Pack administration, independent approval, policy distribution and catalog persistence are still required.

## Clock semantics

| Clock basis | Behavior |
|---|---|
| Discovery | Explicit discovery timestamp |
| Awareness | Earliest recorded awareness timestamp; missing stays missing |
| Occurrence | Earliest recorded occurrence timestamp; missing stays missing |
| Reported | Initial intake timestamp, only if the approved rule explicitly uses it |
| No fixed duration | Qualitative obligation requiring human deadline/urgency review |

Elapsed rules use UTC timestamps and elapsed minutes. This is not a jurisdictional calendar engine; business days, holidays, calendar-year reporting and exception rules must remain manual or use a future approved calculation adapter. An earlier recorded clock tightens existing deadlines; a later date does not automatically relax them. Legal exceptions and revised determinations require documented human review; automated deadline extension is intentionally not supported.

A due date may already have passed at intake. The case maintains pending obligations and emits state changes for missing clocks, qualitative obligations, due-soon or overdue obligations. Events have stable deduplication within a case and deadline version. Completing a required obligation preserves whether it was late. Prior review cycles remain visible and unresolved prior obligations block closure.

## HTTP API additions

All routes are relative to `/api/v1/privacy/incidents/:id`. Authentication, tenant and case ABAC apply; commands require the current version in If-Match.

| Method/path | Purpose |
|---|---|
| POST /regulatory-context | Record awarenessAt, occurrenceAt, jurisdictions, organizationRole and reason |
| POST /regulatory-evaluate | Evaluate candidate packs before or during risk review; empty body |
| GET /deadlines | Read authorized case deadline states |
| POST /deadline-escalate | Record new actionable escalation states; empty body |

No external regulator, affected person or other recipient is contacted by these endpoints. A trusted worker must enumerate authorized cases, invoke escalation, route outbox events to approved internal workflow recipients, retry safely and monitor delivery.

## Regulatory content and release controls

Candidate content workstreams include Canadian PIPEDA, applicable provincial privacy/health laws, GDPR, HIPAA and customer-defined policies. Reference documents for qualified legal reviewers:
- Office of the Privacy Commissioner of Canada — https://www.priv.gc.ca/en/privacy-topics/privacy-for-businesses/privacy-breaches-at-your-business/gd_pb_201810/
- EUR-Lex GDPR text — https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng/
- HHS HIPAA breach notification — https://www.hhs.gov/hipaa/for-professionals/breach-notification/index.html

These links are research starting points, not executable rules or a claim that the above regimes apply to a given organization. Scope, exclusions, thresholds, recipient classes, timing, statutory exceptions, records retention and local requirements need qualified review and versioned approval before activation. No default live policy pack is shipped.

## Acceptance evidence

Eight added tests cover early proposals, unknown/qualitative clocks, multi-framework obligations, catalog rejection, formal-assessment attachment, deadline correction history, escalation deduplication/lateness, clock and rule immutability, and HTTP authorization/version controls. The existing 19 tests and demo smoke remain regression checks.

Outstanding: actual Ruby compliance catalog and workflow scheduler bindings; approved legal content and jurisdiction-specific calculation adapters; UI, authorized notification artifacts and delivery approvals; live SQL migration and operations validation; production identity/ABAC and evidence integration. Do not process real incidents or publish regulatory notices until these gates are satisfied.
