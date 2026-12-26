import {createHash} from 'node:crypto';
import {FMError,type Context} from './fm.ts';
import {check,identifier,uuid,validateEstate,type AssetRow,type LocationRow,type EstateSnapshot} from './estate-snapshot.ts';

// Structural subset of Ruby Core IDatabaseProvider / DatabaseManager. A factory
// returns a NEW isolated instance (the existing Core provider holds its transaction
// on the instance); no shared mutable transaction across requests.
export type Parameter={name:string;value:unknown};
export interface EstateProvider {
 connect():Promise<void>;disconnect():Promise<void>;
 query<T>(sql:string,parameters?:Parameter[]):Promise<{rows:T[];rowCount:number}>;
 execute(sql:string,parameters?:Parameter[]):Promise<number>;
 beginTransaction():Promise<void>;commitTransaction():Promise<void>;rollbackTransaction():Promise<void>;
}
export type ProviderFactory=()=>EstateProvider;
const params=(values:Record<string,unknown>):Parameter[]=>Object.entries(values).map(([name,value])=>({name,value}));
const LCols='TenantId AS tenant, LOWER(CONVERT(varchar(36),Id)) AS id, LOWER(CONVERT(varchar(36),SiteId)) AS site, LOWER(CONVERT(varchar(36),ParentId)) AS parent, Kind AS kind, Code AS code, Name AS name, TimeZone AS timezone';
const ACols='TenantId AS tenant, LOWER(CONVERT(varchar(36),Id)) AS id, LOWER(CONVERT(varchar(36),SiteId)) AS site, LOWER(CONVERT(varchar(36),LocationId)) AS location, Tag AS tag, Name AS name, Category AS category, Status AS status, Manufacturer AS manufacturer, Model AS model, Serial AS serial, Condition AS condition, Version AS version';
const issued=new WeakSet<object>();
export async function withProvider<T>(factory:ProviderFactory,run:(p:EstateProvider)=>Promise<T>):Promise<T>{
 const p=factory();check(p&&!issued.has(p),'Factory must return a fresh provider per unit of work','ERROR');issued.add(p);
 let primary:unknown;let succeeded=false;
 try{await p.connect();const result=await run(p);succeeded=true;return result}
 catch(e){primary=e;throw e}
 finally{
  // Never obscure the original operation error. A failing disconnect after success
  // must not be treated as a definite rollback; reconcile before retrying import.
  try{await p.disconnect()}catch{if(succeeded)throw new FMError('ERROR','Connection cleanup failed; reconcile operation receipt before retrying');if(!primary)throw new FMError('ERROR','Connection cleanup failed')}
 }
}
function scoped(c:Context,site:string){
 check(identifier(c.tenantId)&&identifier(c.actorId)&&uuid(site)&&(c.sites==='*'||c.sites.includes(site)),'Site access not authorized','DENIED');
}
function pageInput(limit:number,after:string|null){
 check(Number.isInteger(limit)&&limit>=1&&limit<=200&&(after===null||uuid(after)),'Invalid page size or cursor');
}
export type Page<T>={items:T[];next:string|null};
async function page<T extends {tenant:string;site:string;id:string}>(p:EstateProvider,table:'EstateLocation'|'EstateAsset',c:Context,site:string,limit:number,after:string|null):Promise<Page<T>>{
 const cols=table==='EstateLocation'?LCols:ACols;
 const sql='SELECT TOP (@take) '+cols+' FROM FMS.'+table+' WHERE TenantId=@tenant AND SiteId=CONVERT(uniqueidentifier,@site) AND (@after IS NULL OR Id>CONVERT(uniqueidentifier,@after)) ORDER BY Id';
 const result=await p.query<T>(sql,params({take:limit+1,tenant:c.tenantId,site,after}));
 check(Array.isArray(result.rows)&&result.rows.length<=limit+1&&result.rows.every(r=>r.tenant===c.tenantId&&r.site===site&&uuid(r.id))&&new Set(result.rows.map(r=>r.id)).size===result.rows.length,'Repository scope or page violation','ERROR');
 const items=result.rows.slice(0,limit);
 return {items,next:result.rows.length>limit?items[items.length-1].id:null};
}
export class SqlEstateRepository{
 private readonly factory:ProviderFactory;
 constructor(factory:ProviderFactory){this.factory=factory}
 locations(c:Context,site:string,limit=100,after:string|null=null){scoped(c,site);pageInput(limit,after);return withProvider(this.factory,p=>page<LocationRow>(p,'EstateLocation',c,site,limit,after))}
 assets(c:Context,site:string,limit=100,after:string|null=null){scoped(c,site);pageInput(limit,after);return withProvider(this.factory,p=>page<AssetRow>(p,'EstateAsset',c,site,limit,after))}
 // Reconciliation uses a bounded site-only read. Estate read model is immutable after
 // initial import; no public write path exists. Over-large sites need a future batch job.
 async reconciliationEstate(c:Context,site:string){
  scoped(c,site);
  return withProvider(this.factory,async p=>{
   const collect=async <T extends {tenant:string;site:string;id:string}>(table:'EstateLocation'|'EstateAsset')=>{
    const rows:T[]=[];let cursor:string|null=null;const seen=new Set<string>();
    do{const result:Page<T>=await page<T>(p,table,c,site,200,cursor);
     for(const row of result.items){check(!seen.has(row.id),'Repeated repository page','ERROR');seen.add(row.id);rows.push(row);}
     check(rows.length<=5000,'Site too large for synchronous preview');cursor=result.next;
    }while(cursor!==null);
    return rows;
   };
   const locations=await collect<LocationRow>('EstateLocation'),assets=await collect<AssetRow>('EstateAsset');
   check(locations.some(l=>l.id===site&&l.kind==='SITE'),'Site not found','NOT_FOUND');
   return {locations,assets};
  })
 }
}
type Receipt={sourceTenant:string;digest:string;locationCount:number;assetCount:number};
export type ImportResult={status:'IMPORTED'|'ALREADY_IMPORTED';tenant:string;digest:string;locationCount:number;assetCount:number};
async function receipt(p:EstateProvider,tenant:string):Promise<Receipt|undefined>{
 const r=await p.query<Receipt>('SELECT SourceTenant AS sourceTenant, Digest AS digest, LocationCount AS locationCount, AssetCount AS assetCount FROM FMS.EstateImport WHERE TenantId=@tenant',params({tenant}));
 check(r.rows.length<=1,'Duplicate import receipt','ERROR');return r.rows[0];
}
async function verifyReadback(p:EstateProvider,target:string,snapshot:EstateSnapshot){
 const l=await p.query<LocationRow>('SELECT TOP (10001) '+LCols+' FROM FMS.EstateLocation WHERE TenantId=@tenant',params({tenant:target}));
 const a=await p.query<AssetRow>('SELECT TOP (20001) '+ACols+' FROM FMS.EstateAsset WHERE TenantId=@tenant',params({tenant:target}));
 check(l.rows.every(x=>x.tenant===target)&&a.rows.every(x=>x.tenant===target),'Import readback crossed tenant boundary','ERROR');
 const back=validateEstate(snapshot.sourceTenant,l.rows.map(x=>({...x,tenant:snapshot.sourceTenant})),a.rows.map(x=>({...x,tenant:snapshot.sourceTenant})));
 check(back.digest===snapshot.digest,'Estate import readback mismatch','ERROR');
}
// Operator-only, deliberately NOT an HTTP route. A separate, explicitly provisioned
// import principal may insert into the estate tables. No mutation of operational FMS.
// Digest pinned from reviewed snapshot; transactional one-time import or exact replay.
export async function importEstate(factory:ProviderFactory,targetTenant:string,actor:string,snapshot:EstateSnapshot,expectedDigest:string):Promise<ImportResult>{
 check(identifier(targetTenant)&&identifier(actor),'Explicit target tenant and operator required');
 const source=validateEstate(snapshot.sourceTenant,snapshot.locations,snapshot.assets);
 check(source.digest===snapshot.digest&&source.digest===expectedDigest,'Snapshot changed since review','CONFLICT');
 const base={tenant:targetTenant,digest:source.digest,locationCount:source.locations.length,assetCount:source.assets.length};
 return withProvider(factory,async p=>{
  await p.beginTransaction();let committed=false;
  try{
   const lock=await p.query<{result:number}>("DECLARE @r int; EXEC @r=sys.sp_getapplock @Resource=@resource, @LockMode=N'Exclusive', @LockOwner=N'Transaction', @LockTimeout=10000; SELECT @r AS result;",params({resource:'Ruby.FMS.EstateImport:'+createHash('sha256').update(targetTenant).digest('hex')}));
   check(lock.rows.length===1&&Number.isInteger(lock.rows[0].result)&&lock.rows[0].result>=0,'Import lock unavailable','CONFLICT');
   const existing=await receipt(p,targetTenant);
   if(existing){
    check(existing.sourceTenant===source.sourceTenant&&existing.digest===source.digest&&existing.locationCount===base.locationCount&&existing.assetCount===base.assetCount,'Different estate already imported','CONFLICT');
    await verifyReadback(p,targetTenant,source);
   }else{
    const counts=await p.query<{n:number}>('SELECT (SELECT COUNT_BIG(*) FROM FMS.EstateLocation WHERE TenantId=@tenant)+(SELECT COUNT_BIG(*) FROM FMS.EstateAsset WHERE TenantId=@tenant) AS n',params({tenant:targetTenant}));
    check(counts.rows.length===1&&String(counts.rows[0].n)==='0','Target tenant estate not empty','CONFLICT');
    for(const row of source.locations){
     const {tenant,...fields}=row;
     check(await p.execute('INSERT FMS.EstateLocation(TenantId,Id,SiteId,ParentId,Kind,Code,Name,TimeZone) VALUES(@tenant,@id,@site,@parent,@kind,@code,@name,@timezone)',params({...fields,tenant:targetTenant}))===1,'Location insert count mismatch','ERROR');
    }
    for(const row of source.assets){
     const {tenant,...fields}=row;
     check(await p.execute('INSERT FMS.EstateAsset(TenantId,Id,SiteId,LocationId,Tag,Name,Category,Status,Manufacturer,Model,Serial,Condition,Version) VALUES(@tenant,@id,@site,@location,@tag,@name,@category,@status,@manufacturer,@model,@serial,@condition,@version)',params({...fields,tenant:targetTenant}))===1,'Asset insert count mismatch','ERROR');
    }
    await verifyReadback(p,targetTenant,source);
    check(await p.execute('INSERT FMS.EstateImport(TenantId,SourceTenant,Digest,LocationCount,AssetCount,ActorId) VALUES(@tenant,@sourceTenant,@digest,@locationCount,@assetCount,@actor)',params({...base,sourceTenant:source.sourceTenant,actor}))===1,'Receipt insert count mismatch','ERROR');
   }
   // A lost response to COMMIT is not proof the transaction rolled back.
   try{await p.commitTransaction();committed=true}catch{throw new FMError('ERROR','Commit outcome unknown; reconcile the tenant receipt and snapshot before retrying')}
   return {status:existing?'ALREADY_IMPORTED':'IMPORTED',...base};
  }catch(e){if(!committed)await p.rollbackTransaction().catch(()=>undefined);throw e}
 });
}
