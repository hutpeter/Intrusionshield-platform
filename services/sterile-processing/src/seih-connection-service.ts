import type { ProfileRepository, ProfileAccess, ConnectionStatus, EquipmentBinding } from "@intrusionshield/sterile-processing/seih-registry";
import { ConnectionDiagnostics } from "./seih-diagnostics.js";
function matches(a:EquipmentBinding|undefined,b:EquipmentBinding):boolean {
  return !!a && a.tenantId===b.tenantId && a.facilityId===b.facilityId &&
    a.equipmentId===b.equipmentId && a.profileId===b.profileId && a.profileVersion===b.profileVersion;
}
export class ConnectionService {
  constructor(private readonly repository:ProfileRepository,private readonly diagnostics:ConnectionDiagnostics){}
  async status(access:ProfileAccess,equipmentId:string):Promise<ConnectionStatus|null>{
    if(!access.canRead) throw new Error("Forbidden");
    return this.repository.transaction(access.scope,async tx=>{
      if(!tx.connectionStatus||!tx.binding)throw new Error("Unavailable");
      if(!await tx.equipmentExists(equipmentId))throw new Error("Equipment not found");
      const binding=await tx.binding(equipmentId);
      const status=await tx.connectionStatus(equipmentId);
      return binding&&status&&matches(binding,status)?status:null;
    });
  }
  async check(access:ProfileAccess,equipmentId:string):Promise<ConnectionStatus>{
    if(!access.canRead||!access.canManage)throw new Error("Forbidden");
    const scope=access.scope;
    const {binding,revision}=await this.repository.transaction(scope,async tx=>{
      if(!tx.binding||!tx.saveConnectionStatus)throw new Error("Unavailable");
      if(!await tx.equipmentExists(equipmentId))throw new Error("Equipment not found");
      const binding=await tx.binding(equipmentId);
      if(!binding)throw new Error("Binding not found");
      if(binding.tenantId!==scope.tenantId||binding.facilityId!==scope.facilityId||binding.equipmentId!==equipmentId)throw new Error("Scope mismatch");
      const revision=await tx.revision(binding.profileId,binding.profileVersion);
      if(!revision)throw new Error("Binding not found");
      return {binding,revision};
    });
    // Do not hold a database write lock during network I/O.
    const summary=await this.diagnostics.check(access,binding,revision);
    const status:ConnectionStatus={...binding,...summary};
    await this.repository.transaction(scope,async tx=>{
      if(!tx.binding||!tx.saveConnectionStatus)throw new Error("Unavailable");
      if(!matches(await tx.binding(equipmentId),binding))throw new Error("Binding changed");
      await tx.saveConnectionStatus(status);
    });
    return status;
  }
}
