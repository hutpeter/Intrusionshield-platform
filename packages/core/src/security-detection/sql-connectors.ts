import type {IDatabaseProvider} from '../database/providers/IDatabaseProvider.js';
import {SecurityDetectionError,securityUuid} from './engine.js';
import {verifyConnectorState,type ConnectorRepository,type ConnectorState} from './connectors.js';
const parameter=(name:string,value:unknown)=>({name,value});
const invalid=()=>{throw new SecurityDetectionError('INTEGRITY','Security persistence integrity failure')};
export class SqlConnectorRepository implements ConnectorRepository{
 constructor(private db:Pick<IDatabaseProvider,'query'>){}
 async load(tenantId:string):Promise<ConnectorState|undefined>{
  if(!securityUuid(tenantId))throw new SecurityDetectionError('INVALID','Invalid tenant identifier');
  const result=await this.db.query<{Version:number;Snapshot:string;HeadHash:string;AuditMatches:boolean}>('EXEC security_connectors.GetState @TenantId=@tenant',[parameter('tenant',tenantId)]);
  if(result.rows.length>1)return invalid();const row=result.rows[0];if(!row)return undefined;
  let s:ConnectorState;try{s=JSON.parse(row.Snapshot)}catch{return invalid()}
  if(s.tenantId!==tenantId||s.version!==row.Version||!verifyConnectorState(s)||row.AuditMatches!==true||s.audit.at(-1)?.hash!==row.HeadHash)return invalid();
  return s;
 }
 async save(s:ConnectorState,v:number):Promise<boolean>{
  if(!verifyConnectorState(s)||s.version!==v+1||!Number.isSafeInteger(v)||v<0)return invalid();
  const result=await this.db.query<{Applied:boolean}>('EXEC security_connectors.PutState @TenantId=@tenant,@ExpectedVersion=@version,@Snapshot=@snapshot,@AuditJson=@audit',[parameter('tenant',s.tenantId),parameter('version',v),parameter('snapshot',JSON.stringify(s)),parameter('audit',JSON.stringify(s.audit.at(-1)))]);
  if(result.rows.length!==1||typeof result.rows[0].Applied!=='boolean')return invalid();return result.rows[0].Applied;
 }
}
