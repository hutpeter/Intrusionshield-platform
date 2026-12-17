# SEIH read-only connector — development draft

## Status
Server-side connector and diagnostic coordinator are coded but not wired to an HTTP route, scheduler or production runtime. No machine has been contacted. Build and tests deferred per development direction.

## Deployment policy
The connector is disabled unless a trusted server-side ConnectorPolicy enables it. Approval must match tenant, facility, equipment, exact profile ID/version and canonical HTTPS endpoint. A deployment administrator must independently verify the machine and vendor contract. The approved IPv4 is pinned; vendor DNS is not resolved during requests. Only port 443 and GET are supported. TLS hostname verification remains required. No redirects, remote schema downloads or arbitrary user-entered URLs are executed. Private IPv4 is supported only under explicit approval for on-premises equipment. Network firewall/egress policy must independently restrict destinations and block metadata, loopback and other forbidden infrastructure. Pinned address checks alone are not a comprehensive network policy.

## Credentials
Supported methods: none, bearer token, X-API-Key. Resolve a scoped secret reference through a trusted server-side vault adapter. No actual vault implementation or credential-entry screen is included in this increment. Do not place credentials in profile JSON, logs, URLs or diagnostic results. Vendor-specific headers, OAuth and mTLS require additional adapters.

## Response processing
HTTPS response must be 2xx application/json with identity encoding. Limits: 10 seconds for HTTP request, 256 KiB response, 500 records. Object or array of objects accepted. Validate the entire batch against the supported schema and normalize using the exact approved profile revision. Reject invalid batches. Pressure reference (absolute/gauge) must be declared in approval and is returned with the batch. Do not interpret pressure as a clinical pass/fail criterion.

## Diagnostics
Internal ConnectionDiagnostics coordinator requires read and manage permissions. One active check per machine, 30-second per-machine cooldown, eight concurrent checks per process and bounded tracking state. Reports status, timestamp, elapsed time, sample count, classified failure and pressure reference. No raw response, credentials or samples in diagnostic summary. Distributed rate limiting and timeouts for policy/vault providers remain deployment requirements.

Failure categories: disabled, not-approved, credentials, timeout, transport, http-status, content-type, response-limit, invalid-response, internal. A successful diagnostic means validated records were received, not that the sterilizer or cycle is clinically safe.

## Acceptance
Verify no transport invocation on disabled policy, incorrect scope, stale binding, wrong destination or absent secret. Verify TLS hostname mismatch rejection, no redirects, bounded response and timeout, malformed response rejection, correct unit conversion, and sanitized diagnostic output. Verify firewall policy and secret provider separately. Test with synthetic transport before an approved vendor sandbox.

## Next
Implement binding lookup, explicit runtime composition, authenticated diagnostic route, GUI connection-check control, persistent connection status, polling configuration and safe ingestion. Add evidence linkage without automatic release, and validate actual vendor schema/sample provenance. No live activation or deployment before final verification.

## Persistent connection health increment
ConnectionService resolves the current equipment binding and immutable profile revision inside a scoped repository transaction, releases the write lock before network I/O and checks the binding again before persisting status. Rebinding clears the previous status. SQLite stores only the latest sanitized summary. The local preview explicitly injects a disabled connector; account deployment must explicitly supply a configured connection service. GUI supports status refresh and an administrator-triggered check. No scheduler, live activation or evidence persistence yet. A rebind to the identical revision during a check is not separately generation-tracked; add binding generation and audit history before production activation.
