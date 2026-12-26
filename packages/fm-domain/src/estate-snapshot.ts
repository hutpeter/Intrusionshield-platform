import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { FMError } from './fm.ts';
export const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
export const identifier=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=200&&v.trim()===v&&!/[\x00-\x1f\x7f]/.test(v);
export function check(condition:unknown,message:string,code='VALIDATION'):asserts condition{if(!condition)throw new FMError(code,message)}
export function str(value:unknown,max:number,label:string):string{
 check(identifier(value)&&value.length<=max,'Invalid '+label);return value;
}
const nullable=(v:unknown,max:number,label:string)=>v===null?null:str(v,max,label);
const id=(v:unknown,label:string)=>{check(uuid(v),'Invalid '+label);return v};
const kinds=['SITE','BUILDING','FLOOR','SPACE'] as const;
type Kind=typeof kinds[number];
type Status='ACTIVE'|'OUT_OF_SERVICE'|'RETIRED';
export type LocationRow={tenant:string;id:string;site:string;parent:string|null;kind:Kind;code:string;name:string;timezone:string|null};
export type AssetRow={tenant:string;id:string;site:string;location:string;tag:string;name:string;category:string;status:Status;manufacturer:string|null;model:string|null;serial:string|null;condition:number|null;version:number};
export type EstateSnapshot={sourceTenant:string;locations:LocationRow[];assets:AssetRow[];digest:string};
const byId=(a:{id:string},b:{id:string})=>a.id<b.id?-1:a.id>b.id?1:0;
export function validateEstate(sourceTenant:string,locations:readonly unknown[],assets:readonly unknown[]):EstateSnapshot{
 str(sourceTenant,200,'source tenant');
 check(Array.isArray(locations)&&locations.length>0&&locations.length<=10000&&Array.isArray(assets)&&assets.length<=20000,'Estate size is outside the bounded import limit');
 const ids=new Map<string,LocationRow>(),codes=new Set<string>(),assetIds=new Set<string>(),tags=new Set<string>();
 const locs=locations.map((raw:any):LocationRow=>{
  check(raw&&typeof raw==='object'&&raw.tenant===sourceTenant,'Location tenant mismatch');
  check(kinds.includes(raw.kind),'Invalid location kind');
  const row:LocationRow={tenant:sourceTenant,id:id(raw.id,'location id'),site:id(raw.site,'site id'),parent:raw.parent===null?null:id(raw.parent,'parent id'),kind:raw.kind,code:str(raw.code,80,'location code'),name:str(raw.name,200,'location name'),timezone:nullable(raw.timezone,80,'timezone')};
  check(!ids.has(row.id)&&!codes.has(row.code),'Duplicate location id or code');ids.set(row.id,row);codes.add(row.code);
  return row;
 });
 for(const row of locs){
  if(row.kind==='SITE'){
   check(row.parent===null&&row.site===row.id&&row.timezone!==null,'Invalid site root');
   try{new Intl.DateTimeFormat('en',{timeZone:row.timezone})}catch{throw new FMError('VALIDATION','Invalid site time zone')}
  }else{
   const p=ids.get(row.parent??'');check(p&&p.site===row.site&&p.kind===kinds[kinds.indexOf(row.kind)-1]&&row.timezone===null,'Invalid location ancestry or scope');
  }
 }
 const as=assets.map((raw:any):AssetRow=>{
  check(raw&&typeof raw==='object'&&raw.tenant===sourceTenant,'Asset tenant mismatch');
  check(['ACTIVE','OUT_OF_SERVICE','RETIRED'].includes(raw.status),'Invalid asset status');
  check(raw.condition===null||Number.isInteger(raw.condition)&&raw.condition>=1&&raw.condition<=5,'Invalid condition');
  check(Number.isInteger(raw.version)&&raw.version>0&&raw.version<=2147483647,'Invalid asset version');
  const row:AssetRow={tenant:sourceTenant,id:id(raw.id,'asset id'),site:id(raw.site,'site id'),location:id(raw.location,'asset location'),tag:str(raw.tag,80,'asset tag'),name:str(raw.name,200,'asset name'),category:str(raw.category,200,'asset category'),status:raw.status,manufacturer:nullable(raw.manufacturer,200,'manufacturer'),model:nullable(raw.model,200,'model'),serial:nullable(raw.serial,200,'serial'),condition:raw.condition,version:raw.version};
  check(ids.get(row.location)?.site===row.site,'Asset location scope mismatch');
  check(!assetIds.has(row.id)&&!tags.has(row.tag),'Duplicate asset ID or tag');assetIds.add(row.id);tags.add(row.tag);return row;
 });
 locs.sort((a,b)=>kinds.indexOf(a.kind)-kinds.indexOf(b.kind)||byId(a,b));as.sort(byId);
 const canonical={sourceTenant,locations:locs,assets:as};
 return {...canonical,digest:createHash('sha256').update(JSON.stringify(canonical)).digest('hex')};
}
// Offline operator only: read a single source tenant in one consistent SQLite transaction.
// Opens read-only; never creates a database or invokes demo seeding.
export function readEstateSnapshot(path:string,sourceTenant:string):EstateSnapshot{
 str(sourceTenant,200,'source tenant');
 check(typeof path==='string'&&path.length>0&&path!==':memory:','Existing SQLite path required');
 const db=new DatabaseSync(path,{readOnly:true});
 try{
  db.exec('BEGIN');
  const locations=db.prepare('SELECT tenant,id,site,parent,kind,code,name,timezone FROM locations WHERE tenant=? LIMIT 10001').all(sourceTenant);
  const assets=db.prepare('SELECT tenant,id,site,location,tag,name,category,status,manufacturer,model,serial,condition,version FROM assets WHERE tenant=? LIMIT 20001').all(sourceTenant);
  const snapshot=validateEstate(sourceTenant,locations,assets);db.exec('COMMIT');return snapshot;
 }finally{db.close()}
}
