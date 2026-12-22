import {verifyDetectionHistory} from '../detection.js';
import {verifyAiHistory} from '../assistant.js';
import type { IDatabaseProvider } from '../../database/providers/IDatabaseProvider.js';
import { IncidentError, verifyTimeline, verifyGovernedEvidence } from '../index.js';
import type { Incident, IncidentRepository } from '../index.js';

type Store = Pick<IDatabaseProvider,'query'>;
type Row = {TenantId:string; IncidentId:string; Version:number; Snapshot:string; HeadHash:string|null; EventCount:number; AuditMatches:boolean};
const GUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function identifier(value:string) {
 if(typeof value!=='string'||!GUID.test(value)||value==='00000000-0000-0000-0000-000000000000')
  throw new IncidentError('INVALID','Canonical UUID required');
 return value;
}
const param=(name:string,value:unknown)=>({name,value});
function integrity(message:string):never {throw new IncidentError('INTEGRITY',message)}
function decode(row:Row,tenant:string,id?:string):Incident {
 let i:Incident;try{i=JSON.parse(row.Snapshot)}catch{return integrity('Invalid persisted incident')}
 if(!i||row.TenantId.toLowerCase()!==tenant||i.tenantId!==tenant||row.IncidentId.toLowerCase()!==i.id||(id!==undefined&&i.id!==id)||
   !Number.isSafeInteger(i.version)||i.version!==row.Version||i.version!==row.EventCount||row.AuditMatches!==true||!Array.isArray(i.timeline)||i.timeline.length!==i.version||
   i.timeline.at(-1)?.hash!==row.HeadHash||!verifyTimeline(i.timeline)||(!verifyGovernedEvidence(i)||!verifyAiHistory(i)||!verifyDetectionHistory(i)))return integrity('Incident persistence integrity check failed');
 return i;
}
/** Calls fixed, parameterized stored procedures. The SQL procedure owns the
 * transaction so two concurrent requests never share provider transaction state. */
export class SqlIncidentRepository implements IncidentRepository {
 constructor(private readonly db:Store){}
 async detectionIncident(tenantId:string,connectorId:string,eventId:string):Promise<string|undefined>{
  const result=await this.db.query<{IncidentId:string}>('EXEC privacy.FindDetection @TenantId=@tenantId,@ConnectorId=@connectorId,@EventId=@eventId',[param('tenantId',identifier(tenantId)),param('connectorId',identifier(connectorId)),param('eventId',identifier(eventId))]);
  if(result.rows.length>1)return integrity('Duplicate detection index');
  return result.rows[0]?identifier(result.rows[0].IncidentId.toLowerCase()):undefined;
 }
 async find(tenantId:string,id:string):Promise<Incident|undefined> {
  const tenant=identifier(tenantId),incident=identifier(id);
  const result=await this.db.query<Row>('EXEC privacy.GetIncident @TenantId=@tenantId,@IncidentId=@incidentId',[param('tenantId',tenant),param('incidentId',incident)]);
  if(result.rows.length>1)return integrity('Duplicate persisted incident');
  return result.rows[0]?decode(result.rows[0],tenant,incident):undefined;
 }
 async page(tenantId:string,after:string|null,limit:number):Promise<Incident[]> {
  const tenant=identifier(tenantId);if(after!==null)identifier(after);
  if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw new IncidentError('INVALID','Invalid page size');
  const result=await this.db.query<Row>('EXEC privacy.PageIncidents @TenantId=@tenantId,@After=@after,@Limit=@limit',[param('tenantId',tenant),param('after',after),param('limit',limit)]);
  if(result.rows.length>limit)return integrity('Invalid persisted page');
  return result.rows.map(row=>decode(row,tenant));
 }
 /** Legacy full list for trusted internal consumers. Public API uses page(). */
 async list(tenantId:string):Promise<Incident[]> {
  const result:Incident[]=[];let after:string|null=null;const seen=new Set<string>();
  do{const page=await this.page(tenantId,after,100);
    for(const i of page){if(seen.has(i.id))return integrity('Duplicate paged incident');seen.add(i.id);result.push(i)}
    after=page.length===100?page.at(-1)!.id:null;
  }while(after!==null);
  return result;
 }
 async insert(i:Incident){return this.save(i,0)}
 async replace(i:Incident,expectedVersion:number){if(expectedVersion<1)throw new IncidentError('INVALID','Invalid version');return this.save(i,expectedVersion)}
 private async save(i:Incident,expectedVersion:number) {
  const tenant=identifier(i.tenantId),id=identifier(i.id);
  if(!Number.isSafeInteger(expectedVersion)||expectedVersion<0||expectedVersion>=2147483647||
    i.version!==expectedVersion+1||i.timeline.length!==i.version||!verifyTimeline(i.timeline)||(!verifyGovernedEvidence(i)||!verifyAiHistory(i)||!verifyDetectionHistory(i)))return integrity('Invalid incident write');
  const snapshot=JSON.stringify(i), event=JSON.stringify(i.timeline.at(-1));
  const result=await this.db.query<{Applied:boolean}>('EXEC privacy.PutIncident @TenantId=@tenantId,@IncidentId=@incidentId,@ExpectedVersion=@expectedVersion,@Snapshot=@snapshot,@EventJson=@eventJson',
   [param('tenantId',tenant),param('incidentId',id),param('expectedVersion',expectedVersion),param('snapshot',snapshot),param('eventJson',event)]);
  if(result.rows.length!==1||typeof result.rows[0].Applied!=='boolean')return integrity('Invalid persistence result');
  if(!result.rows[0].Applied)throw new IncidentError('CONFLICT','Incident changed; reload');
 }
}
