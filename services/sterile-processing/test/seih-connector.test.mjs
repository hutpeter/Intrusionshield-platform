import test from "node:test";
import assert from "node:assert/strict";
import { MachineConnector } from "../dist/seih-connector.js";
import { demoSchema,demoMapping,demoRecords } from "@intrusionshield/sterile-processing/seih-demo";
const scope={tenantId:"t",facilityId:"f",actorId:"a"};
const binding={tenantId:"t",facilityId:"f",equipmentId:"e",profileId:"p",profileVersion:1};
const endpoint="https://sterilizer.example.com/api/cycles";
const revision={tenantId:"t",facilityId:"f",id:"p",version:1,createdBy:"a",createdAt:"2026-12-16T00:00:00Z",configuration:JSON.stringify({format:"tiger-seih-profile-v1",profile:{id:"p",version:1,mapping:demoMapping,temperatureUnit:"C",pressureUnit:"kPa"},connection:{endpoint,authentication:"bearer"},schema:demoSchema})};
const approval={...binding,endpoint,pinnedAddress:"192.168.10.20",secretReference:"vault-machine",pressureReference:"absolute"};
const policy={enabled:true,async approve(){return approval},async resolveSecret(){return "fixture-secret"}};
test("disabled and cross-tenant requests never reach transport",async()=>{
 let calls=0;const transport=async()=>{calls++;return demoRecords};
 await assert.rejects(new MachineConnector({...policy,enabled:false},transport).poll(scope,binding,revision),/disabled/);
 await assert.rejects(new MachineConnector(policy,transport).poll({...scope,tenantId:"other"},binding,revision),/not-approved/);
 assert.equal(calls,0);
});
test("approved read operation normalizes data without returning credentials",async()=>{
 const connector=new MachineConnector(policy,async input=>{
  assert.equal(input.address,approval.pinnedAddress);assert.equal(input.authorization,"Bearer fixture-secret");
  return demoRecords;
 });
 const result=await connector.poll(scope,binding,revision);
 assert.equal(result.samples.length,6);
 assert.ok(result.samples.every(x=>x.origin==="live"&&x.equipmentId==="e"));
 assert.equal(result.pressureReference,"absolute");
 assert.ok(!JSON.stringify(result).includes("fixture-secret"));
});
test("rejects missing credentials, unapproved destinations and invalid payloads",async()=>{
 const noCall=async()=>{assert.fail("transport must not execute")};
 await assert.rejects(new MachineConnector({...policy,resolveSecret:async()=>undefined},noCall).poll(scope,binding,revision),/credentials/);
 await assert.rejects(new MachineConnector({...policy,approve:async()=>({...approval,pinnedAddress:"169.254.169.254"})},noCall).poll(scope,binding,revision),/not-approved/);
 await assert.rejects(new MachineConnector(policy,async()=>"[{}]").poll(scope,binding,revision),/invalid-response/);
});
