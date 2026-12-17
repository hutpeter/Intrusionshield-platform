import test from "node:test";
import assert from "node:assert/strict";
import { previewTelemetry, parseTelemetrySchema, validateConnectionDraft } from "../dist/seih-profile.js";
import { demoSchema, demoMapping, demoRecords } from "../dist/seih-demo.js";
const profile={id:"demo",version:1,mapping:demoMapping,temperatureUnit:"C",pressureUnit:"kPa"};
const scope={tenantId:"simulation",facilityId:"simulation",equipmentId:"simulation"};
test("validates and maps synthetic records",()=>{
 const samples=previewTelemetry(profile,scope,demoSchema,demoRecords);
 assert.equal(samples.length,6);
 assert.equal(samples[2].temperatureC,134);
 assert.ok(samples.every(x=>x.origin==="simulation"));
});
test("rejects invalid payloads and unsupported schema keywords",()=>{
 assert.throws(()=>previewTelemetry(profile,scope,demoSchema,"[{}]"));
 assert.throws(()=>parseTelemetrySchema('{"type":"object","properties":{},"$ref":"https://example.invalid"}'));
 assert.throws(()=>parseTelemetrySchema('{"type":"object","properties":{"__proto__":{"type":"string"}}}'));
 assert.throws(()=>previewTelemetry(profile,scope,demoSchema,"[]"));
});
test("validates endpoint syntax without making connections",()=>{
 assert.doesNotThrow(()=>validateConnectionDraft({endpoint:"https://example.invalid/api",authentication:"none"}));
 for(const endpoint of ["http://example.invalid","https://user:secret@example.invalid","https://example.invalid/?key=secret"])
 assert.throws(()=>validateConnectionDraft({endpoint,authentication:"none"}));
});

test("discovers scalar schema fields and round trips portable profiles",async()=>{
 const {schemaFields,exportSimulationProfile,importSimulationProfile}=await import("../dist/seih-profile.js");
 assert.ok(schemaFields(demoSchema).some(x=>x.path==="sensor.temperature"&&x.type==="number"));
 const draft={format:"tiger-seih-profile-v1",profile,connection:{endpoint:"https://example.invalid/api",authentication:"none"},schema:demoSchema};
 const encoded=exportSimulationProfile({...draft,records:demoRecords,secret:"not-exported"});
 assert.deepEqual(importSimulationProfile(encoded),draft);
 assert.ok(!encoded.includes("not-exported"));
 assert.throws(()=>exportSimulationProfile({...draft,profile:{...profile,mapping:{...profile.mapping,temperatureC:"cycle.id"}}}));
 assert.throws(()=>importSimulationProfile('{"format":"unknown"}'));
});
