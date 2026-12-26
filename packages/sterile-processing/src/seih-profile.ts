import { normalizeTelemetry, type MachineProfile, type TelemetryScope, type TelemetrySample } from "./seih-telemetry.js";

type JsonObject = Record<string, unknown>;
const forbidden = new Set(["__proto__", "prototype", "constructor"]);
const supported = new Set(["type", "properties", "required", "additionalProperties", "items", "description", "title", "$schema"]);
function object(v: unknown): v is JsonObject { return v !== null && typeof v === "object" && !Array.isArray(v); }
function fail(path: string, message: string): never { throw new Error(path + ": " + message); }

/** Deliberately bounded subset of JSON Schema; unsupported keywords fail closed. */
export function parseTelemetrySchema(text: string): JsonObject {
  if (text.length > 65536) throw new Error("Schema exceeds 64 Ki characters");
  const root: unknown = JSON.parse(text);
  let count = 0;
  function check(node: unknown, depth: number, path: string): void {
    if (++count > 512 || depth > 12) fail(path, "schema complexity limit");
    if (!object(node)) fail(path, "expected schema object");
    for (const key of Object.keys(node)) if (!supported.has(key)) fail(path, "unsupported keyword " + key);
    if (!["object", "array", "string", "number", "integer", "boolean", "null"].includes(String(node.type))) fail(path, "unsupported type");
    if (node.type === "object") {
      if (!object(node.properties)) fail(path, "properties required");
      if (node.additionalProperties !== undefined && typeof node.additionalProperties !== "boolean") fail(path, "additionalProperties must be boolean");
      const props = node.properties;
      if (node.required !== undefined && (!Array.isArray(node.required) || node.required.some(k => typeof k !== "string" || !Object.hasOwn(props, k)))) fail(path, "invalid required fields");
      for (const [key, child] of Object.entries(props)) {
        if (forbidden.has(key)) fail(path, "unsafe property");
        check(child, depth + 1, path + "." + key);
      }
    } else if (node.type === "array") {
      check(node.items, depth + 1, path + "[]");
    }
    if (node.type !== "object" && ["properties","required","additionalProperties"].some(k => Object.hasOwn(node,k))) fail(path, "object keyword on non-object");
    if (node.type !== "array" && Object.hasOwn(node,"items")) fail(path, "items on non-array");
  }
  check(root, 0, "$");
  if (!object(root) || root.type !== "object") throw new Error("Root must be an object schema");
  return root;
}
/** Only parsed JSON data should enter this validation boundary. */
export function validateTelemetryPayload(schema: JsonObject, payload: unknown): void {
  let count = 0;
  function check(node: JsonObject, value: unknown, path: string): void {
    if (++count > 20000) fail(path, "payload complexity limit");
    switch (node.type) {
      case "object": {
        if (!object(value)) fail(path, "expected object");
        const props = node.properties as JsonObject;
        for (const key of (node.required ?? []) as string[]) if (!Object.hasOwn(value,key)) fail(path, "missing " + key);
        for (const [key, child] of Object.entries(value)) {
          if (forbidden.has(key)) fail(path, "unsafe property");
          if (Object.hasOwn(props,key)) check(props[key] as JsonObject,child,path+"."+key);
          else if (node.additionalProperties === false) fail(path,"unexpected property " + key);
        }
        break;
      }
      case "array": if (!Array.isArray(value)) fail(path,"expected array"); else value.forEach((v,i)=>check(node.items as JsonObject,v,path+"["+i+"]")); break;
      case "number": if (typeof value !== "number" || !Number.isFinite(value)) fail(path,"expected finite number"); break;
      case "integer": if (typeof value !== "number" || !Number.isSafeInteger(value)) fail(path,"expected safe integer"); break;
      case "null": if (value !== null) fail(path,"expected null"); break;
      case "string": case "boolean": if (typeof value !== node.type) fail(path,"expected "+node.type); break;
      default: fail(path,"unsupported type");
    }
  }
  check(schema,payload,"$");
}
export interface ConnectionDraft {
  endpoint: string;
  authentication: "none" | "api-key" | "bearer";
}
export function validateConnectionDraft(draft: ConnectionDraft): void {
  if (draft.endpoint.length > 2048) throw new Error("Endpoint too long");
  const url = new URL(draft.endpoint);
  if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search) throw new Error("Use HTTPS without credentials, query parameters or fragments");
  if (!["none","api-key","bearer"].includes(draft.authentication)) throw new Error("Unsupported authentication");
  // Syntax validation only; never authorization to connect.
}
export function previewTelemetry(profile: MachineProfile, scope: TelemetryScope, schemaText: string, recordsText: string): TelemetrySample[] {
  if (recordsText.length > 262144) throw new Error("Sample exceeds 256 Ki characters");
  const schema = parseTelemetrySchema(schemaText);
  const records: unknown = JSON.parse(recordsText);
  if (!Array.isArray(records) || records.length < 1 || records.length > 500) throw new Error("Provide 1–500 sample records");
  return records.map(record => {
    validateTelemetryPayload(schema,record);
    return normalizeTelemetry(profile,scope,"simulation",record);
  });
}

