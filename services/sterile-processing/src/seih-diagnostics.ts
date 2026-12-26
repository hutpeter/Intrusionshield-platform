import { ConnectorError, MachineConnector } from "./seih-connector.js";
import type { ProfileScope, EquipmentBinding, ProfileRevision } from "@intrusionshield/sterile-processing/seih-registry";

export interface DiagnosticAccess {
  scope:ProfileScope;
  canRead:boolean;
  canManage:boolean;
}
export interface DiagnosticSummary {
  status:"received"|"failed";
  checkedAt:string;
  durationMs:number;
  sampleCount:number;
  failure?:string;
  pressureReference?:"absolute"|"gauge";
}
/** Process-local diagnostic throttle; distributed deployments require a shared limiter.
 * No raw telemetry, endpoint credentials or payloads returned by this operation.
 */
export class ConnectionDiagnostics {
  private readonly active=new Set<string>();
  private readonly lastAttempt=new Map<string,number>();
  constructor(private readonly connector:MachineConnector){}
  async check(access:DiagnosticAccess,binding:EquipmentBinding,revision:ProfileRevision):Promise<DiagnosticSummary>{
    const scope=access.scope;
    if(!access.canRead||!access.canManage||scope.tenantId!==binding.tenantId||scope.facilityId!==binding.facilityId)
      throw new Error("Forbidden");
    const key=JSON.stringify([scope.tenantId,scope.facilityId,binding.equipmentId]);
    const now=Date.now();
    for(const [k,t] of this.lastAttempt) if(now-t>=30000&&!this.active.has(k)) this.lastAttempt.delete(k);
    if(this.active.has(key)||now-(this.lastAttempt.get(key)??0)<30000||this.active.size>=8||this.lastAttempt.size>=1000)
      throw new Error("Diagnostic capacity or cooldown");
    this.active.add(key);this.lastAttempt.set(key,now);
    try {
      const result=await this.connector.poll(scope,binding,revision);
      return {status:"received",checkedAt:result.receivedAt,durationMs:Date.now()-now,sampleCount:result.samples.length,pressureReference:result.pressureReference};
    } catch(error) {
      return {status:"failed",checkedAt:new Date().toISOString(),durationMs:Date.now()-now,sampleCount:0,failure:error instanceof ConnectorError?error.code:"internal"};
    } finally {this.active.delete(key);}
  }
}
