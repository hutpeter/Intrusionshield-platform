import type {IncomingMessage,ServerResponse} from 'node:http';
import {FMError} from './fm.ts';
import {check,uuid} from './estate-snapshot.ts';
import {FmsAccessBoundary} from './platform-access.ts';
import {SqlReactivePilot,type Transition} from './reactive-pilot.ts';
const root='/api/fm/pilot/v1/sites/';
const steps:Readonly<Record<string,Transition>>=Object.freeze({start:'START',hold:'HOLD',resume:'RESUME',complete:'COMPLETE',return:'RETURN',close:'CLOSE',cancel:'CANCEL',reopen:'REOPEN'});
function send(res:ServerResponse,status:number,data:unknown){
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'"});res.end(JSON.stringify(data));
}
async function body(req:IncomingMessage,keys:readonly string[]){
 check(/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''),'JSON body required');
 let n=0;const chunks:Buffer[]=[];
 for await(const x of req){n+=x.length;if(n<=32768)chunks.push(Buffer.from(x))}
 check(n<=32768,'Body too large');
 let b:any;try{b=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw new FMError('VALIDATION','Invalid JSON')}
 check(b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===keys.length&&keys.every(k=>Object.hasOwn(b,k)),'Unexpected or missing command fields');
 return b;
}
function page(u:URL){
 for(const k of u.searchParams.keys())check(['limit','after'].includes(k)&&u.searchParams.getAll(k).length===1,'Unexpected query parameter');
 const raw=u.searchParams.get('limit')??'100',after=u.searchParams.get('after');check(/^\d{1,3}$/.test(raw),'Invalid page size');return {limit:Number(raw),after};
}
// Mount only on Ruby's authenticated host, in a separately enabled pilot route.
// No listener, persona, identity claims from clients, or public SQL execution.
export function createReactiveHandler(access:FmsAccessBoundary,pilot:SqlReactivePilot){
 return async(req:IncomingMessage,res:ServerResponse)=>{
  try{
   const u=new URL(req.url??'/','http://ruby.internal');
   check((req.url??'').startsWith(root)&&u.pathname.startsWith(root),'Unknown route','NOT_FOUND');
   const parts=u.pathname.slice(root.length).split('/'),[site,collection,id,op]=parts;
   check(parts.length>=2&&parts.length<=4&&uuid(site)&&['requests','work'].includes(collection)&&(id===undefined||uuid(id)),'Unknown route','NOT_FOUND');
   let resource=collection==='requests'?'fms.request':'fms.work',permission:string;
   const isGet=req.method==='GET';
   if(isGet){check(parts.length===2||parts.length===3||parts.length===4&&op==='audit','Unknown route','NOT_FOUND');permission=op==='audit'?'audit':'read'}
   else{
    check(req.method==='POST','Unknown route','NOT_FOUND');
    if(collection==='requests'&&parts.length===2)permission='submit';
    else if(collection==='requests'&&parts.length===4&&['assign','reject'].includes(op))permission=op;
    else if(collection==='work'&&parts.length===4&&(op==='reassign'||Object.hasOwn(steps,op)))permission=op;
    else throw new FMError('NOT_FOUND','Unknown route');
   }
   const token=/^Bearer ([^\s,]+)$/i.exec(req.headers.authorization??'')?.[1];check(token&&token.length<=16384,'Authentication required','DENIED');
   const c=await access.context(token,{resource,action:permission,siteId:site});
   if(isGet){
    if(id){check(u.search==='', 'Detail does not accept query parameters');send(res,200,permission==='audit'?await pilot.audit(c,site,collection==='requests'?'REQUEST':'WORK',id):collection==='requests'?await pilot.request(c,site,id):await pilot.work(c,site,id));return}
    const {limit,after}=page(u);send(res,200,await pilot.list(c,site,collection==='requests'?'REQUEST':'WORK',limit,after));return;
   }
   check(u.search==='', 'Commands do not accept query parameters');
   let output;
   if(permission==='submit')output=await pilot.submit(c,site,await body(req,['commandId','location','asset','description']));
   else if(permission==='assign')output=await pilot.assign(c,site,{...await body(req,['commandId','version','assignee','priority']),id});
   else if(permission==='reject')output=await pilot.reject(c,site,{...await body(req,['commandId','version','reason']),id});
   else if(permission==='reassign')output=await pilot.reassign(c,site,{...await body(req,['commandId','version','assignee','reason']),id});
   else output=await pilot.transition(c,site,{...await body(req,['commandId','version','reason']),id,action:steps[permission]});
   send(res,200,output);
  }catch(e){
   if(e instanceof FMError&&['VALIDATION','DENIED','NOT_FOUND','CONFLICT'].includes(e.code)){
    send(res,{VALIDATION:400,DENIED:403,NOT_FOUND:404,CONFLICT:409}[e.code]!,{error:e.code,message:e.code==='DENIED'?'FMS access not authorized':e.message});return;
   }
   // Client must retain the command ID after 5xx; outcome may be unknown.
   send(res,500,{error:'ERROR',message:'Pilot operation failed; reconcile or retry the identical command ID for a mutation'});
  }
 };
}
