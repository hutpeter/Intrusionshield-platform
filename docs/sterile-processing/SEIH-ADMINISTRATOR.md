# Equipment Integration Hub — administrator guide (development draft)
Status: simulation workspace implemented, not yet built or tested. Live equipment connectivity is disabled.

## Onboard a machine type
1. Sign into the Tiger development environment and choose Equipment integration (simulation).
2. Enter a descriptive machine profile name, version, HTTPS endpoint and authentication method. Do not enter credentials or query-string tokens. Endpoint validation is syntactic only.
3. Paste a JSON Schema response definition or paste an OpenAPI 3.0/3.1 JSON document and discover supported GET responses. Select the response; confirm the endpoint independently. No vendor server is contacted.
4. Paste an array of 1–500 synthetic response records. For a single-object response, wrap the example object in an array for replay.
5. Map cycle reference, timestamp, temperature, pressure and phase using the compatible source-field dropdowns. Select source units (C/F and kPa/bar/Pa). Confirm whether vendor pressure is absolute or gauge before any live implementation; unit conversion does not resolve that distinction.
6. Validate. Start replay and inspect the sample count, table, temperature and pressure trends. Adjust replay speed as required. Stop terminates replay; Start begins from the first record.
7. Export the portable profile JSON and retain it in an approved configuration repository. Import it to reuse the mapping and schema; provide sample records again. The portable format does not include credentials or sample payloads. Do not put secrets or personal data in schema descriptions or endpoint paths.

## Example
Use the preloaded fictional steam sterilizer fixture, with cycle.id, time, sensor.temperature, sensor.pressure, cycle.phase mapped to the five canonical fields. Example endpoint uses the reserved .invalid domain. The six readings are synthetic, not manufacturer data or evidence of a valid cycle.

## Supported schema subset
Object properties, required fields, boolean additionalProperties, arrays, string/number/integer/boolean/null types and descriptive metadata. Nested scalar fields are discoverable; array traversal for individual field mapping is not supported. Unsupported keywords fail closed. OpenAPI import accepts JSON, explicit 2xx application/json GET response schemas and bounded local components/schemas references. Remote references, recursive definitions, YAML and arbitrary schema compositions are not supported.

## Troubleshooting
- Unsupported response: inspect importer warnings and obtain a compatible response schema from the vendor.
- Missing/incompatible mapping: select a schema field of the correct type.
- Invalid timestamp: provide ISO 8601 with explicit timezone.
- Invalid endpoint: use HTTPS without embedded credentials, query parameters or fragments.
- No stream: validate records first; editing the configuration invalidates previous validation.
- Never use a simulation result as clinical evidence or a release decision.

## Central profile registry
Domain logic and local SQLite adapter are under development. Central save/list/bind endpoints and GUI integration are not yet available. Profile revisions are immutable, scoped to tenant/facility, and equipment bindings reference an exact version. Binding changes record actor and time. Production persistence, role provisioning and operational validation remain pending.

## Central registry interface — next increment
In the local preview, sign in as reviewer to manage integration profiles; other fixture roles can read. In account mode, grants must be explicitly provisioned. Select Load saved profiles, choose a revision to edit, or choose New profile mode and a unique name. Save configuration revision creates an immutable server revision; a stale revision produces a conflict, so reload and reconcile before retrying. Load registered equipment (requires equipment:read), select a machine and assign the selected saved revision. Unsaved editor changes are not assigned. Profile save and binding do not authorize machine connectivity. Re-enter synthetic samples before replaying a loaded revision. Registry access is independent of clinical release permission. These controls are coded but not yet verified.

## Connection checks
Select registered equipment in the central registry, assign a saved profile if needed, then select Refresh connection status or Check connection. The display shows the saved profile revision, check time, duration, validated sample count and sanitized failure category. The local preview always reports disabled; only an explicitly approved live deployment can connect. A successful check is not evidence of clinical safety or a release decision. Reassignment clears prior status.
