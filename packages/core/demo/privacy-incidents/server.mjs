// Synthetic-only development workbench. Never expose this process to a network.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {randomBytes,randomUUID} from 'node:crypto';
import {IncidentService,MemoryIncidentRepository,IncidentError,defaultRiskPolicy} from '../../src/privacy-incidents/index.ts';
const token=randomBytes(24).toString('hex');
const repo=new MemoryIncidentRepository();
const tenant='10000000-0000-4000-8000-000000000001';
const roles={investigator:{tenantId:tenant,identityId:'10000000-0000-4000-8000-000000000002'},officer:{tenantId:tenant,identityId:'10000000-0000-4000-8000-000000000003'}};
const detector={tenantId:tenant,identityId:'10000000-0000-4000-8000-000000000004'};
const group=randomUUID(),fixtures=new Map(),references=new Map();
for(const source of ['EMAIL_SECURITY','DLP','DATA_CLASSIFICATION','SECURITY_ANALYTICS','THIRD_PARTY']){
 const ref=randomUUID();references.set(source,ref);fixtures.set(ref,{tenantId:tenant,connectorId:randomUUID(),eventId:randomUUID(),groupId:group,source,signal:source==='SECURITY_ANALYTICS'?'POTENTIAL_UNAUTHORIZED_ACCESS':'POTENTIAL_DISCLOSURE',severity:'HIGH',observedAt:new Date().toISOString(),ownerId:roles.officer.identityId,policyVersion:'demo-only'});
}
const identityLabels={'demo-officer':roles.officer.identityId,'demo-investigator':roles.investigator.identityId};
let seededClock=null;
const svc=new IncidentService(repo,{allowed:async(a,action)=>a.tenantId===tenant&&(a.identityId===detector.identityId?['detection-ingest','create'].includes(action):[roles.investigator.identityId,roles.officer.identityId].includes(a.identityId)&&action!=='detection-ingest'&&(!['approve','notify','close','assign','reassess','reopen','ai-review','detection-review'].includes(action)||a.identityId===roles.officer.identityId))},{evaluate:async(i)=>[{framework:'SYNTHETIC DEMO ONLY',ruleVersion:'demo-1',recipient:'Demo privacy office',deadline:new Date(Date.parse(i.reportedAt)+48*3600000).toISOString(),basis:'Synthetic 48-hour example; not a legal requirement'}]},()=>seededClock??new Date(),defaultRiskPolicy,{eligible:async(actor,id,candidate,role)=>[roles.officer.identityId,detector.identityId].includes(actor.identityId)&&actor.tenantId===tenant&&Object.values(roles).some(r=>r.identityId===candidate)},undefined,undefined,{recommend:async request=>{
 // Deterministic synthetic adapter only; no model invocation or network I/O.
 const {facts}=request;
 return {requestId:request.requestId,tenantId:request.actor.tenantId,incidentId:request.incidentId,inputDigest:request.inputDigest,schemaVersion:request.schemaVersion,providerId:'synthetic-demo',modelId:'deterministic-fixture',policyVersion:'demo-only',usageId:randomUUID(),output:{suggestedCategory:facts.eventType==='MISDIRECTED_DISCLOSURE'?'PRIVACY':facts.category,suggestedSeverity:facts.dataTypes.includes('HEALTH')?'HIGH':facts.severity,actions:[...(facts.eventType==='MISDIRECTED_DISCLOSURE'?['VERIFY_RECIPIENT','REQUEST_SECURE_DELETION']:['CONFIRM_ACCESS']),'PRESERVE_EVIDENCE','CONFIRM_AFFECTED_SCOPE','CONSULT_PRIVACY_OFFICER'],missingFacts:[...(facts.affectedBand==='UNKNOWN'?['AFFECTED_COUNT']:[]),'ACCESS_CONFIRMED','CONTAINMENT'],outline:['KNOWN_FACTS','UNCONFIRMED_FACTS','CONTAINMENT','HUMAN_DECISION_PENDING','FOLLOW_UP']}};
}}, {resolve:async(a,ref)=>a.identityId===detector.identityId?fixtures.get(ref)??null:null});
for(const [title,description,category,severity] of [['Misdirected health-record email','Synthetic example: a workbook with an estimated 1,200 records was sent to an incorrect external address.','PRIVACY','HIGH'],['Lost encrypted device','Synthetic example: a company laptop was misplaced during transit.','PRIVACY','MEDIUM'],['Unusual account access','Synthetic example: unexpected access requires investigation.','SECURITY','CRITICAL']])await svc.create(roles.investigator,{title,description,category,severity,discoveryAt:new Date().toISOString()});
// Additional synthetic records exercise the dashboard using actual domain transitions.
const seededAt=Date.now();
async function seed(title,days,severity,persons,cause,finalState){
 const original=seededAt-days*86400000;seededClock=new Date(original);
 let i=await svc.create(roles.investigator,{title,description:'Synthetic case for reporting validation only.',category:'PRIVACY',severity,discoveryAt:new Date(original-3600000).toISOString()});
 const move=async(next)=>{seededClock=new Date(seededClock.getTime()+3600000);i=await svc.transition(next==='CLOSED'?roles.officer:roles.investigator,i.id,i.version,next,'Synthetic lifecycle review')};
 await move('TRIAGE');i=await svc.classify(roles.investigator,i.id,i.version,{breach:'CONFIRMED',persons,dataCategories:['Synthetic personal information'],systems:['Example system']});await move('CONTAINMENT');await move('INVESTIGATION');i=await svc.categorizeRootCause(roles.investigator,i.id,i.version,cause,'Synthetic classification');
 if(finalState==='INVESTIGATION')return;
 await move('ASSESSMENT');i=await svc.assess(roles.investigator,i.id,i.version,{sensitivity:severity==='LOW'?1:4,misuse:severity==='LOW'?1:4,harm:severity==='LOW'?1:4,containment:3,rationale:'Synthetic risk assessment'});await move('DECISION');
 i=await svc.decide(roles.officer,i.id,i.version,finalState==='CLOSED'?'NO':'YES','Synthetic human determination');
 if(finalState==='DECISION'){i=await svc.addTask(roles.investigator,i.id,i.version,'Confirm corrective action');return}
 i=await svc.obligation(roles.officer,i.id,i.version,i.obligations[0].id,finalState==='CLOSED'?'NOT_REQUIRED':'APPROVE','Synthetic obligation determination');
 await move('REMEDIATION');i=await svc.addTask(roles.investigator,i.id,i.version,'Review preventive control');
 if(finalState==='CLOSED'){i=await svc.completeTask(roles.investigator,i.id,i.version,i.tasks[0].id);await move('LESSONS');await move('CLOSED')}
}
await seed('Incorrect recipient — follow-up review',8,'HIGH',84,'PROCESS_FAILURE','DECISION');
await seed('Misfiled internal record',23,'LOW',1,'HUMAN_ERROR','CLOSED');
await seed('External service disclosure',1,'CRITICAL',null,'THIRD_PARTY','INVESTIGATION');
await seed('Misconfigured sharing permissions',14,'HIGH',260,'TECHNICAL_FAILURE','REMEDIATION');
seededClock=null;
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
  if(req.method==='GET'&&['/api/analytics','/api/work-queue','/api/breach-register'].includes(u.pathname)){
   const filter={};for(const key of ['from','to','category','severity','stage'])if(u.searchParams.has(key))filter[key]=u.searchParams.get(key);
   if(u.searchParams.has('mine'))filter.mine=u.searchParams.get('mine')==='true';
   const offset=Number(u.searchParams.get('offset')??0),limit=Number(u.searchParams.get('limit')??50);
   return json(200,u.pathname==='/api/analytics'?await svc.analytics(actor,filter):u.pathname==='/api/work-queue'?await svc.workQueue(actor,filter,offset,limit):await svc.breachRegister(actor,filter,offset,limit));
  }
  if(req.method==='GET'&&u.pathname==='/api/incidents')return json(200,await svc.list(actor));
  const aiHistory=/^\/api\/incidents\/([a-f0-9-]+)\/ai-history$/.exec(u.pathname);
  const detectionHistory=/^\/api\/incidents\/([a-f0-9-]+)\/detection-history$/.exec(u.pathname);
  if(req.method==='GET'&&detectionHistory)return json(200,await svc.detectionHistory(actor,detectionHistory[1]));
  if(req.method==='GET'&&aiHistory)return json(200,await svc.aiHistory(actor,aiHistory[1]));
  if(req.method!=='POST')return json(405,{error:'Method not allowed'});
  if(!String(req.headers['content-type']).startsWith('application/json'))return json(415,{error:'JSON required'});
  let body='';for await(const chunk of req){body+=chunk;if(body.length>32000){return json(413,{error:'Request too large'})}}
  let b;try{b=JSON.parse(body)}catch{return json(400,{error:'Invalid JSON'})}
  if(u.pathname==='/api/simulate-detection'){const ref=references.get(b.source);if(!ref)return json(422,{error:'Unknown synthetic source'});return json(200,await svc.ingestDetection(detector,ref))}
  if(u.pathname==='/api/incidents')return json(201,await svc.create(actor,b));
  const match=/^\/api\/incidents\/([a-f0-9-]+)\/([a-z-]+)$/.exec(u.pathname);if(!match)return json(404,{error:'Not found'});
  const [,id,command]=match,v=b.version;
  const handlers={'detection-review':()=>svc.reviewDetection(actor,id,v,b.eventDigest,b.decision,b.reason),'ai-request':()=>svc.requestAi(actor,id,v,{purpose:b.purpose,eventType:b.eventType,dataTypes:b.dataTypes}),'ai-review':()=>svc.reviewAi(actor,id,v,b.recommendationId,b.decision,b.reason),'root-cause':()=>svc.categorizeRootCause(actor,id,v,b.category,b.reason),assign:()=>svc.assign(actor,id,v,{...b,ownerId:identityLabels[b.ownerId],investigatorIds:b.investigatorIds.map(x=>identityLabels[x])}),reassess:()=>svc.reassess(actor,id,v,b.reason),reopen:()=>svc.reopen(actor,id,v,b.reason),transition:()=>svc.transition(actor,id,v,b.next,b.reason),classify:()=>svc.classify(actor,id,v,b),comment:()=>svc.comment(actor,id,v,b.text),evidence:()=>svc.addEvidence(actor,id,v,b),task:()=>svc.addTask(actor,id,v,b.title),'complete-task':()=>svc.completeTask(actor,id,v,b.taskId),assess:()=>svc.assess(actor,id,v,b),decide:()=>svc.decide(actor,id,v,b.rrosh,b.rationale),obligation:()=>svc.obligation(actor,id,v,b.obligationId,b.kind,b.detail)};
  if(!Object.hasOwn(handlers,command))return json(404,{error:'Unknown command'});return json(200,await handlers[command]());
 }catch(e){if(e instanceof IncidentError){return json({FORBIDDEN:403,NOT_FOUND:404,CONFLICT:409,INVALID:422}[e.code]??400,{error:e.message})}return json(500,{error:'Unexpected demonstration error'})}
});
server.listen(port,host,()=>console.log('Synthetic Ruby privacy workbench: '+origin+' (no persisted data; no real notices)'));
