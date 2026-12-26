import {createHash} from 'node:crypto';
import {check,identifier,str,uuid,type AssetRow,type LocationRow} from './estate-snapshot.ts';
// Version-neutral normalized offline file format; not a claim about any Maximo API.
// Trusted integration administrator configures one source/org/site, and exact identity
// bindings for locations/assets. Nothing is transmitted to or changed in Maximo/Ruby.
export type MaximoMapping={
 tenantId:string;siteId:string;sourceId:string;organization:string;externalSite:string;
 locations:Readonly<Record<string,string>>;assets:Readonly<Record<string,string>>;
};
export type NormalizedAsset={organization:string;site:string;assetNumber:string;locationCode:string;description:string;sourceVersion:string};
type Outcome='MATCHED'|'DIFFERENT'|'NEW_CANDIDATE'|'CONFLICT'|'INVALID';
export type ReconciliationRow={row:number;assetNumber:string|null;outcome:Outcome;reason:string;sourceHash:string|null;rubyAssetId:string|null;rubyLocationId:string|null};
const own=(map:Readonly<Record<string,string>>,key:string)=>Object.hasOwn(map,key)?map[key]:undefined;
function parse(raw:any):NormalizedAsset{
 check(raw&&typeof raw==='object'&&!Array.isArray(raw)&&Object.keys(raw).every(k=>['organization','site','assetNumber','locationCode','description','sourceVersion'].includes(k)),'Unknown normalized source fields');
 return {organization:str(raw.organization,80,'organization'),site:str(raw.site,80,'external site'),assetNumber:str(raw.assetNumber,80,'asset number'),locationCode:str(raw.locationCode,80,'location code'),description:str(raw.description,200,'description'),sourceVersion:str(raw.sourceVersion,200,'source version')};
}
export function reconcileMaximo(mapping:MaximoMapping,tenant:string,site:string,source:string,raw:unknown,estate:{locations:LocationRow[];assets:AssetRow[]}){
 check(mapping&&mapping.tenantId===tenant&&mapping.siteId===site&&mapping.sourceId===source&&identifier(source)&&uuid(site),'Integration mapping scope not authorized','DENIED');
 str(mapping.organization,80,'configured organization');str(mapping.externalSite,80,'configured external site');
 check(mapping.locations&&mapping.assets&&typeof mapping.locations==='object'&&typeof mapping.assets==='object'&&!Array.isArray(mapping.locations)&&!Array.isArray(mapping.assets),'Invalid integration mapping');
 check(Array.isArray(raw)&&raw.length>=1&&raw.length<=200,'Preview requires 1–200 normalized records');
 check(estate.locations.every(l=>l.tenant===tenant&&l.site===site)&&estate.assets.every(a=>a.tenant===tenant&&a.site===site),'Repository scope violation','ERROR');
 const locations=new Set(estate.locations.map(x=>x.id)),assets=new Map(estate.assets.map(x=>[x.id,x]));
 const seenTargets=new Set<string>();
 for(const [external,target] of Object.entries(mapping.assets)){
  str(external,80,'configured asset number');check(uuid(target)&&!seenTargets.has(target),'Invalid or duplicate asset binding');seenTargets.add(target);
 }
 for(const [external,target] of Object.entries(mapping.locations)){str(external,80,'configured location');check(uuid(target),'Invalid location binding')}
 const parsed=raw.map(r=>{try{return parse(r)}catch{return null}});
 const repeated=new Map<string,number>();
 for(const x of parsed)if(x&&x.organization===mapping.organization&&x.site===mapping.externalSite)repeated.set(x.assetNumber,(repeated.get(x.assetNumber)??0)+1);
 const rows:ReconciliationRow[]=parsed.map((x,i)=>{
  const result=(outcome:Outcome,reason:string,rubyAssetId:string|null=null,rubyLocationId:string|null=null):ReconciliationRow=>({row:i+1,assetNumber:x?.assetNumber??null,outcome,reason,sourceHash:x?createHash('sha256').update(JSON.stringify(x)).digest('hex'):null,rubyAssetId,rubyLocationId});
  if(!x)return result('INVALID','Required fields missing, unknown or invalid');
  if(x.organization!==mapping.organization||x.site!==mapping.externalSite)return result('CONFLICT','Source organization or site does not match configured scope');
  if((repeated.get(x.assetNumber)??0)>1)return result('CONFLICT','Duplicate source asset number in batch');
  const loc=own(mapping.locations,x.locationCode);
  if(!loc||!locations.has(loc))return result('CONFLICT','No valid Ruby location binding');
  const bound=own(mapping.assets,x.assetNumber);
  if(bound){
   const existing=assets.get(bound);
   if(!existing)return result('CONFLICT','Asset binding not found in authorized site',null,loc);
   if(existing.location!==loc)return result('CONFLICT','Bound asset location differs; manual review',existing.id,loc);
   if(existing.name!==x.description||existing.tag!==x.assetNumber)return result('DIFFERENT','Bound asset description or tag differs; manual review',existing.id,loc);
   return result('MATCHED','Exact configured identity, location, tag and description',existing.id,loc);
  }
  // A tag match alone is never proof of external identity. Conservative case-folded
  // collision check prevents suggesting a duplicate asset for obvious near matches.
  if(estate.assets.some(a=>a.tag.toUpperCase()===x.assetNumber.toUpperCase()))return result('CONFLICT','Existing tag without configured external identity; manual binding required',null,loc);
  return result('NEW_CANDIDATE','No configured asset binding or tag collision; review only',null,loc);
 });
 const counts={MATCHED:0,DIFFERENT:0,NEW_CANDIDATE:0,CONFLICT:0,INVALID:0};for(const row of rows)counts[row.outcome]++;
 return {sourceId:source,siteId:site,counts,rows,readOnly:true};
}
