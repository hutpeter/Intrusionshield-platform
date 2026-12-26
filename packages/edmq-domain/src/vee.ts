import { DomainError, type Point } from './edmq.ts';
export type EstimateMethod='LINEAR_INTERPOLATION'|'BOUNDED_LINEAR'|'LAST_VALID'|'TRAILING_MEAN'|'PRIOR_DAY'|'PRIOR_WEEK';
export type ResolutionMethod=EstimateMethod|'MANUAL'|'SELECT_RAW';
export type ResolutionRequest={method:ResolutionMethod;reason:string;manualValue?:number;selectedRawId?:string};
type Original={rawId:string;value:number;unit:string};
type Review={id:string;status:string};
export type Witness={timestamp:string;rawIds:string[];reviewIds:string[]};
export const methods:ResolutionMethod[]=['MANUAL','SELECT_RAW','LINEAR_INTERPOLATION','BOUNDED_LINEAR','LAST_VALID','TRAILING_MEAN','PRIOR_DAY','PRIOR_WEEK'];
export const estimators:EstimateMethod[]=['LINEAR_INTERPOLATION','BOUNDED_LINEAR','LAST_VALID','TRAILING_MEAN','PRIOR_DAY','PRIOR_WEEK'];
const check:(ok:unknown,msg:string)=>asserts ok=(ok,msg)=>{if(!ok)throw new DomainError(msg);};
export function originalValue(p:Point,rows:Original[]):number|null{
 if(rows.length!==1||rows[0].unit!==p.unit)return null;
 const value=rows[0].value*p.multiplier;
 return Number.isFinite(value)&&value>=p.min&&value<=p.max?value:null;
}
/** Deterministic bounded original-data-only estimates; witness includes searched empty/bad slots. */
export function estimate(p:Point,timestamp:string,method:EstimateMethod,groups:Map<string,Original[]>,reviews:Map<string,Review[]>){
 const target=Date.parse(timestamp),step=p.intervalMinutes*60000,start=Date.parse(p.windowStart),end=Date.parse(p.windowEnd);
 const witness=new Map<string,Witness>(),inputIds:string[]=[];
 const read=(t:number)=>{check(t>=start&&t<end,'Estimation evidence outside registered window');const ts=new Date(t).toISOString(),rows=groups.get(ts)||[];
  // A raw reading subject to an active/pending review is not an unreviewed original input.
  // Empty slots may have independently approved estimates; those do not change raw evidence.
  const reviewIds=rows.length?(reviews.get(ts)||[]).filter(r=>r.status==='APPROVED'||r.status==='PENDING').map(r=>r.id).sort():[];
  witness.set(ts,{timestamp:ts,rawIds:rows.map(r=>r.rawId).sort(),reviewIds});
  return {rows,value:reviewIds.length?null:originalValue(p,rows)};
 };
 const valid=(t:number)=>{const r=read(t);check(r.value!==null,'Estimation requires valid original input evidence');inputIds.push(r.rows[0].rawId);return r.value;};
 check((groups.get(timestamp)||[]).length===0,'Estimation is only for missing original intervals');
 let value:number;
 if(method==='LINEAR_INTERPOLATION'){const a=valid(target-step),b=valid(target+step);value=a/2+b/2;}
 else if(method==='BOUNDED_LINEAR'){
  const seek=(direction:number)=>{for(let i=1;i<=8;i++){const t=target+direction*i*step,r=read(t);if(r.value!==null){inputIds.push(r.rows[0].rawId);return {t,v:r.value};}check(r.rows.length===0,'Bounded interpolation cannot bridge invalid or duplicate original readings');}throw new DomainError('No valid bounding observation within eight intervals');};
  const a=seek(-1),b=seek(1);check((b.t-a.t)/step-1<=8,'Interpolation gap exceeds eight missing intervals');const weight=(target-a.t)/(b.t-a.t);value=a.v*(1-weight)+b.v*weight;
 }
 else if(method==='LAST_VALID'){
  let found:number|undefined;
  for(let i=1;i<=4;i++){const r=read(target-i*step);if(r.value!==null){found=r.value;inputIds.push(r.rows[0].rawId);break;}check(r.rows.length===0,'Last-valid estimation cannot bridge invalid or duplicate original readings');}
  check(found!==undefined,'No valid preceding observation within four intervals');value=found;
 }
 else if(method==='TRAILING_MEAN'){value=[1,2,3].map(i=>valid(target-i*step)).reduce((sum,v)=>sum+v/3,0);}
 else if(method==='PRIOR_DAY'||method==='PRIOR_WEEK'){const offset=(method==='PRIOR_DAY'?1:7)*86400000;check(offset%step===0,'Prior-period method requires aligned UTC cadence');value=valid(target-offset);}
 else throw new DomainError('Unsupported estimation method');
 check(Number.isFinite(value)&&value>=p.min&&value<=p.max,'Estimated normalized value outside configured range');
 return {value,inputIds:inputIds.sort(),witness:[...witness.values()].sort((a,b)=>a.timestamp.localeCompare(b.timestamp))};
}
