/**
 * SEIH foundation: pure read-only telemetry normalization.
 * No network access, persistence, or clinical release authority.
 */
export type TelemetryField = "cycleReference" | "timestamp" | "temperatureC" | "pressureKPa" | "phase";
export type Mapping = Readonly<Record<TelemetryField, string>>;
export interface MachineProfile {
  readonly id: string;
  readonly version: number;
  readonly mapping: Mapping;
  readonly temperatureUnit: "C" | "F";
  readonly pressureUnit: "kPa" | "bar" | "Pa";
}
export interface TelemetryScope {
  readonly tenantId: string;
  readonly facilityId: string;
  readonly equipmentId: string;
}
export interface TelemetrySample extends TelemetryScope {
  readonly profileId: string;
  readonly profileVersion: number;
  readonly origin: "simulation" | "live";
  readonly cycleReference: string;
  readonly timestamp: string;
  readonly temperatureC: number;
  readonly pressureKPa: number;
  readonly phase: string;
}
const forbidden = new Set(["__proto__", "constructor", "prototype"]);
/** Deliberately restricted dotted paths; no expressions or executable code. */
export function readMappedValue(payload: unknown, path: string): unknown {
  const parts = path.split(".");
  if (parts.length > 16 || parts.some(p => !/^[A-Za-z0-9_-]{1,128}$/.test(p) || forbidden.has(p)))
    throw new Error("Invalid mapping path");
  let current: unknown = payload;
  for (const part of parts) {
    if (current === null || typeof current !== "object" || !Object.hasOwn(current, part))
      throw new Error("Missing mapped field: " + path);
    const descriptor = Object.getOwnPropertyDescriptor(current, part);
    if (!descriptor || !("value" in descriptor)) throw new Error("Invalid payload property");
    current = descriptor.value;
  }
  return current;
}
function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > 256)
    throw new Error("Invalid " + field);
  return value;
}
function finiteNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Invalid " + field);
  return value;
}
/** Caller must obtain scope from authenticated server context, never vendor payload. */
export function normalizeTelemetry(profile: MachineProfile, scope: TelemetryScope, origin: TelemetrySample["origin"], payload: unknown): TelemetrySample {
  requiredString(scope.tenantId, "tenantId");
  requiredString(scope.facilityId, "facilityId");
  requiredString(scope.equipmentId, "equipmentId");
  requiredString(profile.id, "profileId");
  if (!Number.isSafeInteger(profile.version) || profile.version < 1) throw new Error("Invalid profile version");
  if (origin !== "live" && origin !== "simulation") throw new Error("Invalid origin");
  if (profile.temperatureUnit !== "C" && profile.temperatureUnit !== "F") throw new Error("Invalid temperature unit");
  if (!["kPa", "bar", "Pa"].includes(profile.pressureUnit)) throw new Error("Invalid pressure unit");
  const read = (field: TelemetryField) => readMappedValue(payload, profile.mapping[field]);
  const timestamp = requiredString(read("timestamp"), "timestamp");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(timestamp) || !Number.isFinite(Date.parse(timestamp)))
    throw new Error("Invalid timestamp");
  const temp = finiteNumber(read("temperatureC"), "temperature");
  const pressure = finiteNumber(read("pressureKPa"), "pressure");
  const temperatureC = profile.temperatureUnit === "F" ? (temp - 32) * 5 / 9 : temp;
  const pressureKPa = profile.pressureUnit === "bar" ? pressure * 100 : profile.pressureUnit === "Pa" ? pressure / 1000 : pressure;
  if (!Number.isFinite(temperatureC) || !Number.isFinite(pressureKPa)) throw new Error("Invalid converted measurement");
  return Object.freeze({
    tenantId: scope.tenantId, facilityId: scope.facilityId, equipmentId: scope.equipmentId,
    profileId: profile.id, profileVersion: profile.version, origin,
    cycleReference: requiredString(read("cycleReference"), "cycleReference"),
    timestamp: new Date(timestamp).toISOString(),
    temperatureC, pressureKPa, phase: requiredString(read("phase"), "phase"),
  });
}
/** Finite deterministic replay; always simulation, never clinical evidence. */
export function* replayTelemetry(profile: MachineProfile, scope: TelemetryScope, records: readonly unknown[]): Generator<TelemetrySample> {
  for (const record of records) yield normalizeTelemetry(profile, scope, "simulation", record);
}
