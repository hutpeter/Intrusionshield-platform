# Case review, ownership and authorization — Checkpoint 4

## Ownership and investigation

The incident aggregate records current owner, investigator IDs and assignment changes. The reporter remains the initial provisional owner to preserve prior intake compatibility; a formal triage assignment must be part of the configured workflow before production. Assignment requires the caller's separate assign permission, current version, a reason, an eligible owner and zero to fifty unique investigators. Verify active membership in the incident tenant, role-specific eligibility and assignment ABAC for every target. Membership checks occur before the versioned write; a later revocation must be reflected by live access checks on every subsequent request. No assigned person automatically receives a role or an entitlement. Assignment history records before/after IDs, actor, timestamp and rationale. Do not expose IDs or rationale outside authorized case views.

## Review cycles and regulatory history

The first review is cycle 1. Explicit reassessment from assessment/decision/remediation/lessons, or reopen from closed, increments the cycle and returns to investigation. The action takes a reason and separate reassess/reopen authorization. The review history records prior stage, assessment ID, impact (affected count, classification, data classes, systems, severity), earlier findings and initiating actor. Reclassification can then occur in investigation. A fresh current-cycle assessment is required before decision review; an independent approver must approve it before remediation. Register displays the current-cycle determination only; older decisions remain accessible to authorized case readers in historical evaluations.

New compliance evaluations append obligations with assessment ID and review cycle; existing obligations, approvals, receipts and deadline values remain unchanged. Prior pending/approved obligations must be individually resolved and can be processed while the new review is underway. The system never automatically suppresses or postpones older legal duties. A new rule evaluation may propose an obligation that overlaps an existing one: the privacy/legal team must review both; governed obligation correlation/supersession and deadline preservation remain future work. No external messages are automatically transmitted. Closure requires all obligations and corrective tasks resolved, root-cause recorded and explicit close permission. Capture closure actor, timestamp, cycle, root cause, lessons and reason; an approved reopen retains history. Old snapshots without a separate closure record use the previous original closure event and legacy fields when reopening, failing closed if incomplete.

Current timeline hashes protect event sequences/references, not every historical field's content against privileged database alterations. Detailed revisions are retained in the snapshot; separate immutable version snapshots and externally anchored audit are still required before production.

## Ruby access composition

`RubyIncidentAccess` implements IncidentIdentityPort, AuthorizationPort and AssignmentPort. Inject real implementations of:
1. Token verifier: verifies signature, issuer, audience, expiration and current session, returns canonical tenant/identity IDs; no client-provided role claims are accepted by this adapter.
2. Membership directory: active exact tenant and identity, trusted roles and attributes. Recheck on authentication and each action/assignment evaluation.
3. Entitlement service: checks proposed `core.privacy-incidents` capability.
4. Central RBAC: uses existing authorization service-compatible request shape for resource `privacy.incident`. Permissions create/read/list/update/assess/approve/notify/close/assign/reassess/reopen plus explicit case-owner and case-investigator eligibility.
5. ABAC policy: checks current resource and subject context for every case action; distinct proposed-assignment decision for the candidate/assigner.

Any missing dependency, revoked membership, insufficient licensing/RBAC/ABAC or foreign tenant must fail closed; unavailable services are not bypassed. A production composition must register permissions/capability with Ruby onboarding/licensing and define role/ABAC policies, including least privilege, independent approval, case-level and facility restrictions, auditing, and access to sensitive case history. These contracts are tested with synthetic implementations, not live Ruby auth.

## HTTP extensions

POST /api/v1/privacy/incidents/:id/assign takes exact JSON fields ownerId (UUID), investigatorIds (UUID array), reason. POST /:id/reassess and /:id/reopen take reason only. Strong If-Match with current version required. Same authentication, payload size and generic error mapping as original API. Case data comes from trusted repository and actor from verified identity; routing rejects caller tenant/user overrides. The paged register includes reviewCycle and openObligations count in addition to existing fields.

## Verification

19 privacy tests (7 new) include deny/duplicate/cross-tenant assignment and unsupported directory, prior decision/deadline preservation, old pending obligations blocking closure, reopened closure history, legacy compatibility, membership/entitlement/RBAC/ABAC and assignment authorization, and exact HTTP request/If-Match. Extended demo HTTP smoke verifies investigator cannot assign, officer can. All local passes. GitHub configuration baseline had missing lockfile importer and ambiguous Jest configs; minimal fixes retain pinned resolutions, frozen lockfile and existing configuration. Config tests: 28 passed locally. Live SQL, production identity composition, browser rendering and durable rule/review orchestration still outstanding.
