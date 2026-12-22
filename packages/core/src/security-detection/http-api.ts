import {SecurityDetectionEngine,SecurityDetectionError,securityUuid,type SecurityActor,type AlertReview} from './engine.js';
export interface SecurityIdentityPort {authenticate(token:string):Promise<SecurityActor|null>}
const base='/api/v1/security/detection';
const response=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
type Body=Record<string,unknown>;
function exact(b:Body,keys:string[]){if(Object.keys(b).length!==keys.length||!keys.every(k=>Object.hasOwn(b,k)))throw new SecurityDetectionError('INVALID','Unexpected request fields')}
async function body(req:Request):Promise<Body>{
 if(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')throw new SecurityDetectionError('INVALID','JSON required');
 if(!req.body)throw new SecurityDetectionError('INVALID','Body required');
 const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let bytes=0,text='';
 try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>65536){await reader.cancel();throw new SecurityDetectionError('INVALID','Request too large')}text+=decoder.decode(value,{stream:true})}text+=decoder.decode();const v:unknown=JSON.parse(text);if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Invalid');return v as Body}
 catch{throw new SecurityDetectionError('INVALID','Invalid or oversized JSON')}finally{reader.releaseLock()}
}
function str(v:unknown):string{if(typeof v!=='string')throw new SecurityDetectionError('INVALID','Invalid field');return v}
export function createSecurityDetectionHttpHandler(engine:SecurityDetectionEngine,identity:SecurityIdentityPort){
 return async(req:Request):Promise<Response>=>{
  try{
   const u=new URL(req.url),path=u.pathname;if(!path.startsWith(base+'/'))return response(404,{error:'NOT_FOUND'});
   const h=req.headers.get('authorization');if(!h||!/^Bearer [A-Za-z0-9._~+\/-]{1,8192}={0,2}$/i.test(h))return response(401,{error:'UNAUTHENTICATED'});
   const actor=await identity.authenticate(h.slice(7));if(!actor||!securityUuid(actor.tenantId)||!securityUuid(actor.identityId))return response(401,{error:'UNAUTHENTICATED'});
   if(req.method==='GET'){
    if(!['/rules','/alerts','/audit'].includes(path.slice(base.length)))return response(404,{error:'NOT_FOUND'});
    if([...u.searchParams.keys()].some(k=>!['offset','limit'].includes(k)||u.searchParams.getAll(k).length!==1))return response(422,{error:'INVALID'});
    const offset=u.searchParams.get('offset')??'0',limit=u.searchParams.get('limit')??'50';if(!/^\d{1,4}$/.test(offset)||!/^\d{1,3}$/.test(limit))return response(422,{error:'INVALID'});
    return response(200,path===base+'/rules'?await engine.rules(actor,Number(offset),Number(limit)):path===base+'/alerts'?await engine.alerts(actor,Number(offset),Number(limit)):await engine.audit(actor,Number(offset),Number(limit)));
   }
   if(req.method!=='POST')return response(405,{error:'METHOD_NOT_ALLOWED'});
   if(u.search)return response(422,{error:'INVALID'});
   const b=await body(req);
   if(path===base+'/events'){exact(b,['eventRef']);return response(200,await engine.ingest(actor,str(b.eventRef)))}
   if(path===base+'/rules'){exact(b,['definition']);return response(201,await engine.draft(actor,b.definition))}
   if(path===base+'/simulate'){exact(b,['definition','events']);if(!Array.isArray(b.events))return response(422,{error:'INVALID'});return response(200,await engine.simulate(actor,b.definition,b.events))}
   const match=/^\/api\/v1\/security\/detection\/(rules|alerts)\/([a-f0-9-]+)\/(draft|approve|retire|review)$/.exec(path);if(!match||!securityUuid(match[2]))return response(404,{error:'NOT_FOUND'});
   const [,kind,id,command]=match;
   if(kind==='rules'&&command==='draft'){exact(b,['definition']);return response(201,await engine.draft(actor,b.definition,id))}
   if(kind==='rules'&&command==='approve'){exact(b,['version']);if(typeof b.version!=='number')return response(422,{error:'INVALID'});return response(200,await engine.approve(actor,id,b.version))}
   if(kind==='rules'&&command==='retire'){exact(b,['reason']);return response(200,await engine.retire(actor,id,str(b.reason)))}
   if(kind==='alerts'&&command==='review'){exact(b,['decision','reason']);return response(200,await engine.review(actor,id,str(b.decision) as AlertReview['decision'],str(b.reason)))}
   return response(404,{error:'NOT_FOUND'});
  }catch(e){const status=e instanceof SecurityDetectionError?({INVALID:422,FORBIDDEN:403,NOT_FOUND:404,CONFLICT:409,UNAVAILABLE:503,INTEGRITY:503})[e.code]:503;return response(status,{error:status===503?'SERVICE_UNAVAILABLE':(e as SecurityDetectionError).code})}
 };
}
