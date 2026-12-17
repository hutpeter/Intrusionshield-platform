import { exportSimulationProfile, importSimulationProfile, type SimulationProfileDraft } from "./seih-profile.js";
export interface ProfileScope { tenantId:string; facilityId:string; actorId:string; }
export interface ProfileAccess { scope:ProfileScope; canRead:boolean; canManage:boolean; }
export interface ProfileRevision { tenantId:string; facilityId:string; id:string; version:number; configuration:string; createdBy:string; createdAt:string; }
export interface EquipmentBinding { tenantId:string; facilityId:string; equipmentId:string; profileId:string; profileVersion:number; }
export interface ConnectionStatus {
  tenantId:string; facilityId:string; equipmentId:string; profileId:string; profileVersion:number;
  status:"received"|"failed"; checkedAt:string; durationMs:number; sampleCount:number; failure?:string;
  pressureReference?:"absolute"|"gauge";
}
export interface ProfileTransaction {
  binding?(equipmentId:string):Promise<EquipmentBinding|undefined>;
  connectionStatus?(equipmentId:string):Promise<ConnectionStatus|undefined>;
  saveConnectionStatus?(status:ConnectionStatus):Promise<void>;
  latest(id:string):Promise<ProfileRevision|undefined>;
  revision(id:string,version:number):Promise<ProfileRevision|undefined>;
  list():Promise<ProfileRevision[]>;
  insert(revision:ProfileRevision):Promise<void>;
  equipmentExists(id:string):Promise<boolean>;
  bind(binding:EquipmentBinding):Promise<void>;
}
/** Production implementation must enforce scope in every query and use atomic transactions.
 * Unique keys: tenantId/facilityId/id/version and tenantId/facilityId/equipmentId.
 */
export interface ProfileRepository {
  transaction<T>(scope:ProfileScope,work:(tx:ProfileTransaction)=>Promise<T>):Promise<T>;
}
function access(a:ProfileAccess,write=false):ProfileScope {
  if(!a.canRead || (write&&!a.canManage)) throw new Error("Forbidden");
  for(const v of [a.scope.tenantId,a.scope.facilityId,a.scope.actorId])
    if(typeof v!=="string" || !v.trim() || v.length>200) throw new Error("Invalid scope");
  return {...a.scope};
}
function same(s:ProfileScope,r:ProfileRevision):void {
  if(s.tenantId!==r.tenantId || s.facilityId!==r.facilityId) throw new Error("Repository scope mismatch");
}
/** Access must be derived from authenticated server identity; never from client JSON. */
export class MachineProfileRegistry {
  constructor(private readonly repository:ProfileRepository){}
  async save(a:ProfileAccess,draft:SimulationProfileDraft,expectedVersion:number):Promise<ProfileRevision>{
    const s=access(a,true);
    if(!Number.isSafeInteger(expectedVersion)||expectedVersion<0) throw new Error("Invalid expected version");
    const clean=importSimulationProfile(exportSimulationProfile(draft));
    const id=clean.profile.id;
    return this.repository.transaction(s,async tx=>{
      const current=await tx.latest(id);
      if(current) same(s,current);
      if((current?.version??0)!==expectedVersion) throw new Error("Profile version conflict");
      const version=expectedVersion+1;
      if(!Number.isSafeInteger(version)) throw new Error("Version limit");
      const configuration=exportSimulationProfile({...clean,profile:{...clean.profile,version}});
      const record:ProfileRevision={tenantId:s.tenantId,facilityId:s.facilityId,id,version,configuration,createdBy:s.actorId,createdAt:new Date().toISOString()};
      await tx.insert(record);
      return record;
    });
  }
  async list(a:ProfileAccess):Promise<ProfileRevision[]>{
    const s=access(a);
    return this.repository.transaction(s,async tx=>{
      const rows=await tx.list();
      for(const row of rows) same(s,row);
      return rows;
    });
  }
  async bind(a:ProfileAccess,equipmentId:string,profileId:string,profileVersion:number):Promise<EquipmentBinding>{
    const s=access(a,true);
    if(!equipmentId.trim()||equipmentId.length>200||!Number.isSafeInteger(profileVersion)||profileVersion<1) throw new Error("Invalid binding");
    return this.repository.transaction(s,async tx=>{
      const revision=await tx.revision(profileId,profileVersion);
      if(!revision) throw new Error("Profile not found");
      same(s,revision);
      if(revision.id!==profileId||revision.version!==profileVersion) throw new Error("Repository revision mismatch");
      if(!await tx.equipmentExists(equipmentId)) throw new Error("Equipment not found in facility");
      const binding={tenantId:s.tenantId,facilityId:s.facilityId,equipmentId,profileId,profileVersion};
      await tx.bind(binding);
      return binding;
    });
  }
}
