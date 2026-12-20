import {randomUUID} from "node:crypto";
import type {DirectoryService,VerifiedContext} from "./service.ts";
import {FieldCrmError,type FieldCrmService} from "./field-crm.ts";
export type Authenticate=(request:Request)=>Promise<VerifiedContext|undefined>;
const reply=(status:number,body:unknown)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
class BadRequest extends Error {}
async function body(request:Request):Promise<Record<string,unknown>>{
 if(!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))throw new BadRequest();
 const reader=request.body?.getReader();if(!reader)throw new BadRequest();
 const chunks:Uint8Array[]=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>16384){await reader.cancel();throw new BadRequest();}chunks.push(value);}}finally{reader.releaseLock();}
 try{const v=JSON.parse(Buffer.concat(chunks).toString("utf8"));if(!v||typeof v!=="object"||Array.isArray(v))throw new BadRequest();return v;}catch{throw new BadRequest();}
}
function str(v:unknown,max=300):string{if(typeof v!=="string"||!v.trim()||v.length>max)throw new BadRequest();return v.trim();}
function int(v:string|null,fallback:number,max:number):number{if(v===null)return fallback;if(!/^\d+$/.test(v))throw new BadRequest();const n=Number(v);if(!Number.isSafeInteger(n)||n>max)throw new BadRequest();return n;}
/** Fetch API route adapter. Authentication must verify token, tenant membership and entitlements server-side. */
export function createCrmHandler(service:DirectoryService,authenticate:Authenticate,field?:FieldCrmService){
 return async(request:Request):Promise<Response>=>{
  try{
   const ctx=await authenticate(request);if(!ctx)return reply(401,{error:"unauthenticated"});
   if(ctx.kind!=="user")return reply(403,{error:"forbidden"});
   const url=new URL(request.url);const path=url.pathname;
   if(path==="/crm/accounts"&&request.method==="GET"){
    const q=url.searchParams.get("q")??"";if(q.length>300)throw new BadRequest();
    const limit=int(url.searchParams.get("limit"),50,100);if(limit<1)throw new BadRequest();
    return reply(200,await service.search(ctx,q,int(url.searchParams.get("offset"),0,1000000),limit));
   }
   if(path==="/crm/accounts"&&request.method==="POST"){
    const b=await body(request);
    return reply(201,await service.createAccount(ctx,{id:randomUUID(),name:str(b.name),industry:str(b.industry),...(b.parentId!==undefined?{parentId:str(b.parentId,128)}:{})}));
   }
   if(field&&path==="/crm/field/leads"&&request.method==="POST"){
    const b=await body(request);
    if(b.email!==undefined&&typeof b.email!=="string")throw new BadRequest();
    const email=typeof b.email==="string"&&b.email.trim()?str(b.email):undefined;
    if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new BadRequest();
    return reply(201,await field.addLead(ctx,{name:str(b.name),organization:str(b.organization),
     event:str(b.event),...(email?{email}:{})}));
   }
   const activity=/^\/crm\/accounts\/([^/]+)\/field-activities(?:\/([^/]+))?$/.exec(path);
   if(field&&activity){
    let accountId:string;let activityId:string|undefined;
    try{accountId=str(decodeURIComponent(activity[1]),128);activityId=activity[2]?str(decodeURIComponent(activity[2]),128):undefined;}catch{throw new BadRequest();}
    if(!activityId&&request.method==="GET")return reply(200,{items:await field.listActivities(ctx,accountId)});
    if(!activityId&&request.method==="POST"){
     const b=await body(request),occurredAt=str(b.occurredAt,24);
     const when=new Date(occurredAt);
     if((b.kind!=="meeting"&&b.kind!=="visit")||!Number.isFinite(when.getTime())||when.toISOString()!==occurredAt)throw new BadRequest();
     return reply(201,await field.addActivity(ctx,accountId,{kind:b.kind,occurredAt,notes:str(b.notes,2500)}));
    }
    if(activityId&&request.method==="PATCH"){
     const b=await body(request);
     if(typeof b.version!=="number"||!Number.isSafeInteger(b.version)||b.version<1)throw new BadRequest();
     return reply(200,await field.updateMeeting(ctx,accountId,activityId,b.version,str(b.notes,2500)));
    }
   }
   const detail=/^\/crm\/accounts\/([^/]+)$/.exec(path);
   if(detail){let accountId:string;try{accountId=str(decodeURIComponent(detail[1]),128);}catch{throw new BadRequest();}
    if(request.method==="GET"){const result=await service.customer360(ctx,accountId);return result?reply(200,result):reply(404,{error:"not_found"});}
    if(request.method==="PATCH"){const b=await body(request);const result=await service.updateAccount(ctx,accountId,{name:str(b.name),industry:str(b.industry)});return result?reply(200,result):reply(404,{error:"not_found"});}
   }
   const match=/^\/crm\/accounts\/([^/]+)\/contacts$/.exec(path);
   if(match){let accountId:string;try{accountId=str(decodeURIComponent(match[1]),128);}catch{throw new BadRequest();}
    if(request.method==="GET")return reply(200,await service.contacts(ctx,accountId));
    if(request.method==="POST"){const b=await body(request);const email=str(b.email,300);if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new BadRequest();return reply(201,await service.createContact(ctx,{id:randomUUID(),accountId,displayName:str(b.displayName),email}));}
   }
   return reply(404,{error:"not_found"});
  }catch(error){if(error instanceof FieldCrmError)return reply(error.status,{error:({400:"invalid_request",403:"forbidden",404:"not_found",409:"conflict"} as const)[error.status]});if(error instanceof BadRequest)return reply(400,{error:"invalid_request"});if(error instanceof Error&&error.message==="Forbidden")return reply(403,{error:"forbidden"});return reply(500,{error:"request_failed"});}
 };
}
