# Governed evidence management and preservation
Checkpoint 7 | Ruby Enterprise Privacy & Incident Management | 2026-12-22

## Domain and reusable integration

Governed evidence is separated from legacy evidence links. The case records immutable version ID, verified SHA-256, size, original scan state, classification, description, initial/current custodian, integrity check history, retention policy/version/date, legal holds and custody history. Examples: email, logs, documents, images, system exports and interview records. No bytes or raw contact lists are copied into the case. Evidence backend integration must be shared with Ruby Document & Records Management and reusable by other Ruby case-management products; this checkpoint does not create a separate storage service.

The trusted GovernedEvidencePort provides:
- inspect: per-actor, tenant, incident, immutable document version and action authorization; inspect actual bytes or independently verified storage digest, size, quarantine state and reviewed retention policy.
- eligibleCustodian: verify active tenant membership, case scope and DMS access for a proposed custodian.
- verifyHold: verify actual storage enforcement/release, with unique proof ID bound to the same tenant, incident, immutable version, content digest and hold.

No caller-supplied hash, hold status or retention policy is accepted. The adapter must implement current permission checks, verified provider evidence, authoritative immutable versions and data minimization. Null denies; malformed or cross-scope results fail closed. The port is an integration contract and tested with a synthetic double, not a live DMS connection.

## Access, audit and chain of custody

Ordinary case views and generic mutation responses exclude governed evidence and manifests. Legacy metadata is hidden and legacy writes blocked when a governed port is configured; existing links remain persisted and require a planned migration, not automatic deletion. Evidence index returns only separately authorized item IDs and categories; this discovery read is not an item-access event. Explicit item metadata access is audited through a versioned POST; the DMS must independently audit actual content reads/downloads and denied requests. Evidence action responses contain only the selected item and its history, not all restricted records.

Custody request retains the original custodian until the intended, eligible recipient accepts; current custodian may cancel. Every state change appends a hash-linked custody event including actor, reason, custodian, pending destination, integrity, observed digest and state digest. The case timeline anchors each custody hash. The repository and service validate the chain, current-state digest, and one-to-one timeline anchors, including detection of omitted histories or manifests. This detects tampering relative to the stored event trail, not privileged rewriting of all storage or a substitute for an external timestamp/signature/archive.

An integrity mismatch records observed digest without replacing the original identity. Access and manifest generation fail for current mismatch or unresolved earlier mismatch; a successful authorized recheck records recovery. Registration and recheck do not make quarantined content available. Actual bytes, signed links, download delivery and malware-safe processing remain DMS responsibilities.

## Retention and legal holds

Retention policy ID/version and date are verified by the host at registration. Null means no known fixed date; no automatic deletion is allowed. Holds:

    REQUESTED -> ACTIVE (trusted storage attestation)
      -> RELEASE_REQUESTED -> RELEASE_AUTHORIZED (independent approval)
      -> RELEASED (trusted storage attestation)

Each hold is separate; releasing one does not release any other. A request or release authorization is not evidence of external enforcement/release. The storage adapter must enforce all applicable holds and retention requirements, reject deletion when preservation is required, reconcile request/confirmation gaps and protect against direct DMS bypass. No storage side effects occur inside the case transaction. Hold requests and release authorizations produce internal event records only. Privileged worker integration, actual retention application/expiry and disposition approval are future work; the case engine has no delete path. Closure blocks known integrity mismatches, unresolved transfers and unconfirmed hold requests, but confirmed active holds remain in effect after case closure. Authorized post-closure verification, access, transfers, preservation actions and manifests remain available without reopening the incident.

## Audit manifests

A manifest is a snapshot of explicitly selected evidence metadata, immutable IDs, digests, size, scan state at export verification, custody heads, retention policy/date and outstanding hold IDs. It includes tenant, incident, pre-export case version, actor, purpose, time and deterministic digest anchored in the incident timeline. Every item must be authorized and verified; failure leaves no new manifest. Returned on generation and retained in the case store, excluded from normal reads. Retrieval/reissue of historical manifests, binary packaging, redaction, signatures and regulatory submission remain future integration work. A manifest is not a complete regulatory report or legal certification.

## HTTP interface

Base: /api/v1/privacy/incidents/:id. All POSTs require authenticated tenant/case scope and strong If-Match version. The server verifies individual RBAC/ABAC action and DMS access.

| Command | Body or result |
|---|---|
| GET /evidence-index | Authorized opaque IDs and categories |
| POST /evidence-register | documentId, kind, description, reason |
| POST /evidence-access | evidenceId, reason |
| POST /evidence-verify | evidenceId, reason |
| POST /evidence-transfer-request | evidenceId, to, reason |
| POST /evidence-transfer-accept | evidenceId, reason |
| POST /evidence-transfer-cancel | evidenceId, reason |
| POST /evidence-hold | evidenceId, reason |
| POST /evidence-release-request | evidenceId, holdId, reason |
| POST /evidence-release-approve | evidenceId, holdId, reason |
| POST /evidence-hold-attest | evidenceId, holdId, proofId, reason |
| POST /evidence-manifest | evidenceIds, purpose |

Permissions: evidence-register/read/verify/transfer/hold/release/attest/export. Register in Ruby Administration, with appropriately constrained role and case policies. Commands return the new case version and one item or manifest. Index is a read-only discovery route. The case response includes event type/reference metadata but no governed artifact IDs or material details; event references contain an opaque evidence UUID and hash.

## Verification and limitations

Ten tests cover restricted case projections, denied/cross-tenant access, actual digest mismatch, two-party custody and cancellation, independent legal hold release and verified proof, export atomicity, hash tampering/removal, fail-closed adapters/stale versions, authenticated API and closure/preservation. 46 total tests pass locally. Existing snapshot format remains compatible. Live SQL, DMS/retention enforcement, immutable archive anchoring, UI, full audit report generation, records lifecycle, and production role/entitlement integration remain gates. All fixtures are synthetic. No legal content or specific retention periods are approved; actual policy and jurisdiction review is required.
