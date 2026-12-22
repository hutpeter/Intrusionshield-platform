# Ruby Privacy & Incident Management — React workbench v0.1

## Purpose and scope

Production-oriented React 19 / TypeScript / Vite frontend for the privacy incident and shared security detection engine APIs. It is a separately locked, independently buildable application in `apps/privacy-portal`. It does not replace the established core domain, permissions, repositories or workflow validation. The UI contains no operational fixture data.

### Delivered views
- Privacy overview with case totals, severity, lifecycle, deadline status, monthly reporting and priority work.
- Assigned work queue, incident register, confirmed breach register, next-deadline worklist, paging and supported query filters. Text search is explicitly limited to the current page.
- Case workspace: lifecycle advancement, versioned classification, assignment, notes, tasks, risk assessment, human decision and closure/review, obligations, notices, evidence custody/verification/hold/manifest, AI recommendations, detection links, timeline.
- Security alerts, alert review, governed detection rule revisions, synthetic simulation, separate approval, retirement and security audit.
- Responsive desktop/mobile layout with native dialogs, visible focus, loading/empty/error states and explicit permission checks. Full accessibility conformance is not yet certified.

## Integration contract
Read `src/client.ts` and `src/main.tsx`. Serve the built assets alongside the authenticated Ruby workspace on the same origin as `/api/v1/privacy/incidents` and `/api/v1/security/detection`. Before loading the entry bundle, the trusted host supplies `window.rubyPrivacySession` or integrates the exported `mountPrivacyPortal(element, session)`.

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
- Production host/session wiring and deployment are pending: the app is not yet a deployed product. Live compliance, DMS evidence inspection, connector registry, AI governance and notification handoff adapters must be configured and tested against production-equivalent infrastructure. No client-side legal decision or automatic external notification.
- The deadline worklist shows the next obligation per authorized case, not a global calendar of all obligations. Case tabs show individual obligations. Evidence UI references governed document IDs; raw-file ingestion is the DMS responsibility. AI outputs remain advisory.
- No production SQL/database integration run in this frontend checkpoint; synthetic browser acceptance is not production assurance. Expand browser coverage across every approval and evidence state, test actual host permissions, tenancy, failure/recovery, accessibility, localization, performance and deployment before production release.
- Ruby Administration & Onboarding and Ruby Customer Service remain mandatory production go-live gates.
