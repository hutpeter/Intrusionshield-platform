import test from "node:test";
import assert from "node:assert/strict";
import { importReadOperations } from "../dist/seih-openapi.js";
import { MachineProfileRegistry } from "../dist/seih-registry.js";
import { demoSchema,demoMapping } from "../dist/seih-demo.js";
test("discovers GET JSON arrays using local component schemas, not POST",()=>{
 const response={responses:{"200":{content:{"application/json":{schema:{type:"array",items:{$ref:"#/components/schemas/Sample"}}}}}}};
 const doc={openapi:"3.1.0",paths:{"/cycles":{get:response,post:response}},components:{schemas:{Sample:JSON.parse(demoSchema)}}};
 const r=importReadOperations(JSON.stringify(doc));
 assert.equal(r.operations.length,1);
 assert.equal(r.operations[0].responseShape,"array");
 assert.deepEqual(JSON.parse(r.operations[0].schema),JSON.parse(demoSchema));
 doc.components.schemas.Sample={$ref:"https://example.invalid/schema"};
 assert.equal(importReadOperations(JSON.stringify(doc)).operations.length,0);
});
test("registry enforces scope, revisions, permissions and equipment association",async()=>{
 const rows=[],bindings=[];
 const repository={async transaction(s,work){
  const scoped=()=>rows.filter(r=>r.tenantId===s.tenantId&&r.facilityId===s.facilityId);
  return work({
   async latest(id){return scoped().filter(r=>r.id===id).at(-1)},
   async revision(id,v){return scoped().find(r=>r.id===id&&r.version===v)},
   async list(){return scoped()},async insert(r){rows.push(r)},
   async equipmentExists(id){return id==="machine-a"&&s.tenantId==="a"},async bind(b){bindings.push(b)}
  });
 }};
 const registry=new MachineProfileRegistry(repository);
 const a={scope:{tenantId:"a",facilityId:"f",actorId:"admin"},canRead:true,canManage:true};
 const b={...a,scope:{...a.scope,tenantId:"b"}};
 const draft={format:"tiger-seih-profile-v1",profile:{id:"demo",version:1,mapping:demoMapping,temperatureUnit:"C",pressureUnit:"kPa"},connection:{endpoint:"https://example.invalid/api",authentication:"none"},schema:demoSchema};
 assert.equal((await registry.save(a,draft,0)).version,1);
 await assert.rejects(registry.save(a,draft,0),/conflict/);
 assert.equal((await registry.save(a,draft,1)).version,2);
 assert.equal((await registry.list(b)).length,0);
 await assert.rejects(registry.save({...a,canManage:false},draft,2),/Forbidden/);
 await assert.rejects(registry.bind(b,"machine-a","demo",1),/not found/);
 assert.equal((await registry.bind(a,"machine-a","demo",1)).profileVersion,1);
 assert.equal(bindings.length,1);
});
