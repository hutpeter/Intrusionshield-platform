# Ruby CRM Mobile Field MVP

## Increment 1: local, synthetic pilot

This extension builds on the existing CRM Customer 360 and loopback-only demo. It lets a salesperson search customer accounts, open contacts, record meetings and customer visits, edit meeting notes, and manually record conference leads. Visit time is entered in the device's local time zone and stored in UTC. No GPS, contact import, email, or external messaging is enabled. Duplicate lead email is checked within, never between, tenants. Meeting edits include optimistic concurrency, so a stale edit cannot replace a newer version.

From `packages/crm-domain` with Node 24 and its declared development dependencies installed, run `npm run demo` and open `http://127.0.0.1:4780` in a browser on that computer. Search for Northview Healthcare, open its contacts, add a meeting and update the notes, record a visit, and submit a synthetic lead under **Capture conference lead**. The record store resets on restart. Do not expose the demo to a network or enter real customer data. A physical phone cannot reach this loopback-only demo.

Run `npm test` to check the existing HTTP flow and new scope, concurrency, validation and local demo route coverage.

## Security and rollout boundaries

The field API is opt-in through its injected service and the field UI through explicit mount configuration. Permissions for reading and writing field records and creating leads are separate; account activity also requires access to the account tenant. The server supplies actor, tenant and generated IDs. HTTP responses are marked no-store. The network indicator is informational only: this increment does not cache CRM records, save offline drafts, or queue writes. The local demo is not production identity, SQL persistence, a durable audit trail, or a live release. Production integrations must also apply record-level policy wherever Ruby exposes it.

## Next increments and acceptance

| Increment | Deliverable | Acceptance gate |
| --- | --- | --- |
| 2 | Role-filtered sales opportunities; lead review/conversion and approved business card OCR | Use actual pipeline records, confirm OCR fields before saving, disclose image processing, never infer marketing consent. |
| 3 | Internal quotation approvals and in-app inbox | Check the exact quote revision and approver policy server-side; audit the decision; authenticated links and opt-in push separately. |
| 4 | Capture customer signature on a frozen document version | Reuse the shared Ruby e-signature capability; record intent, signer and evidence. Do not treat a drawn image as a legal guarantee or internal approval. |
| 5 | Installable PWA, limited offline use | Verify supported devices on authenticated HTTPS; cache only static shell initially, then add an explicit, expiring draft queue under device policy and test tenant/account switch, logout, retries and conflicts. Approvals and final signatures remain online. |

Before any rollout: bind live identity, durable tenant-scoped repositories and transactional audit; verify browser/mobile behavior and the Admin/Onboarding and Customer Service launch gates.
