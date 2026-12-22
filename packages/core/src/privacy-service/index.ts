import {randomUUID} from 'node:crypto';
import type {IDatabaseProvider} from '../database/providers/IDatabaseProvider.js';
import {createPrivacyWorkspace,type PrivacyWorkspacePorts} from '../privacy-workspace/index.js';
import {IncidentService,defaultRiskPolicy,type GovernedEvidencePort,type IncidentNoticePort,type RiskPolicy} from '../privacy-incidents/index.js';
import {VersionedRegulatoryEngine,type RegulatoryCatalogPort} from '../privacy-incidents/regulatory.js';
import type {IncidentAiPort} from '../privacy-incidents/assistant.js';
import type {IncidentEvidencePort} from '../privacy-incidents/http-api.js';
import {SqlIncidentRepository} from '../privacy-incidents/sql/repository.js';
import {SqlSecurityRepository} from '../security-detection/sql-repository.js';
import {SqlConnectorRepository} from '../security-detection/sql-connectors.js';
import {SecurityConnectors,type ConnectorTrustPort,type VerifiedConnectorRecordPort} from '../security-detection/connectors.js';
import {SecurityDetectionEngine} from '../security-detection/engine.js';
import {SecurityPrivacyDetectionBridge,type SecurityPrivacyRoute} from '../security-detection/privacy-bridge.js';

export type PrivacyServicePorts=PrivacyWorkspacePorts & {
 regulatoryCatalog:RegulatoryCatalogPort;
 connectorTrust:ConnectorTrustPort;
 connectorRecords:VerifiedConnectorRecordPort;
 privacyRoute:SecurityPrivacyRoute;
 /** Must probe the real identity/authorization/catalog/connector dependencies. No PII in output. */
 ready():Promise<boolean>;
 governedEvidence?:GovernedEvidencePort;
 legacyEvidence?:IncidentEvidencePort;
 notices?:IncidentNoticePort;
 ai?:IncidentAiPort;
 riskPolicy?:RiskPolicy;
};
type Store=Pick<IDatabaseProvider,'query'>;

function requireMethods(port:unknown,methods:string[],name:string){
 if(!port||methods.some(m=>typeof (port as Record<string,unknown>)[m]!=='function'))throw new Error('Missing service port: '+name);
}
/** Production-only composition. No in-memory repository or allow-all fallback.
 * The database account must be in the three runtime roles, never the publisher role. */
export function createSqlPrivacyService(db:Store,ports:PrivacyServicePorts){
 requireMethods(db,['query'],'database');
 requireMethods(ports,['ready'],'readiness');
 for(const [name,methods] of Object.entries({tokens:['verify'],directory:['membership'],entitlements:['entitled'],rbac:['authorize'],privacyPolicy:['allowed','assignmentAllowed'],securityPolicy:['allowed'],regulatoryCatalog:['candidates'],connectorTrust:['eligible'],connectorRecords:['resolve'],privacyRoute:['resolve']})){
  requireMethods(ports[name as keyof PrivacyServicePorts],methods,name);
 }
 if(ports.governedEvidence)requireMethods(ports.governedEvidence,['inspect','eligibleCustodian','verifyHold'],'governedEvidence');
 if(ports.legacyEvidence)requireMethods(ports.legacyEvidence,['resolve'],'legacyEvidence');
 if(ports.notices)requireMethods(ports.notices,['resolve','verifyReceipt'],'notices');
 if(ports.ai)requireMethods(ports.ai,['recommend'],'ai');
 const workspace=createPrivacyWorkspace(ports),incidentRepo=new SqlIncidentRepository(db),securityRepo=new SqlSecurityRepository(db),connectorRepo=new SqlConnectorRepository(db);
 const connectors=new SecurityConnectors(connectorRepo,workspace.securityAccess,ports.connectorTrust,ports.connectorRecords);
 const engine=new SecurityDetectionEngine(securityRepo,workspace.securityAccess,connectors);
 const incident=new IncidentService(incidentRepo,workspace.privacyAccess,new VersionedRegulatoryEngine(ports.regulatoryCatalog),()=>new Date(),ports.riskPolicy??defaultRiskPolicy,workspace.privacyAccess,ports.notices,ports.governedEvidence,ports.ai,new SecurityPrivacyDetectionBridge(engine,ports.privacyRoute));
 let inFlight:Promise<boolean>|undefined;
 const probeTenant=randomUUID(),probeIncident=randomUUID();
 // Coalesce concurrent readiness probes. Execute only sanctioned read procedures;
 // no migration, write, tenant creation or privileged metadata access.
 function ready():Promise<boolean>{
  if(inFlight)return inFlight;
  inFlight=(async()=>{try{
   const [platform]=await Promise.all([ports.ready(),incidentRepo.find(probeTenant,probeIncident),securityRepo.load(probeTenant),connectorRepo.load(probeTenant),incidentRepo.detectionIncident(probeTenant,probeIncident,probeIncident)]);
   return platform===true;
  }catch{return false}})().finally(()=>{inFlight=undefined});
  return inFlight;
 }
 return {handler:workspace.handler(incident,engine,ports.legacyEvidence,connectors),ready};
}
