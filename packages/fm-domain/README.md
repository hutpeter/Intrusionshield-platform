# Ruby Facilities Management — Build 1.1 foundation

Initial tested domain/persistence slice only. This is not yet the full MVP, authenticated UI, or a production service. The Word requirements/design is maintained separately in the user's Library. See [development register](../../docs/ruby-fm/development-progress.md).

## Run tests

From this repository's feature/ruby-facilities-management branch with Node >=24:

```sh
cd packages/fm-domain
npm test
```

No dependencies need to be installed for the native TypeScript/SQLite tests. Tests use synthetic contexts, fixtures and directory authorizer. The domain accepts a **trusted, service-supplied Context** and an injected assignee authorizer (fails closed without it). Never accept context claims from the client. Production must verify shared Ruby identities, capabilities, roles and site scope, and use SQL Server repositories aligned with Ruby's established stack. No HTTP service or GUI exists at this checkpoint.

## Implemented scope

- Tenant/site-scoped hierarchy SITE > BUILDING > FLOOR > SPACE, tenant-unique codes, valid timezone, scoped asset tag lookup, basic asset metadata and condition.
- Request submission and scoped tracking, dispatcher rejection or conversion to exactly one linked work order; authorized assignee lookup hook, hard fail on missing membership, explicit priority and canonical UTC due timestamp.
- Work transition lifecycle, assigned technician execution, hold/resume, completion, independent supervisor verification, return for rework, cancellation and reopening; reason and version checks; history preserved.
- Transactional local SQLite persistence, audit rows protected against ordinary UPDATE/DELETE, scoped summary and audit.
- No actual external directory, full asset update/history, CSV import, SLA rules, recurring PM, inspections, cost lines, secure attachments, detailed reporting, authenticated UI, notifications, production migrations or integration.

Build 1.2 should introduce versioned calendar PM occurrence generation and checklist/inspection evidence, then Build 1.3 workbench and import/export. Keep work on feature branch; do not merge to main without review and CI.
