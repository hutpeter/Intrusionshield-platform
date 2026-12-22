# Ruby Privacy & Incident Management — React workbench v0.1

## Purpose and scope

Production-oriented React 19 / TypeScript / Vite frontend for the privacy incident and shared security detection engine APIs. It is a separately locked, independently buildable application in `apps/privacy-portal`. It does not replace the established core domain, permissions, repositories or workflow validation. The UI contains no operational fixture data.

### Delivered views
- Privacy overview with case totals, severity, lifecycle, deadline status, monthly reporting and priority work.
- Assigned work queue, incident register, confirmed breach register, next-deadline worklist, paging and supported query filters. Text search is explicitly limited to the current page.
- Case workspace: lifecycle advancement, versioned classification, assignment, notes, tasks, risk assessment, human decision and closure/review, obligations, notices, evidence custody/verification/hold/manifest, AI recommendations, detection links, timeline.
- Security alerts, alert review, governed detection rule revisions, synthetic simulation, separate approval, retirement and security audit.
- Responsive desktop/mobile layout with native dialogs, visible focus, loading/empty/error states and explicit permission checks. Full accessibility conformance is not yet certified.

## Original low-level embedding contract
See the v0.2 authenticated workspace checkpoint below for the current standalone integration. Read `src/client.ts` and `src/main.tsx`. Serve the built assets alongside the authenticated Ruby workspace on the same origin as `/api/v1/privacy/incidents` and `/api/v1/security/detection`. For direct trusted embedding, integrate the exported `mountPrivacyPortal(element, session)`.

The session contract contains identityLabel, tenantLabel, an array of scoped action permissions (e.g. privacy:create, privacy:assess, privacy:notice-approve, security:rule-draft, security:rule-approve), async getAccessToken() returning the current token or null, and signOut(). The host must unmount on logout or tenant/identity change before mounting another session. Without a host session the standalone build displays a sign-in boundary, not an anonymous case workspace. UI permission flags are presentation hints rather than a security boundary. The backend authenticates and authorizes each request, including tenant and case scope. The client attaches bearer authorization and strong If-Match case versions for commands, uses no-store and same-origin requests, rejects redirects, aborts superseded reads and does not automatically retry mutations. Tokens and case data are not persisted in browser storage.

Use existing Ruby authentication, RBAC/ABAC and token lifecycle; do not use the synthetic fixture for production. Configure HTTPS, CSP, security headers, redacted telemetry, tenant-aware storage, authorization policies and secrets using the Ruby deployment platform.

## Build and validation

From the repository root (Node 24, pnpm 11.20.0):
```sh
pnpm install --frozen-lockfile
pnpm --filter @intrusionshield/core build
pnpm --filter @intrusionshield/core test:privacy
pnpm --filter @intrusionshield/core test:security-detection
cd apps/privacy-portal
npm ci
npm run test
npm run build
npx playwright install chromium
npm run test:browser
```

For a local-only synthetic preview after the core and UI builds, run `npm run preview:synthetic` and open http://127.0.0.1:4389. The fixture binds loopback only and creates an ephemeral synthetic tenant and token; it uses actual in-memory core handlers but synthetic connectors, not production services. It is never included in the production bundle. Browser acceptance covers dashboard, creation, transition, classification, AI history, breach register, alert review, rule drafting, mobile overflow and sign-out. Client tests cover authorization/permissions errors, version headers and path restrictions. The dedicated GitHub Actions workflow builds and exercises core and frontend.

## Release conditions and limitations
- Live production host/session wiring and deployment are pending: the app is not yet a deployed product. Live compliance, DMS evidence inspection, connector registry, AI governance and notification handoff adapters must be configured and tested against production-equivalent infrastructure. No client-side legal decision or automatic external notification.
- The deadline worklist shows the next obligation per authorized case, not a global calendar of all obligations. Case tabs show individual obligations. Evidence UI references governed document IDs; raw-file ingestion is the DMS responsibility. AI outputs remain advisory.
- No production SQL/database integration run in this frontend checkpoint; synthetic browser acceptance is not production assurance. Expand browser coverage across every approval and evidence state, test actual host permissions, tenancy, failure/recovery, accessibility, localization, performance and deployment before production release.
- Ruby Administration & Onboarding and Ruby Customer Service remain mandatory production go-live gates.

## Authenticated workspace checkpoint v0.2

