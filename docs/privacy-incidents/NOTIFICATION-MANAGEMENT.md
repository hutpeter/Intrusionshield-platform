# Governed notification management
Checkpoint 6 | Ruby Enterprise Privacy & Incident Management | 2026-12-21

## Workflow

    Proposed obligation -> Draft material -> Human obligation determination
        -> Independent revision approval -> Authorized manual handoff
        -> Verified receipt(s) -> Complete obligation only after full coverage

A draft may be prepared before a formal determination. It cannot be approved or handed off before the obligation is explicitly approved. Separate permissions govern drafting, approval, handoff and receipts. The draft creator cannot approve that revision. Each new revision supersedes the preceding pre-handoff revision and preserves its content references and any approval. A pending obligation determined not required cancels its draft, retaining the rationale on the obligation. A handed-off notice cannot be silently changed or superseded, so delivery evidence remains bound to what was actually authorized.

A trusted port verifies immutable version IDs/digests for the document, approved template and audience manifest and validates recipient scope, channel and language for the case/obligation. It re-verifies them for approval and handoff. Case-facts digest includes review cycle, current impact, evidence, assessments, regulatory context, rule and deadline. Any change requires a new revision and approval before handoff. The case record holds only projected references and digests; actual document content and recipient contact records remain in their respective authorized systems. This is not a template authoring or rendering service.

## Delivery evidence

Handoff is not delivery. It records an authorized handoff ID and time, actor, reason and audit event. A verified receipt is bound to that handoff, tenant, incident, obligation, revision, document digest and audience digest. The evidence adapter must validate authentic delivery records, actual occurrence time and cumulative audience coverage; a COMPLETE result is valid only when the entire authorized audience is covered. FAILED and PARTIAL outcomes are retained, leaving the obligation open. Each immutable receipt ID is unique within the case; reuse of proof digest within a revision is rejected. Actual delivery time, rather than later recording time, determines lateness. A receipt for an already authorized handoff remains recordable after a subsequent risk review.

No external dispatch implementation exists. A future delivery worker must use a durable delivery ledger, recipient-level idempotency, approved channels, bounded retries, bounce reconciliation, verified provider acknowledgement, and an explicit stop/review process when a handoff is outstanding during reassessment. No event consumer may treat a generic case event as permission to transmit automatically. Corrections or follow-up after a handoff require a separately approved obligation or future supplementary-notice workflow; the original remains intact.

## Policy and backward compatibility

Set `fulfillment: NOTICE` in an approved regulatory rule to prevent legacy manual DONE commands even if a notice has not yet been drafted. `RECORD` indicates a non-notification obligation. Old untyped rule versions retain their existing manual completion behavior until policy owners explicitly migrate them to reviewed versions; once a governed notice is created, a manual DONE is blocked. Fulfillment mode is included in the versioned rule digest when present. Never silently alter an approved historical rule's fulfillment. A live catalog must provide explicit fulfillment classifications and authorized scope. No regulatory law or recipient is assumed by this checkpoint.

## API

Base: `/api/v1/privacy/incidents/:id`; authenticated case access required. All POSTs use a strong version in If-Match. The service also checks the individual action grant.

| Method/path | Body / result |
|---|---|
| POST /notice-draft | obligationId, documentId, audienceId, templateId, templateVersion, language, channel, reason |
| POST /notice-approve | noticeId, revisionId, reason |
| POST /notice-handoff | noticeId, revisionId, reason |
| POST /notice-receipt | noticeId, revisionId, receiptId |
| GET /notifications | Case-scoped revision, approval, handoff and receipt metadata |

Channel options: EMAIL, LETTER, PORTAL, REGULATOR_PORTAL, OTHER. Language is a bounded language tag (not a full locale registry). New RBAC/ABAC actions: notice-draft, notice-approve, notice-handoff, notice-receipt. Case-read controls access to the opaque metadata; finer notification-restricted read projections require future platform policy if needed. No recipient addresses, notice bodies or caller-supplied verification hashes are accepted. HTTP responses are no-store.

## Acceptance and production gates

Tests exercise early draft and authority separation, verified completion vs partial failure, accurate deadline evidence, revision supersession, changed facts and immutable material, foreign/mismatched proof, unavailable integration, cancellation, HTTP security and review-cycle preservation. Existing tests still pass. These tests use synthetic verification doubles, not live DMS or delivery providers. Live SQL, production identity/ABAC, catalog administration, restricted artifact access, actual rendering and delivery, workflow scheduling, receipt authenticity, supplementary notification procedure, user interface and data retention are required before handling live incidents.

The module remains part of Ruby Core; register the new permissions and any independently licensable product entitlement in the Administration Portal. Ruby Administration/Onboarding and Ruby Customer Service remain mandatory production go-live gates.
