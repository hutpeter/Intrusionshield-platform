import {test} from "node:test";
import assert from "node:assert/strict";
import {CustomerDirectory} from "../src/accounts.ts";
import {DirectoryService,type VerifiedContext} from "../src/service.ts";
import {createCrmHandler} from "../src/http.ts";
import {FieldCrmService,MemoryFieldRepository} from "../src/field-crm.ts";
import {createDemoServer} from "../demo/server.ts";

const activityPath="/crm/accounts/company/field-activities";
const leadPath="/crm/field/leads";
const meeting={kind:"meeting",occurredAt:"2026-12-20T14:15:00.000Z",notes:"Agree pilot timeline"};
function setup(){
 const directory=new CustomerDirectory();
 for(const tenant of ["a","b"])directory.createAccount(tenant,{id:"company",name:"Tenant company",industry:"Technology"});
 directory.createAccount("a",{id:"other",name:"Other account",industry:"Technology"});
 const contexts:Record<string,VerifiedContext> = Object.fromEntries(["a","b"].map(tenant=>[tenant,{
  tenantId:tenant,actorId:"rep-"+tenant,kind:"user",permissions:["crm.accounts.read","crm.field.read","crm.field.write","crm.leads.create"]
 }]));
 const handler=createCrmHandler(new DirectoryService(directory),async req=>{
  const scenario=req.headers.get("authorization");
  if(scenario==="no-permission")return {...contexts.a,permissions:["crm.accounts.read"]};
  if(scenario==="service")return {...contexts.a,kind:"service"};
  return scenario===null?undefined:contexts[scenario];
 },new FieldCrmService(directory,new MemoryFieldRepository()));
 return (path:string,method="GET",actor:string|null="a",body?:unknown)=>handler(new Request("http://localhost"+path,{
  method,headers:{"Content-Type":"application/json",...(actor?{authorization:actor}:{})},
  ...(body===undefined?{}:{body:JSON.stringify(body)})
 }));
}
test("records scoped meetings and visits, updates meeting note and rejects stale versions",async()=>{
 const call=setup();
 const m=await call(activityPath,"POST","a",meeting);
 assert.equal(m.status,201);
 assert.equal(m.headers.get("cache-control"),"no-store");
 const first=await m.json(); assert.equal(first.actorId,"rep-a"); assert.equal(first.version,1);
 const v=await call(activityPath,"POST","a",{...meeting,kind:"visit",notes:"Site walk-through"});
 assert.equal(v.status,201); const visit=await v.json();
 const p=await call(activityPath+"/"+first.id,"PATCH","a",{version:1,notes:"Revised pilot timeline"});
 assert.equal(p.status,200); assert.equal((await p.json()).version,2);
 assert.equal((await call(activityPath+"/"+first.id,"PATCH","a",{version:1,notes:"Stale edit"})).status,409);
 assert.equal((await call(activityPath+"/"+visit.id,"PATCH","a",{version:1,notes:"Not a meeting"})).status,404);
 assert.equal((await call("/crm/accounts/other/field-activities/"+first.id,"PATCH","a",{version:2,notes:"Wrong account"})).status,404);
 const {items}=await (await call(activityPath)).json();
 assert.equal(items.length,2); assert.equal(items.find((i:{id:string})=>i.id===first.id).notes,"Revised pilot timeline");
});
test("rejects missing or wrong-role auth, ignores forged actor fields, isolates identical account IDs across tenants",async()=>{
 const call=setup();
 assert.equal((await call(activityPath,"GET",null)).status,401);
 assert.equal((await call(activityPath,"POST","no-permission",meeting)).status,403);
 assert.equal((await call(activityPath,"POST","service",meeting)).status,403);
 const first=await (await call(activityPath,"POST","a",{...meeting,actorId:"forged",tenantId:"b"})).json();
 assert.equal(first.actorId,"rep-a");
 assert.deepEqual((await (await call(activityPath,"GET","b")).json()).items,[]);
 assert.equal((await call(activityPath+"/"+first.id,"PATCH","b",{version:1,notes:"Wrong tenant"})).status,404);
 assert.equal((await call("/crm/accounts/other/field-activities","GET","b")).status,404);
 assert.equal((await call(activityPath,"POST","a",{...meeting,occurredAt:"2026-02-31T00:00:00.000Z"})).status,400);
});
test("accepts manually reviewed conference lead and prevents same-tenant duplicate email",async()=>{
 const call=setup();
 const lead={name:"Test Lead",organization:"Synthetic Company",email:"Lead@example.invalid",event:"Demo conference"};
 const created=await call(leadPath,"POST","a",lead); assert.equal(created.status,201);
 assert.equal((await created.json()).event,"Demo conference");
 assert.equal((await call(leadPath,"POST","a",{...lead,email:lead.email.toLowerCase()})).status,409);
 assert.equal((await call(leadPath,"POST","b",lead)).status,201);
 assert.equal((await call(leadPath,"POST","a",{...lead,email:"no email"})).status,400);
 assert.equal((await call(leadPath,"POST","no-permission",lead)).status,403);
});
test("demo portal HTTP entry uses existing local session and origin protection for field writes",async()=>{
 const server=createDemoServer();
 await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
 try{
  const address=server.address();
  if(!address||typeof address==="string")throw Error("Missing address");
  const base="http://127.0.0.1:"+address.port;
  const home=await fetch(base);
  assert.equal(home.status,200);assert.match(await home.text(),/assets\/demo\/entry\.js/);
  const cookie=home.headers.get("set-cookie")!.split(";")[0];
  const path=base+"/crm/accounts/hospital/field-activities";
  const init={method:"POST",body:JSON.stringify(meeting)};
  assert.equal((await fetch(path,{...init,headers:{origin:base,"Content-Type":"application/json"}})).status,401);
  assert.equal((await fetch(path,{...init,headers:{cookie,origin:"https://unauthorized.invalid","Content-Type":"application/json"}})).status,403);
  assert.equal((await fetch(path,{...init,headers:{cookie,origin:base,"Content-Type":"application/json"}})).status,201);
  assert.equal((await (await fetch(path,{headers:{cookie}})).json()).items[0].notes,meeting.notes);
 }finally{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}
});