The standalone entry now uses the trusted host `window.rubyWorkspaceIdentity` contract instead of injected client-side labels/permissions. The host provides `getAccessToken(): Promise<string|null>`, `subscribe(onChange): () => void` (synchronously notify on sign-out, identity or tenant change) and `signOut()`. In an existing React shell, use `mountAuthenticatedPrivacyWorkspace(element, identity)` and dispose on removal. The earlier low-level `mountPrivacyPortal(element, session)` remains for hosts that already enforce the session boundary; do not supply unverified client-side grants.

The frontend requests GET `/api/v1/privacy/workspace/session` using the current bearer token. The server derives identity, tenant, labels and RBAC action hints from verified token, active membership, entitlements and permission service. There are no caller-supplied tenant/identity parameters. Case/alert-specific ABAC and backend segregation of duties remain mandatory on every operation. Permission flags are not authorization. Navigation only shows sections for which the user has read/list/report grants. A host identity change invalidates the previous token getter and remounts all case state. A changed token is revalidated for identity and tenant before the client sends another request. The host must notify on scope and grant changes; do not silently switch identity or retain old state.

### Server integration
Use `createPrivacyWorkspace(ports)` from `@intrusionshield/core`, supplying the verified token service, live membership directory, entitlement registry, Ruby authorization service and case/security policies. The return object contains `privacyAccess` (also assignment eligibility) and `securityAccess`. Construct IncidentService and SecurityDetectionEngine with these exact adapters, then mount `workspace.handler(incidentService, detectionEngine, evidencePort)` at the workspace session, privacy incident and security detection API routes. The adapter expects a Fetch API Request/Response bridge; gateway routing must preserve method, body and bearer header without accepting tenant identity from request body/query. Use a real trusted host session implementation and SQL repositories. No live authentication token validates in the fixture; no production account or tenant was created. The existing branch's authentication service is a placeholder and its API gateway only exposes health; deployment-specific integration into the actual Ruby Admin Portal/authentication service must be performed on their verified baseline. Do not bypass these dependencies with a homemade token issuer.

### Acceptance and CI
The loopback synthetic host now uses the real Ruby access adapters plus distinct investigator, privacy officer, machine and read-only second-tenant principals. Its browser test additionally exercises automatic detection → human signal review → triage/classification → containment → investigation/task → assessment → independently approved determination → synthetic obligation approval/fulfillment → remediation → lessons → closure, with auditable history. No notification is dispatched. It verifies the second tenant cannot see the first tenant's case and the investigator cannot directly approve the determination. Six client tests cover token binding, invalidation, denial and optimistic concurrency. Browser validation uses synthetic connectors and repositories, not live authentication or external services. The CI workflow pins Ubuntu 24.04 to resolve the unsupported Ubuntu 26.04 runner for Playwright 1.57 and upgrades Vite to 7.3.8; record current audit/build/CI status before deploying.

## Governed connector checkpoint
See [SECURITY-CONNECTORS.md](SECURITY-CONNECTORS.md) for source-event contracts, enrollment, runtime composition, health and operational limits.

## Admin Portal integration checkpoint

The relative-assets production bundle supports serving at /privacy-workspace/. The actual Athena account-administration baseline now has a separate integration branch, feature/ruby-privacy-admin-integration, which mounts the privacy workspace under its existing Security navigation item and reuses AuthProvider's accessToken, identity, and logout. No second login or persistent credential storage is introduced. Publish dist/ at /privacy-workspace/ (including ruby-privacy-host.js); route authenticated workspace, privacy case and detection API prefixes to the privacy workspace composition. The same-origin iframe keeps portal styling isolated. The public bridge checks the exact frame origin/path before setting a revocable in-memory credential getter, and disposes when navigation/session changes; the server still derives tenant, identity and grants from verified token. Use HTTPS, CSP frame-ancestors 'self', same-origin static assets and a trusted gateway. The separate branches are intentionally not merged; deploy compatible revisions together.

The loopback demo at http://127.0.0.1:4389/embedded uses the identical iframe bridge and synthetic identities, explicit sign-in selection, separate investigator/officer, second tenant and same-origin real API handlers. Playwright now exercises the embedded workflow by default. It checks automatic detection through the enrolled connector, classification, review, risk, independent approval, synthetic obligation fulfillment, corrective action, closure, timeline, connector health, mobile layout, tenant denial and sign-out. Set RUBY_DIRECT_PREVIEW=1 for the original standalone acceptance path. The demonstration has no live patient data, external recipient delivery or production credentials.
