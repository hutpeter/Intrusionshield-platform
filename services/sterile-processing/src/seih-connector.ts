import { request } from "node:https";
import { isIP } from "node:net";
import { importSimulationProfile, parseTelemetrySchema, validateTelemetryPayload } from "@intrusionshield/sterile-processing/seih-profile";
import { normalizeTelemetry, type TelemetrySample } from "@intrusionshield/sterile-processing/seih-telemetry";
import type { ProfileScope, ProfileRevision, EquipmentBinding } from "@intrusionshield/sterile-processing/seih-registry";

export type ConnectorFailure = "disabled"|"not-approved"|"credentials"|"timeout"|"transport"|"http-status"|"content-type"|"response-limit"|"invalid-response";
export class ConnectorError extends Error {
  constructor(readonly code:ConnectorFailure){super(code);}
}
export interface ApprovedMachineEndpoint {
  tenantId:string; facilityId:string; equipmentId:string;
  profileId:string; profileVersion:number;
  /** Exact canonical HTTPS URL and fixed IPv4 assigned by trusted deployment policy. */
  endpoint:string; pinnedAddress:string;
  secretReference?:string;
  pressureReference:"absolute"|"gauge";
}
export interface ConnectorPolicy {
  enabled:boolean;
  /** Resolve only an explicitly approved current binding from server-side configuration. */
  approve(scope:ProfileScope,binding:EquipmentBinding):Promise<ApprovedMachineEndpoint|undefined>;
  /** Secret must be resolved from a scoped server-side vault, never browser or profile JSON. */
  resolveSecret(scope:ProfileScope,reference:string):Promise<string|undefined>;
}
export interface ConnectionResult {
  status:"received"; receivedAt:string; durationMs:number;
  pressureReference:"absolute"|"gauge";
  samples:TelemetrySample[];
}
type TransportInput={url:URL;address:string;authorization?:string;apiKey?:string};
type Transport=(input:TransportInput)=>Promise<string>;

function validPinnedAddress(address:string):boolean {
  if(isIP(address)!==4) return false;
  const [a,b,c]=address.split(".").map(Number);
  if(a===undefined || b===undefined || c===undefined) return false;
  // No unspecified, loopback, link-local, multicast/reserved or cloud metadata targets.
  return a!==0 && a!==127 && !(a===169&&b===254) && !(a===100&&b===100&&c===100) && a<224;
}
/** No DNS lookup of vendor hostname. TLS still verifies the approved hostname.
 * Network deployment must independently enforce approved egress and block metadata.
 * Private IPv4 is allowed only via the explicit equipment-bound approval, for on-premises devices.
 */
export const pinnedHttpsGet:Transport = ({url,address,authorization,apiKey}) =>
  new Promise((resolve,reject)=>{
    let settled=false;
    let timer:ReturnType<typeof setTimeout>|undefined;
    function finish(error?:ConnectorError,body?:string){
      if(settled) return; settled=true;
      if(timer) clearTimeout(timer);
      if(error) reject(error); else resolve(body??"");
    }
    const req=request({
      protocol:"https:",hostname:address,port:443,servername:url.hostname,
      method:"GET",path:url.pathname,agent:false,rejectUnauthorized:true,
      headers:{Host:url.host,Accept:"application/json","Accept-Encoding":"identity",
        ...(authorization?{Authorization:authorization}:{}),...(apiKey?{"X-API-Key":apiKey}:{})},
      maxHeaderSize:16384,
    },res=>{
      if(!res.statusCode||res.statusCode<200||res.statusCode>=300){finish(new ConnectorError("http-status"));res.destroy();return;}
      if(!/^application\/json(?:\s*;|$)/i.test(String(res.headers["content-type"]??"")) ||
         (res.headers["content-encoding"] && res.headers["content-encoding"]!=="identity")){
        finish(new ConnectorError("content-type"));res.destroy();return;
      }
      const max=262144;
      if(Number(res.headers["content-length"]??0)>max){finish(new ConnectorError("response-limit"));res.destroy();return;}
      const chunks:Buffer[]=[];let size=0;
      res.on("data",(chunk:Buffer)=>{
        size+=chunk.length;
        if(size>max){finish(new ConnectorError("response-limit"));res.destroy();req.destroy();return;}
        chunks.push(chunk);
      });
      res.on("end",()=>finish(undefined,Buffer.concat(chunks).toString("utf8")));
      res.on("error",()=>finish(new ConnectorError("transport")));
      res.on("aborted",()=>finish(new ConnectorError("transport")));
    });
    timer=setTimeout(()=>{finish(new ConnectorError("timeout"));req.destroy();},10000);
    req.on("error",()=>finish(new ConnectorError("transport")));
    req.end();
  });

