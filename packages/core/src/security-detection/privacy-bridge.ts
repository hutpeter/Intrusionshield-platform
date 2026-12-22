import type {DetectionPort,DetectionEnvelope} from '../privacy-incidents/detection.js';
import {SecurityDetectionEngine,securityUuid,securityBridgeConnectorId,type SecurityActor,type SecurityAlert} from './engine.js';
/** Host validates live tenant entitlement, independent machine principal,
 * connector policy and eligible human owner on every resolution. */
export interface SecurityPrivacyRoute {resolve(actor:SecurityActor,alert:Readonly<SecurityAlert>):Promise<{ownerId:string}|null>}
export class SecurityPrivacyDetectionBridge implements DetectionPort {
 constructor(private engine:SecurityDetectionEngine,private route:SecurityPrivacyRoute){}
 async resolve(actor:SecurityActor,eventRef:string):Promise<DetectionEnvelope|null>{
  const alert=await this.engine.privacyAlert(actor,eventRef);if(!alert||!alert.privacySignal)return null;
  const route=await this.route.resolve(actor,alert);if(!route||!securityUuid(route.ownerId)||route.ownerId===actor.identityId)return null;
  return {tenantId:alert.tenantId,connectorId:securityBridgeConnectorId(alert.tenantId),eventId:alert.id,groupId:alert.groupId,source:'SECURITY_ANALYTICS',signal:alert.privacySignal,severity:alert.severity,observedAt:alert.createdAt,ownerId:route.ownerId,policyVersion:'security-rule:'+alert.ruleId+':'+alert.ruleVersion};
 }
}
