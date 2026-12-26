# SEIH API reference — development draft

Base: /api/v1/sterile/facilities/:facilityId/seih

All routes use the existing verified bearer authentication, active facility membership and sterile.core entitlement. GET requires seih:read; POST requires both seih:read and seih:manage. Scope is derived from authenticated identity, never request JSON. Repository injection is explicit; unconfigured services return 503. No browser cookie authentication is accepted by this service boundary.

## GET /profiles
Returns { "items": [...] } containing immutable profile revisions, scoped to the authenticated tenant and facility. Each revision contains id, version, configuration (portable profile JSON string), tenantId, facilityId, createdBy and createdAt. Current local storage rejects histories above 1000 rows; pagination remains pending.

## POST /profiles
JSON body:
{
  "configuration": "<portable tiger-seih-profile-v1 JSON string>",
  "expectedVersion": 0
}
Use expectedVersion 0 for creation, otherwise the latest known revision. The server allocates the next version. Returns 201 and the saved revision. Stale expected versions return 409. Invalid profile configuration returns 400. The configuration is for simulation only and does not authorize a network request. Do not include secrets or patient data.

## POST /bindings
JSON body:
{
  "equipmentId": "<registered equipment UUID>",
  "profileId": "<machine profile identifier>",
  "profileVersion": 1
}
Returns the scoped binding. Equipment and the exact profile revision must exist in the same facility. Missing resources return 404. Binding replaces the current association and appends an audit event inside the same database transaction. Binding does not activate machine communication.

## Operational notes
Request parser limit is 1 MB; profile import has a stricter 150000-character limit. Query parameters are rejected. Authentication failure: 401; insufficient permission: 403; facility mismatch: 404; invalid input: 400; oversized body: 413; unavailable dependency: 503. Unexpected failures return generic errors.

## Deployment status
Routes and permission vocabulary are implemented. Runtime composition, explicit role provisioning, browser adapter, UI persistence, production database adapter and end-to-end verification remain pending. No live connector, clinical evidence or release operations are exposed.

## Browser integration increment
The existing browser session adapter exposes canReadSeih and canManageSeih flags derived from explicit grants. The existing same-origin API client uses CSRF for writes and verifies returned tenant/facility scope. Local preview composition injects the SQLite profile repository; browser account composition accepts an explicit optional repository, which the account deployment must supply. Preview reviewer has manage permission; other fixture roles have read permission. Equipment selection additionally requires equipment:read. No live vendor communication is enabled. Build and test execution remain deferred.

## Connection health endpoints
GET /equipment/:id/status returns {connection: null | ConnectionStatus}; requires seih:read. POST /equipment/:id/check accepts an empty JSON object and requires seih:read and seih:manage. Both paths are relative to the SEIH base and use the registered equipment UUID. Check resolves the stored binding, not a client URL. A failed connector check returns a classified status, while missing equipment/binding returns 404, throttling or changed binding returns 409, and unconfigured service returns 503. Preview checks report disabled without network I/O. Browser mutations use existing CSRF protection.
