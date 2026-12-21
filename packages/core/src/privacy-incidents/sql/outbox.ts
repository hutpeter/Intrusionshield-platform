import type { IDatabaseProvider } from '../../database/providers/IDatabaseProvider.js';
import {IncidentError} from '../index.js';

type Store=Pick<IDatabaseProvider,'query'>;
type Claim={EventId:string;TenantId:string;IncidentId:string;Sequence:number;EventType:string;Payload:string;LeaseId:string;Attempts:number};
export type IncidentIntegrationEvent=Readonly<{eventId:string;tenantId:string;incidentId:string;version:number;eventType:string}>;
/** Contract: downstream consumers must deduplicate by eventId. At-least-once
 * delivery; never use this port to directly send a regulator/individual notice. */
export interface IncidentEventPublisher {publish(event:IncidentIntegrationEvent):Promise<void>}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function id(v:string){const value=v.toLowerCase();if(!uuid.test(value)||value==='00000000-0000-0000-0000-000000000000')throw new IncidentError('INTEGRITY','Invalid outbox identifier');return value}
const param=(name:string,value:unknown)=>({name,value});
/** Caller selects tenant from trusted onboarding/worker configuration only. */
export class SqlIncidentOutboxWorker {
 constructor(private db:Store,private publisher:IncidentEventPublisher){}
 async runTenant(tenantId:string,limit=25,leaseSeconds=120){
  const tenant=id(tenantId);
  if(tenant!==tenantId||!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(leaseSeconds)||leaseSeconds<15||leaseSeconds>900)throw new IncidentError('INVALID','Invalid outbox batch');
  const rows=(await this.db.query<Claim>('EXEC privacy.ClaimOutbox @TenantId=@tenant,@Limit=@limit,@LeaseSeconds=@lease',[param('tenant',tenant),param('limit',limit),param('lease',leaseSeconds)])).rows;
  if(rows.length>limit)throw new IncidentError('INTEGRITY','Invalid outbox batch result');
  // Validate all rows before publishing anything. Build allowed fields explicitly
  // rather than forwarding opaque database payloads, which may contain PII.
  const claims=rows.map(row=>{
   const eventId=id(row.EventId),leaseId=id(row.LeaseId),incidentId=id(row.IncidentId);
   if(id(row.TenantId)!==tenant||!Number.isSafeInteger(row.Sequence)||row.Sequence<1||!Number.isInteger(row.Attempts)||row.Attempts<1||row.Attempts>8||!/^[A-Z_]{1,50}$/.test(row.EventType))throw new IncidentError('INTEGRITY','Invalid outbox claim');
   return {leaseId,event:{eventId,tenantId:tenant,incidentId,version:row.Sequence,eventType:row.EventType}};
  });
  const ids=new Set(claims.map(x=>x.event.eventId));if(ids.size!==claims.length)throw new IncidentError('INTEGRITY','Duplicate outbox claim');
  let delivered=0,failed=0,lostLease=0;
  for(const claim of claims){
   let success=false;
   try{await this.publisher.publish(Object.freeze(claim.event));success=true}catch{/* No raw errors or payload details written to database. */}
   const r=await this.db.query<{Applied:boolean}>('EXEC privacy.CompleteOutbox @TenantId=@tenant,@EventId=@event,@LeaseId=@lease,@Delivered=@delivered',
    [param('tenant',tenant),param('event',claim.event.eventId),param('lease',claim.leaseId),param('delivered',success)]);
   if(r.rows.length!==1||typeof r.rows[0].Applied!=='boolean')throw new IncidentError('INTEGRITY','Invalid outbox acknowledgement');
   if(!r.rows[0].Applied)lostLease++;else if(success)delivered++;else failed++;
  }
  return {claimed:claims.length,delivered,failed,lostLease};
 }
}
