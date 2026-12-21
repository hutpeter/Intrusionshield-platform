// Synthetic-only development workbench. Never expose this process to a network.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {IncidentService,MemoryIncidentRepository,IncidentError,defaultRiskPolicy} from '../../src/privacy-incidents/index.ts';
const token=randomBytes(24).toString('hex');
const repo=new MemoryIncidentRepository();
const roles={investigator:{tenantId:'synthetic-tenant',identityId:'demo-investigator'},officer:{tenantId:'synthetic-tenant',identityId:'demo-officer'}};
const svc=new IncidentService(repo,{allowed:async(a,action)=>a.tenantId==='synthetic-tenant'&&[roles.investigator.identityId,roles.officer.identityId].includes(a.identityId)&&(!['approve','notify','close','assign','reassess','reopen'].includes(action)||a.identityId===roles.officer.identityId)},{evaluate:async(i)=>[{framework:'SYNTHETIC DEMO ONLY',ruleVersion:'demo-1',recipient:'Demo privacy office',deadline:null,basis:'Demonstration obligation; not legal advice'}]},()=>new Date(),defaultRiskPolicy,{eligible:async(actor,id,candidate,role)=>actor.identityId===roles.officer.identityId&&actor.tenantId==='synthetic-tenant'&&Object.values(roles).some(r=>r.identityId===candidate)});
for(const [title,description,category,severity] of [['Misdirected health-record email','Synthetic example: a workbook with an estimated 1,200 records was sent to an incorrect external address.','PRIVACY','HIGH'],['Lost encrypted device','Synthetic example: a company laptop was misplaced during transit.','PRIVACY','MEDIUM'],['Unusual account access','Synthetic example: unexpected access requires investigation.','SECURITY','CRITICAL']])await svc.create(roles.investigator,{title,description,category,severity,discoveryAt:new Date().toISOString()});
const asset=async(name)=>readFile(new URL(name,import.meta.url),'utf8');
const files={'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8']};
const host='127.0.0.1',port=Number(process.env.PORT??4318);
const origin='http://'+host+':'+port;
const server=createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'");
 const json=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(data))};
 try{
  if(req.headers.host!==host+':'+port)return json(403,{error:'Loopback host required'});
  const u=new URL(req.url,origin);
  if(req.method==='GET'&&files[u.pathname]){const [name,type]=files[u.pathname];let body=await asset(name);if(name==='index.html')body=body.replace('__DEMO_TOKEN__',token);res.writeHead(200,{'Content-Type':type});return res.end(body)}
  if(!u.pathname.startsWith('/api/'))return json(404,{error:'Not found'});
  if(req.headers['x-demo-token']!==token)return json(403,{error:'Demo token required'});
  if(req.method==='POST'&&req.headers.origin!==origin)return json(403,{error:'Same-origin requests required'});
  const role=req.headers['x-demo-role'];const actor=typeof role==='string'&&Object.hasOwn(roles,role)?roles[role]:null;if(!actor)return json(403,{error:'Select a demo role'});
  if(req.method==='GET'&&u.pathname==='/api/incidents')return json(200,await svc.list(actor));
  if(req.method!=='POST')return json(405,{error:'Method not allowed'});
  if(!String(req.headers['content-type']).startsWith('application/json'))return json(415,{error:'JSON required'});
  let body='';for await(const chunk of req){body+=chunk;if(body.length>32000){return json(413,{error:'Request too large'})}}
  let b;try{b=JSON.parse(body)}catch{return json(400,{error:'Invalid JSON'})}
  if(u.pathname==='/api/incidents')return json(201,await svc.create(actor,b));
  const match=/^\/api\/incidents\/([a-f0-9-]+)\/([a-z-]+)$/.exec(u.pathname);if(!match)return json(404,{error:'Not found'});
  const [,id,command]=match,v=b.version;
  const handlers={assign:()=>svc.assign(actor,id,v,b),reassess:()=>svc.reassess(actor,id,v,b.reason),reopen:()=>svc.reopen(actor,id,v,b.reason),transition:()=>svc.transition(actor,id,v,b.next,b.reason),classify:()=>svc.classify(actor,id,v,b),comment:()=>svc.comment(actor,id,v,b.text),evidence:()=>svc.addEvidence(actor,id,v,b),task:()=>svc.addTask(actor,id,v,b.title),'complete-task':()=>svc.completeTask(actor,id,v,b.taskId),assess:()=>svc.assess(actor,id,v,b),decide:()=>svc.decide(actor,id,v,b.rrosh,b.rationale),obligation:()=>svc.obligation(actor,id,v,b.obligationId,b.kind,b.detail)};
  if(!Object.hasOwn(handlers,command))return json(404,{error:'Unknown command'});return json(200,await handlers[command]());
 }catch(e){if(e instanceof IncidentError){return json({FORBIDDEN:403,NOT_FOUND:404,CONFLICT:409,INVALID:422}[e.code]??400,{error:e.message})}return json(500,{error:'Unexpected demonstration error'})}
});
server.listen(port,host,()=>console.log('Synthetic Ruby privacy workbench: '+origin+' (no persisted data; no real notices)'));
