import {test} from "node:test";
import assert from "node:assert/strict";
import {createDemoServer} from "../demo/server.ts";
test("local demo HTTP round trip and cross-origin protection",async()=>{
 const server=createDemoServer();await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
 try{
  const address=server.address();if(!address||typeof address==="string")throw Error("Missing address");
  const base="http://127.0.0.1:"+address.port;
  assert.equal((await fetch(base+"/crm/accounts")).status,401);
  const home=await fetch(base);assert.equal(home.status,200);
  const cookie=home.headers.get("set-cookie")!.split(";")[0];
  const headers={cookie,"content-type":"application/json",origin:base};
  const list=await fetch(base+"/crm/accounts",{headers});assert.equal((await list.json()).total,2);
  const create=await fetch(base+"/crm/accounts",{method:"POST",headers,body:JSON.stringify({name:"Test Company",industry:"Industry"})});assert.equal(create.status,201);
  const a=await create.json();
  const detail=await fetch(base+"/crm/accounts/"+a.id,{headers});assert.equal((await detail.json()).account.name,"Test Company");
  assert.equal((await fetch(base+"/crm/accounts",{method:"POST",headers:{...headers,origin:"https://other.invalid"},body:"{}"})).status,403);
 }finally{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}
});
