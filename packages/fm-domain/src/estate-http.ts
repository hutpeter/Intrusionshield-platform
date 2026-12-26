import type {IncomingMessage,ServerResponse} from 'node:http';
import {FMError} from './fm.ts';
import {FmsAccessBoundary} from './platform-access.ts';
import {SqlEstateRepository} from './estate-sql.ts';
import {check,identifier,uuid} from './estate-snapshot.ts';
import {reconcileMaximo,type MaximoMapping} from './maximo-preview.ts';

export interface EstateHttpDependencies{
 access:FmsAccessBoundary;
 repository:SqlEstateRepository;
 // Server-side lookup scoped to validated tenant/site/source. Never take mappings from body.
 mapping(tenant:string,site:string,source:string):Promise<MaximoMapping|null>;
}
const root='/api/fm/estate/v1/sites/';
const json=(res:ServerResponse,status:number,data:unknown)=>{
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'"});
 res.end(JSON.stringify(data));
};
async function body(req:IncomingMessage){
 check(/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''),'JSON body required');
 const chunks:Buffer[]=[];let bytes=0;
 // Stop buffering once limit exceeded. Drain the request (rather than allocating)
 // and respond; host/reverse proxy must also enforce its own request size/time limits.
 for await(const c of req){bytes+=c.length;if(bytes<=262144)chunks.push(Buffer.from(c));}
 check(bytes<=262144,'Preview body too large');
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw new FMError('VALIDATION','Invalid JSON')}
}
function query(u:URL){
 for(const k of u.searchParams.keys())check(['limit','after'].includes(k)&&u.searchParams.getAll(k).length===1,'Unknown or repeated query parameter');
 const limitText=u.searchParams.get('limit')??'100',after=u.searchParams.get('after');
 check(/^\d{1,3}$/.test(limitText)&&Number(limitText)>=1&&Number(limitText)<=200&&(after===null||uuid(after)),'Invalid page');
 return {limit:Number(limitText),after};
}
// Mount on the authenticated Ruby host's HTTP stack. No standalone listener, no
// demo session route/cookies, no licence bypass, no client-supplied tenant or role.
// Prefix matched externally or via this handler; unsupported routes fail closed.
export function createEstateHandler(deps:EstateHttpDependencies){
 return async (req:IncomingMessage,res:ServerResponse)=>{
  try{
   const url=new URL(req.url??'/','http://ruby.internal');
   check((req.url??'').startsWith(root)&&url.pathname.startsWith(root),'Unknown route','NOT_FOUND');
   const tail=url.pathname.slice(root.length).split('/');
   check(tail.length===2&&uuid(tail[0])&&['locations','assets','maximo-preview'].includes(tail[1]),'Unknown route','NOT_FOUND');
   const [site,op]=tail;
   check((op==='maximo-preview'&&req.method==='POST')||(op!=='maximo-preview'&&req.method==='GET'),'Unknown route','NOT_FOUND');
   const token=/^Bearer ([^\s,]+)$/i.exec(req.headers.authorization??'')?.[1];
   check(token&&token.length<=16384,'Authentication required','DENIED');
   const resource=op==='locations'?'fms.location':op==='assets'?'fms.asset':'fms.integration';
   const action=op==='maximo-preview'?'preview':'read';
   const c=await deps.access.context(token,{resource,action,siteId:site});
   if(op==='maximo-preview'){
    check(c.role==='ADMIN'||c.role==='SUPERVISOR','Integration preview requires a management role','DENIED');
    // Preview exposes asset reconciliation details. Enforce both underlying read permissions.
    for(const r of ['fms.location','fms.asset']){
     const read=await deps.access.context(token,{resource:r,action:'read',siteId:site});
     check(read.tenantId===c.tenantId&&read.actorId===c.actorId&&read.role===c.role,'Session scope changed','DENIED');
    }
    check(url.search==='', 'Preview does not accept query parameters');
    const b=await body(req);
    check(b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===2&&Object.hasOwn(b,'sourceId')&&Object.hasOwn(b,'records')&&identifier(b.sourceId)&&Array.isArray(b.records)&&b.records.length>=1&&b.records.length<=200,'Expected sourceId and 1–200 records');
    const mapping=await deps.mapping(c.tenantId,site,b.sourceId);
    check(mapping&&mapping.tenantId===c.tenantId&&mapping.siteId===site&&mapping.sourceId===b.sourceId,'Integration source not authorized','DENIED');
    const estate=await deps.repository.reconciliationEstate(c,site);
    json(res,200,reconcileMaximo(mapping,c.tenantId,site,b.sourceId,b.records,estate));return;
   }
   const {limit,after}=query(url);
   if(op==='locations'){json(res,200,await deps.repository.locations(c,site,limit,after));return}
   const p=await deps.repository.assets(c,site,limit,after);
   // Preserve the existing requester's reduced asset view.
   const items=c.role==='REQUESTER'?p.items.map(({id,site,location,tag,name,status})=>({id,site,location,tag,name,status})):p.items;
   json(res,200,{items,next:p.next});
  }catch(e){
   // No details of tokens, backend SQL or policy failures are returned.
   if(e instanceof FMError&&['VALIDATION','DENIED','NOT_FOUND','CONFLICT'].includes(e.code)){
    json(res,{VALIDATION:400,DENIED:403,NOT_FOUND:404,CONFLICT:409}[e.code]!,{error:e.code,message:e.code==='DENIED'?'FMS access not authorized':e.message});return;
   }
   json(res,500,{error:'ERROR',message:'Estate operation failed'});
  }
 }
}
