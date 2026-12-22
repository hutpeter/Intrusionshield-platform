// Native HTTP transport, no external middleware or caller-supplied identity.
import {createServer} from 'node:http';
const MAX_BODY=64*1024;
const paths=/^\/api\/v1\/(?:privacy\/workspace\/session$|privacy\/incidents(?:\/|$)|security\/detection\/)/;
const safeHeaders=['authorization','content-type','if-match','accept'];
const headersBase={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Type':'application/json; charset=utf-8'};
function reply(res,status,body){if(!res.headersSent)res.writeHead(status,headersBase);res.end(JSON.stringify(body))}
function duplicate(req,name){return req.rawHeaders.filter((value,i)=>i%2===0&&value.toLowerCase()===name).length>1}
async function body(req){
 const declared=req.headers['content-length'];
 if(declared!==undefined&&(!/^\d+$/.test(declared)||Number(declared)>MAX_BODY))return null;
 const chunks=[];let total=0;
 for await(const chunk of req.iterator({destroyOnReturn:false})){total+=chunk.length;if(total>MAX_BODY)return null;chunks.push(chunk)}
 return Buffer.concat(chunks);
}
export function createPrivacyHttpServer(service){
 if(typeof service?.handler!=='function'||typeof service.ready!=='function')throw Error('Privacy service required');
 const server=createServer({maxHeaderSize:16*1024,requestTimeout:15000,headersTimeout:10000},async(req,res)=>{
  try{
   const target=req.url??'';
   if(!target.startsWith('/')||target.startsWith('//')||/[\\\x00-\x20\x7f]/.test(target)||target.length>4096){reply(res,400,{error:'INVALID_TARGET'});return}
   const url=new URL(target,'http://ruby-privacy.internal');
   if(url.origin!=='http://ruby-privacy.internal'||url.pathname!==target.split('?')[0]){reply(res,400,{error:'INVALID_TARGET'});return}
   if(target==='/health/live'||target==='/health/ready'){
    if(req.method!=='GET'){reply(res,405,{error:'METHOD_NOT_ALLOWED'});return}
    if(target==='/health/live'){reply(res,200,{status:'live'});return}
    let deadline;
    try{
     const ok=await Promise.race([service.ready(),new Promise(resolve=>{deadline=setTimeout(()=>resolve(false),3000)})]);
     reply(res,ok===true?200:503,{status:ok===true?'ready':'unavailable'});
    }finally{clearTimeout(deadline)}
    return;
   }
   if(!paths.test(url.pathname)){reply(res,404,{error:'NOT_FOUND'});return}
   if(!['GET','POST','PATCH','PUT','DELETE'].includes(req.method)){reply(res,405,{error:'METHOD_NOT_ALLOWED'});return}
   if(safeHeaders.some(h=>duplicate(req,h))){reply(res,400,{error:'DUPLICATE_HEADER'});return}
   if(req.headers['content-encoding']!==undefined){reply(res,415,{error:'UNSUPPORTED_ENCODING'});return}
   const data=await body(req);
   if(data===null){res.setHeader('Connection','close');reply(res,413,{error:'TOO_LARGE'});return}
   if(req.method==='GET'&&data.length){reply(res,400,{error:'UNEXPECTED_BODY'});return}
   const headers=new Headers();for(const h of safeHeaders){const v=req.headers[h];if(typeof v==='string')headers.set(h,v)}
   const request=new Request(url,{method:req.method,headers,...(req.method!=='GET'?{body:data}: {})});
   const result=await service.handler(request);
   const outgoing={...headersBase};
   for(const h of ['content-type','etag','allow','retry-after']){const v=result.headers.get(h);if(v!==null)outgoing[h]=v}
   res.writeHead(result.status,outgoing);res.end(Buffer.from(await result.arrayBuffer()));
  }catch{if(!res.destroyed&&!res.headersSent)reply(res,503,{error:'SERVICE_UNAVAILABLE'});else res.destroy()}
 });
 server.keepAliveTimeout=5000;server.maxRequestsPerSocket=100;return server;
}
