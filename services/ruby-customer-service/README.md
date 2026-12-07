# Ruby Customer Service

Phase 1 operates a tenant-scoped support portal, L1 and L2 work queues, a durable ticket history and a notification outbox. Use Node 24 and the repository's pnpm workspace.

## Run a local acceptance build

From the repository root, fetch and switch to the Phase 1 branch. Stop if any command reports an error.

```text
git fetch origin
git switch feature/ruby-customer-service
git pull --ff-only origin feature/ruby-customer-service
```

### Windows PowerShell

```powershell
pnpm --filter "@intrusionshield/ruby-customer-service..." install --frozen-lockfile
pnpm --filter "@intrusionshield/identity" build
pnpm --filter "@intrusionshield/ruby-customer-service" test

pnpm --filter "@intrusionshield/ruby-customer-service" run demo
```

### Bash

```sh
pnpm --filter @intrusionshield/ruby-customer-service... install --frozen-lockfile
pnpm --filter @intrusionshield/identity build
pnpm --filter @intrusionshield/ruby-customer-service test
pnpm --filter "@intrusionshield/ruby-customer-service" run demo
```

Open http://127.0.0.1:3100 and sign in with a generated login and token from the private logins.txt file. Use separate browser profiles for the client, L1, L2 and administrator sessions. The demo includes one L1 ticket. Sign in as a client, choose **Create ticket**, enter a subject and description, and submit. The ticket opens with its assigned number and L1 holder. Its **Notification history** section shows pending status messages for the saved channel. Refresh **All tickets** in the L1 session to assess it.

## Operation

The service binds to loopback. For shared use, place it behind HTTPS and set RUBY_ORIGIN to the public origin. PORT defaults to 3100. Keep RUBY_DB (default tickets.sqlite) on persistent local storage and restrict access to the runtime directory. Run one server per database. Expiry is evaluated at startup, every 30 seconds and before a ticket transition. The deadline uses UTC calendar months and clamps to the last day of shorter months.

Provision RUBY_DIRECTORY as a JSON array using demo.js for the record format. Supply unique logins, unique tenant/user pairs, independent high-entropy access tokens stored as SHA-256 hashes, verified client contact destinations and one active L1 queueContact per tenant. Restart after updating accounts. The HTTP adapter validates tokens and uses the platform IdentityService and AuthorizationService. Ticket history records tenant, actor, time, prior state, next state and message. Client admins have organization-wide read access. Client actions apply to the ticket owner. The RubyAdmin role reopens stale tickets in the tenant for which it was provisioned.

Client notification preferences are available on the portal home page from the first sign-in. For delivery, configure RUBY_NOTIFICATION_RELAY as an HTTPS transport endpoint and RUBY_RELAY_TOKEN as its bearer credential. It accepts JSON containing channel (sms or email), to, ticket, state and at. Return a successful HTTP status after durable acceptance and deduplicate using the Idempotency-Key header. Without a relay, events stay in the local outbox. The demo uses fictional contact details. Internal L1 alerts appear in the designated contact's portal queue.


## Phase 2 queries and reports

**Ticket queries** searches ticket numbers, subjects, initial descriptions and history messages across open and closed tickets. Each search term must match. Choose My tickets, My organization’s tickets or All tickets. All tickets searches the signed-in organization’s domain and respects organization visibility settings. Query and report results open a read-only ticket history. Use the operational ticket list for workflow actions.

When provisioning an organization, set the optional `domain` field on its directory accounts (for example, Athena). A tenant belongs to one domain; accounts in that tenant inherit it and explicit values must agree. Restart after directory changes. A tenant without a configured domain has its own isolated domain, including on upgrade. Client admins and Ruby admins use **Search visibility** in their organization to set the maximum scope for each role and choose whether to share tickets with other organizations in that domain. The initial maximum is All tickets for every role and within-domain sharing is enabled. Configure these settings before providing end-user access. These controls govern historical searches.

**Reports** uses inclusive UTC creation dates and accepts issuer, ticket type, and (for support staff) organization filters. Clients report on their own tickets, client admins on their organization, and L1, L2 and Ruby admins on every organization across domains. New portal tickets use a shared type list. Tickets created before the upgrade appear as Unclassified.


## Phase 3 live notifications

The regular demo queues notifications locally. For a live acceptance run using the same tickets, stop the running server, then create a private file named `demo-run/live.env` in the service directory. This directory is ignored by Git. Supply the settings for either or both channels:

```dotenv
TWILIO_ACCOUNT_SID=your-Twilio-account-SID
TWILIO_AUTH_TOKEN=your-Twilio-auth-token
TWILIO_FROM=your-SMS-capable-Twilio-sender
RESEND_API_KEY=your-Resend-API-key
RESEND_FROM=your-authorized-sender@example.com
```

Omit the lines for any channel you have not provisioned. Twilio needs a sender enabled for the destination and any applicable trial recipient verification or registration. Resend needs an authorized sending address. Run `pnpm run demo:live` in the service directory. For a separate deployment supply the same variables and set `RUBY_DELIVERY_MODE=direct` when starting the server. Direct mode and the existing HTTPS relay are alternatives. Only new events queued for a configured direct provider are dispatched by that provider; historical demo messages stay local.

In the client portal save your test destination, create a ticket and open Notification history. Refresh after a worker cycle (30 seconds). Accepted means the provider took the request. Delivered means the provider reported delivery (email delivery is to the receiving mail server). The worker checks receipts starting one minute after acceptance. Opt out and make another transition to verify no new message is queued. Repeat with the other channel.

A rate-limited submission is retried. A submission whose acceptance is ambiguous is marked **submission unconfirmed** for reconciliation with the provider; the worker avoids resending it automatically. Recheck an unconfirmed submission in the provider dashboard. The HTTPS relay continues to use its existing idempotency contract and reports acceptance only. Live delivery may incur provider charges.
