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

Set-Location .\services\ruby-customer-service
New-Item -ItemType Directory -Force demo-run | Out-Null
Set-Location .\demo-run
if (!(Test-Path .\directory.json)) { node ..\demo.js }
$env:RUBY_DIRECTORY = (Resolve-Path .\directory.json).Path
node ..\server.js
```

### Bash

```sh
pnpm --filter @intrusionshield/ruby-customer-service... install --frozen-lockfile
pnpm --filter @intrusionshield/identity build
pnpm --filter @intrusionshield/ruby-customer-service test
cd services/ruby-customer-service
mkdir -m 700 demo-run
cd demo-run
node ../demo.js
RUBY_DIRECTORY=directory.json node ../server.js
```

Open http://127.0.0.1:3100 and sign in with a generated login and token from the private logins.txt file. Use separate browser profiles for the client, L1, L2 and administrator sessions. The demo includes one L1 ticket. Client intake is planned for Phase 2. To seed another ticket for an existing client, run:

```sh
RUBY_DIRECTORY=directory.json node ../server.js seed demo client 'Example support request'
```

## Operation

The service binds to loopback. For shared use, place it behind HTTPS and set RUBY_ORIGIN to the public origin. PORT defaults to 3100. Keep RUBY_DB (default tickets.sqlite) on persistent local storage and restrict access to the runtime directory. Run one server per database. Expiry is evaluated at startup, every 30 seconds and before a ticket transition. The deadline uses UTC calendar months and clamps to the last day of shorter months.

Provision RUBY_DIRECTORY as a JSON array using demo.js for the record format. Supply unique logins, unique tenant/user pairs, independent high-entropy access tokens stored as SHA-256 hashes, verified client contact destinations and one active L1 queueContact per tenant. Restart after updating accounts. The HTTP adapter validates tokens and uses the platform IdentityService and AuthorizationService. Ticket history records tenant, actor, time, prior state, next state and message. Client admins have organization-wide read access. Client actions apply to the ticket owner. The RubyAdmin role reopens stale tickets in the tenant for which it was provisioned.

Client notification preferences are available on the portal home page from the first sign-in. For delivery, configure RUBY_NOTIFICATION_RELAY as an HTTPS transport endpoint and RUBY_RELAY_TOKEN as its bearer credential. It accepts JSON containing channel (sms or email), to, ticket, state and at. Return a successful HTTP status after durable acceptance and deduplicate using the Idempotency-Key header. Without a relay, events stay in the local outbox. The demo uses fictional contact details. Internal L1 alerts appear in the designated contact's portal queue.

