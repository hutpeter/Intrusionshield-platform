export type Session={identityLabel:string;tenantLabel:string;permissions:readonly string[];getAccessToken:()=>Promise<string|null>;signOut:()=>void|Promise<void>};
export class ApiError extends Error{readonly status:number;constructor(status:number,message:string){super(message);this.status=status}}
const messages:Record<number,string>={401:'Your session has expired. Sign in again.',403:'You do not have permission for this operation.',404:'This record or integration is unavailable.',409:'The record changed or this operation conflicts with an earlier action.',412:'The case changed since it was loaded. Refresh and review before submitting again.',422:'The request did not satisfy the case or rule requirements.',428:'The case version is required.',503:'The service or a required integration is unavailable.'};
export const privacyBase='/api/v1/privacy/incidents',securityBase='/api/v1/security/detection';
export const pathId=(v:string)=>{if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v))throw new Error('Invalid record identifier');return v};
export function createClient(session:Session,request:typeof fetch=fetch){
 async function call<T>(path:string,opts:{body?:unknown;version?:number;signal?:AbortSignal}={}):Promise<T>{
  if(!(path===privacyBase||path.startsWith(privacyBase+'/')||path.startsWith(privacyBase+'?')||path.startsWith(securityBase+'/')))throw new Error('Invalid API route');
  const target=new URL(path,'https://ruby.invalid');if(target.origin!=='https://ruby.invalid'||!(target.pathname===privacyBase||target.pathname.startsWith(privacyBase+'/')||target.pathname.startsWith(securityBase+'/')))throw new Error('Invalid API route');
  const token=await session.getAccessToken();if(!token)throw new ApiError(401,messages[401]);
  const headers:Record<string,string>={Authorization:'Bearer '+token,Accept:'application/json'};
  if(opts.body!==undefined)headers['Content-Type']='application/json';
  if(opts.version!==undefined){if(!Number.isSafeInteger(opts.version)||opts.version<1)throw new Error('Invalid case version');headers['If-Match']='"'+opts.version+'"'}
  const res=await request(target.pathname+target.search,{method:opts.body===undefined?'GET':'POST',headers,body:opts.body===undefined?undefined:JSON.stringify(opts.body),credentials:'same-origin',cache:'no-store',redirect:'error',signal:opts.signal});
  if(!res.ok)throw new ApiError(res.status,messages[res.status]??'The operation could not be completed.');
  try{return await res.json() as T}catch{throw new ApiError(503,'The service returned an invalid response.')}
 }
 return {get:<T>(path:string,signal?:AbortSignal)=>call<T>(path,{signal}),post:<T>(path:string,body:unknown,version?:number)=>call<T>(path,{body,version}),caseCommand:<T>(id:string,version:number,command:string,body:unknown)=>{if(!/^[a-z-]+$/.test(command))throw new Error('Invalid case command');return call<T>(privacyBase+'/'+pathId(id)+'/'+command,{body,version})}};
}
export type Client=ReturnType<typeof createClient>;
export type Row={id:string;version:number;title:string;category:string;severity:string;stage:string;breach:string;reportedAt:string;persons:number|null;decision?:string|null;notificationDecision?:string;openObligations?:number;overdueObligations?:number;nextDeadline?:string|null;causes?:string[];risk?:string};
export type Incident=Row&{description:string;discoveryAt:string;ownerId:string;reporterId:string;investigatorIds?:string[];reviewCycle?:number;dataCategories:string[];systems:string[];tasks:{id:string;title:string;done:boolean}[];comments:{by:string;at:string;text:string}[];timeline:{sequence:number;at:string;actorId:string;type:string;reference:string;hash:string}[];assessments:{id:string;cycle?:number;rating:string;score:number;rationale:string;decision?:{rrosh:string;rationale:string}}[];obligations:{id:string;framework:string;recipient:string;status:string;deadline:string|null;rule?:{fulfillment?:string}}[];rootCause?:string;lessons?:string};
export type Analytics={asOf:string;totals:{incidents:number;open:number;closed:number;confirmedBreaches:number;openHighCritical:number;knownAffectedSum:number;unknownAffectedCases:number};bySeverity:Record<string,number>;byStage:Record<string,number>;byDeadline:Record<string,number>;byDecision:Record<string,number>;workReasons:Record<string,number>;monthly:{month:string;reported:number;confirmed:number}[];correctiveTasks:{total:number;open:number;completed:number}};
export type Page<T>={items:T[];total:number;nextOffset:number|null};
export type CursorPage<T>={items:T[];nextCursor:string|null};
