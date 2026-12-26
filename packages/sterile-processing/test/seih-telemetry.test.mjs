import test from "node:test";
import assert from "node:assert/strict";
import { normalizeTelemetry, replayTelemetry, readMappedValue } from "../dist/seih-telemetry.js";
const profile = { id: "demo", version: 1, temperatureUnit: "F", pressureUnit: "bar", mapping: {
  cycleReference: "cycle.id", timestamp: "time", temperatureC: "sensor.temp", pressureKPa: "sensor.pressure", phase: "cycle.phase"
}};
const scope = {tenantId:"tenant-a",facilityId:"facility-a",equipmentId:"machine-a"};
const sample = {tenantId:"untrusted",cycle:{id:"SIM-1",phase:"exposure"},time:"2026-12-16T12:00:00Z",sensor:{temp:273.2,pressure:2.1}};
test("maps nested fields, converts units and uses trusted scope", () => {
  const result = normalizeTelemetry(profile,scope,"live",sample);
  assert.equal(result.tenantId,"tenant-a");
  assert.equal(result.cycleReference,"SIM-1");
  assert.ok(Math.abs(result.temperatureC-134)<0.00001);
  assert.equal(result.pressureKPa,210);
  assert.equal(result.timestamp,"2026-12-16T12:00:00.000Z");
  assert.equal(result.profileVersion,1);
  assert.ok(Object.isFrozen(result));
  assert.equal("outcome" in result,false);
});
test("replay never emits live data", () => {
  const result = [...replayTelemetry(profile,scope,[sample,sample])];
  assert.equal(result.length,2);
  assert.ok(result.every(x=>x.origin==="simulation"));
});
test("rejects missing fields, malformed values and invalid units", () => {
  assert.throws(()=>normalizeTelemetry(profile,scope,"live",{}));
  assert.throws(()=>normalizeTelemetry(profile,scope,"live",{...sample,time:"yesterday"}));
  assert.throws(()=>normalizeTelemetry(profile,scope,"live",{...sample,sensor:{temp:"134",pressure:2}}));
  assert.throws(()=>normalizeTelemetry({...profile,pressureUnit:"psi"},scope,"live",sample));
  assert.throws(()=>normalizeTelemetry({...profile,version:0},scope,"live",sample));
});
test("mapping cannot traverse prototypes or execute accessors", () => {
  assert.throws(()=>readMappedValue({},"constructor.prototype"));
  assert.throws(()=>readMappedValue(Object.create({hidden:1}),"hidden"));
  assert.throws(()=>readMappedValue({get hidden(){throw new Error("executed")}},"hidden"),/Invalid payload property/);
});