/** One read-only diagnostic poll. No automatic release, persistence or browser activation. */
export class MachineConnector {
  constructor(private readonly policy:ConnectorPolicy,private readonly transport:Transport=pinnedHttpsGet){}
  async poll(scope:ProfileScope,binding:EquipmentBinding,revision:ProfileRevision):Promise<ConnectionResult>{
    if(!this.policy.enabled) throw new ConnectorError("disabled");
    if(binding.tenantId!==scope.tenantId||binding.facilityId!==scope.facilityId||
       revision.tenantId!==scope.tenantId||revision.facilityId!==scope.facilityId||
       revision.id!==binding.profileId||revision.version!==binding.profileVersion) throw new ConnectorError("not-approved");
    const approval=await this.policy.approve(scope,binding);
    if(!approval||approval.tenantId!==scope.tenantId||approval.facilityId!==scope.facilityId||
       approval.equipmentId!==binding.equipmentId||approval.profileId!==revision.id||approval.profileVersion!==revision.version||
       !validPinnedAddress(approval.pinnedAddress)||!["absolute","gauge"].includes(approval.pressureReference))
      throw new ConnectorError("not-approved");
    const draft=importSimulationProfile(revision.configuration);
    const url=new URL(draft.connection.endpoint);
    if(draft.profile.id!==revision.id||draft.profile.version!==revision.version||
       url.href!==approval.endpoint||url.port||isIP(url.hostname)!==0||!url.hostname.includes(".")||
       url.hostname.endsWith(".invalid")||url.hostname.endsWith(".localhost")||url.hostname.endsWith("."))
      throw new ConnectorError("not-approved");
    let authorization:string|undefined,apiKey:string|undefined;
    if(draft.connection.authentication!=="none"){
      if(!approval.secretReference) throw new ConnectorError("credentials");
      const secret=await this.policy.resolveSecret(scope,approval.secretReference);
      if(!secret||secret.length>4096||!/^[\x21-\x7e]+$/.test(secret)) throw new ConnectorError("credentials");
      if(draft.connection.authentication==="bearer") authorization="Bearer "+secret;
      else apiKey=secret;
    }
    const started=Date.now();
    const raw=await this.transport({url,address:approval.pinnedAddress,...(authorization?{authorization}:{}),...(apiKey?{apiKey}:{})});
    if(Buffer.byteLength(raw,"utf8")>262144) throw new ConnectorError("response-limit");
    try {
      const data:unknown=JSON.parse(raw);
      const records=Array.isArray(data)?data:[data];
      if(records.length<1||records.length>500) throw new Error("record limit");
      const schema=parseTelemetrySchema(draft.schema);
      const samples=records.map(record=>{
        validateTelemetryPayload(schema,record);
        return normalizeTelemetry(draft.profile,{tenantId:scope.tenantId,facilityId:scope.facilityId,equipmentId:binding.equipmentId},"live",record);
      });
      return {status:"received",receivedAt:new Date().toISOString(),durationMs:Date.now()-started,pressureReference:approval.pressureReference,samples};
    } catch {throw new ConnectorError("invalid-response");}
  }
}
