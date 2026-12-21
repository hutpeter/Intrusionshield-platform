# UBM SQL Server persistence proposal

`001_ubm_schema.draft.sql` is a review-only baseline. It is not wired into the demo or a production migration runner. No SQL Server is available in this execution environment.

The proposed schema isolates UBM entities under UBM, with tenant-composite keys and foreign keys, exact integer monetary minor units plus explicit currency exponent (to match the tested ledger), decimal quantities, invoice revision references, source evidence metadata, field provenance, import batches and raw row references, audit events, export batches and bill snapshots. This is a deviation from design v0.1's decimal monetary column proposal; review money conversion and currency exponent strategy before production.

Production persistence requires verified Ruby core tenant and identity contracts, tenant isolation enforcement (server and database), serializable business validation and concurrency tests, object storage, encryption, permissions, audit immutability, retention and restore, accurate credit/revision rules, idempotent outbox, import rollback and migrations. Database constraints alone do not enforce these behaviors; no deployment or compliance claim is made.
