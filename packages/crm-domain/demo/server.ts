import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {randomBytes,timingSafeEqual} from "node:crypto";
import {CustomerDirectory} from "../src/accounts.ts";
import {DirectoryService,type VerifiedContext} from "../src/service.ts";
import {createCrmHandler} from "../src/http.ts";

const origin="http://127.0.0.1";
const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ruby CRM demo</title><link rel="stylesheet" href="/customer360.css"></head><body><p style="padding:1rem">Local demonstration only · Synthetic data · Changes reset on restart</p><div id="app"></div><script type="module" src="/assets/demo/entry.js"></script></body></html>';
export function createDemoServer(){
 const repo=new CustomerDirectory();
 const tenant="demo";
 repo.createAccount(tenant,{id:"hospital",name:"Northview Healthcare",industry:"Healthcare"});
 repo.createAccount(tenant,{id:"energy",name:"Maple Energy Services",industry:"Energy"});
 repo.createManualContact(tenant,{id:"contact-1",accountId:"hospital",displayName:"Demo Contact",email:"demo@example.invalid"});
 const ctx:VerifiedContext={tenantId:tenant,actorId:"demo-user",kind:"user",permissions:["crm.accounts.read","crm.accounts.create","crm.accounts.update","crm.contacts.read","crm.contacts.create"]};
 const secret=randomBytes(32).toString("hex");
 const authenticated=(cookie:string)=>{const token=cookie.split(";").map(x=>x.trim()).find(x=>x.startsWith("crm_demo="))?.slice(9)??"";return token.length===secret.length&&timingSafeEqual(Buffer.from(token),Buffer.from(secret));};
 const handler=createCrmHandler(new DirectoryService(repo),async request=>authenticated(request.headers.get("cookie")??"")?ctx:undefined);
 return createServer(async(req,res)=>{
  res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");
  res.setHeader("Content-Security-Policy","default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'");
  try{
   const address=req.socket.localPort;const base=origin+":"+address;
   if(req.headers.host!=="127.0.0.1:"+address){res.writeHead(403).end();return;}
   const url=new URL(req.url??"/",base);
   if(url.origin!==base){res.writeHead(403).end();return;}
   if(req.method==="GET"&&url.pathname==="/"){res.setHeader("Set-Cookie","crm_demo="+secret+"; HttpOnly; SameSite=Strict; Path=/");res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"}).end(html);return;}
   if(req.method==="GET"&&(url.pathname==="/assets/demo/entry.js"||url.pathname==="/assets/src/customer360-app.js"||url.pathname==="/customer360.css")){
    const file=url.pathname==="/customer360.css"?new URL("../src/customer360.css",import.meta.url):url.pathname==="/assets/demo/entry.js"?new URL("./build/demo/entry.js",import.meta.url):new URL("./build/src/customer360-app.js",import.meta.url);
    const bytes=await readFile(file);res.writeHead(200,{"Content-Type":url.pathname.endsWith(".js")?"text/javascript; charset=utf-8":"text/css; charset=utf-8"}).end(bytes);return;
   }
   if(!url.pathname.startsWith("/crm/")){res.writeHead(404).end();return;}
   if(req.method!=="GET"&&req.headers.origin!==base){res.writeHead(403).end();return;}
   const chunks:Buffer[]=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>16384){res.writeHead(413).end();return;}chunks.push(chunk);}
   const headers=new Headers();for(const [k,v] of Object.entries(req.headers)){if(typeof v==="string")headers.set(k,v);}
   const response=await handler(new Request(url,{method:req.method,headers,...(req.method!=="GET"&&req.method!=="HEAD"?{body:Buffer.concat(chunks)}:{})}));
   res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
  }catch{if(!res.headersSent)res.writeHead(500);res.end();}
 });
}
