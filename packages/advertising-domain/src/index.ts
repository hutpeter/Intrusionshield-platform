/** Ruby Core advertising reference service. Context and approved media must come from trusted adapters. */
export type AdminContext = Readonly<{actorId:string; kind:"platform-admin"|"tenant-admin"|"user"; permissions:readonly string[]}>;
export type Audience = Readonly<{tenantId:string;product:string;locale?:string}>;
export type ApprovedMedia = Readonly<{id:string;mime:"image/png"|"image/jpeg"|"image/webp";bytes:number}>;
export type CreativeInput = Readonly<{vendorId:string;vendorName:string;product:string;placement:string;mediaId:string;alt:string;url?:string;startsAt:string;endsAt:string;tenantIds:readonly string[];locale?:string}>;
export type Campaign = CreativeInput & {id:string;state:"draft"|"published"|"paused"|"archived";version:number};
export type Banner = Readonly<{campaignId:string;vendorName:string;mediaId:string;alt:string;url?:string;label:"Sponsored";endsAt:string}>;
type Audit = Readonly<{actorId:string;action:string;target:string;at:string}>;
const ID=/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
function id(value:string){if(typeof value!=="string"||!ID.test(value))throw Error("Invalid identifier");return value;}
function label(value:string,max:number){if(typeof value!=="string"||!value.trim()||value.trim().length>max)throw Error("Invalid text");return value.trim();}
function timestamp(value:string){if(typeof value!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value))throw Error("UTC ISO date required");const date=new Date(value);if(!Number.isFinite(+date)||date.toISOString()!==value)throw Error("Invalid date");return +date;}
function safeUrl(value:string|undefined){if(value===undefined||value==="")return undefined;if(typeof value!=="string"||value.length>2048)throw Error("Invalid URL");const u=new URL(value);if(u.protocol!=="https:"||u.username||u.password)throw Error("HTTPS landing URL required");return u.href;}
function admin(ctx:AdminContext){if(ctx.kind!=="platform-admin"||!ctx.permissions.includes("advertising.manage"))throw Error("Forbidden");id(ctx.actorId);}
function key(p:string,t:string){return JSON.stringify([id(p),id(t)]);}
export class AdvertisingService {
 private campaigns=new Map<string,Campaign>();
 private enabled=new Set<string>();
 private audit:Audit[]=[];
 private readonly approvedMedia:(id:string)=>ApprovedMedia|undefined;
 private readonly clock:()=>Date;
 constructor(approvedMedia:(id:string)=>ApprovedMedia|undefined,clock:()=>Date=()=>new Date()){this.approvedMedia=approvedMedia;this.clock=clock;}
 private event(ctx:AdminContext,action:string,target:string){this.audit.push({actorId:ctx.actorId,action,target,at:this.clock().toISOString()});}
 setTenantEnabled(ctx:AdminContext,product:string,tenantId:string,on:boolean){admin(ctx);const k=key(product,tenantId);if(on)this.enabled.add(k);else this.enabled.delete(k);this.event(ctx,on?"tenant.enable":"tenant.disable",k);}
 private validate(input:CreativeInput):CreativeInput{
  const media=this.approvedMedia(id(input.mediaId));
  if(!media||media.id!==input.mediaId||!["image/png","image/jpeg","image/webp"].includes(media.mime)||!Number.isSafeInteger(media.bytes)||media.bytes<1||media.bytes>2_000_000)throw Error("Approved raster media required");
  if(timestamp(input.startsAt)>=timestamp(input.endsAt))throw Error("Invalid schedule");
  if(!Array.isArray(input.tenantIds)||input.tenantIds.length===0||input.tenantIds.length>10000)throw Error("Explicit audience required");
  return {vendorId:id(input.vendorId),vendorName:label(input.vendorName,120),product:id(input.product),placement:id(input.placement),mediaId:media.id,alt:label(input.alt,300),url:safeUrl(input.url),startsAt:input.startsAt,endsAt:input.endsAt,tenantIds:[...new Set(input.tenantIds.map(id))],locale:input.locale===undefined?undefined:label(input.locale,35)};
 }
 create(ctx:AdminContext,campaignId:string,input:CreativeInput):Campaign{admin(ctx);id(campaignId);if(this.campaigns.has(campaignId))throw Error("Duplicate campaign");const campaign:Campaign={...this.validate(input),id:campaignId,state:"draft",version:1};this.campaigns.set(campaignId,campaign);this.event(ctx,"campaign.create",campaignId);return structuredClone(campaign);}
 edit(ctx:AdminContext,campaignId:string,version:number,input:CreativeInput):Campaign{admin(ctx);const old=this.require(campaignId,version);if(old.state==="archived"||old.state==="published")throw Error("Pause before editing");const updated:Campaign={...this.validate(input),id:old.id,state:old.state,version:old.version+1};this.campaigns.set(campaignId,updated);this.event(ctx,"campaign.edit",campaignId);return structuredClone(updated);}
 transition(ctx:AdminContext,campaignId:string,version:number,state:"published"|"paused"|"archived"):Campaign{admin(ctx);const old=this.require(campaignId,version);const allowed=(old.state==="draft"&&(state==="published"||state==="archived"))||(old.state==="published"&&state==="paused")||(old.state==="paused"&&(state==="published"||state==="archived"));if(!allowed)throw Error("Invalid state transition");if(state==="published"){this.validate(old);if(timestamp(old.endsAt)<=+this.clock())throw Error("Campaign expired");}const updated={...old,state,version:old.version+1};this.campaigns.set(campaignId,updated);this.event(ctx,"campaign."+state,campaignId);return structuredClone(updated);}
 private require(campaignId:string,version:number){const current=this.campaigns.get(id(campaignId));if(!current||current.version!==version)throw Error("Missing or stale campaign");return current;}
 list(ctx:AdminContext){admin(ctx);return structuredClone([...this.campaigns.values()]);}
 auditLog(ctx:AdminContext){admin(ctx);return structuredClone(this.audit);}
 select(audience:Audience,placement:string):Banner|undefined{
  if(!this.enabled.has(key(audience.product,audience.tenantId)))return undefined;
  const now=+this.clock();id(placement);
  const available=[...this.campaigns.values()].filter(c=>c.state==="published"&&c.product===audience.product&&c.placement===placement&&c.tenantIds.includes(audience.tenantId)&&(!c.locale||c.locale===audience.locale)&&timestamp(c.startsAt)<=now&&now<timestamp(c.endsAt)&&this.approvedMedia(c.mediaId)?.id===c.mediaId).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  if(!available.length)return undefined;
  const c=available[Math.floor(now/60000)%available.length];
  return {campaignId:c.id,vendorName:c.vendorName,mediaId:c.mediaId,alt:c.alt,url:c.url,label:"Sponsored",endsAt:c.endsAt};
 }
}