/** Discover compatible scalar fields from the supported response schema. */
export function schemaFields(text: string): {path:string;type:string}[] {
  const root = parseTelemetrySchema(text);
  const result: {path:string;type:string}[] = [];
  function walk(node: JsonObject, path: string) {
    if (node.type === "object") {
      for (const [key, child] of Object.entries(node.properties as JsonObject)) {
        if (/^[A-Za-z0-9_-]{1,128}$/.test(key)) walk(child as JsonObject,path ? path+"."+key : key);
      }
    } else if (["string","number","integer"].includes(String(node.type))) result.push({path,type:String(node.type)});
  }
  walk(root,"");
  return result;
}
export interface SimulationProfileDraft {
  format: "tiger-seih-profile-v1";
  profile: MachineProfile;
  connection: ConnectionDraft;
  schema: string;
}
/** Export configuration only, never sample records or secrets. */
export function exportSimulationProfile(draft: SimulationProfileDraft): string {
  const {profile:p,connection:c,schema} = draft;
  validateConnectionDraft(c);
  const choices = schemaFields(schema);
  if (typeof p.id !== "string" || !p.id.trim() || p.id.length > 200 || !Number.isSafeInteger(p.version) || p.version < 1) throw new Error("Invalid profile identity");
  if (!["C","F"].includes(p.temperatureUnit) || !["kPa","bar","Pa"].includes(p.pressureUnit)) throw new Error("Unsupported units");
  const mapping = {} as Record<keyof MachineProfile["mapping"],string>;
  for (const field of ["cycleReference","timestamp","temperatureC","pressureKPa","phase"] as const) {
    const value = p.mapping[field];
    const match = choices.find(x=>x.path===value);
    const numeric = field==="temperatureC" || field==="pressureKPa";
    if (!match || (numeric ? !["number","integer"].includes(match.type) : match.type!=="string")) throw new Error("Incompatible mapping: "+field);
    mapping[field]=value;
  }
  return JSON.stringify({format:"tiger-seih-profile-v1",profile:{id:p.id,version:p.version,mapping,temperatureUnit:p.temperatureUnit,pressureUnit:p.pressureUnit},connection:{endpoint:c.endpoint,authentication:c.authentication},schema},null,2);
}
export function importSimulationProfile(text: string): SimulationProfileDraft {
  if (text.length > 150000) throw new Error("Profile too large");
  const value = JSON.parse(text) as SimulationProfileDraft;
  if (!value || value.format!=="tiger-seih-profile-v1") throw new Error("Unsupported profile format");
  return JSON.parse(exportSimulationProfile(value)) as SimulationProfileDraft;
}
