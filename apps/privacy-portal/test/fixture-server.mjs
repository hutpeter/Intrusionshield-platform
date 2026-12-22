// Synthetic local-only acceptance host. NEVER deploy with production build.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,dirname,extname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomUUID,randomBytes} from 'node:crypto';
const here=dirname(fileURLToPath(import.meta.url)),dist=resolve(here,'../dist'),core=process.env.RUBY_CORE_TEST_ROOT??resolve(here,'../../../packages/core/dist');
const imp=path=>import(pathToFileURL(resolve(core,path)).href);
const {IncidentService,MemoryIncidentRepository,defaultRiskPolicy}=await imp('privacy-incidents/index.js');
const {SecurityDetectionEngine,MemorySecurityRepository}=await imp('security-detection/engine.js');
const {SecurityPrivacyDetectionBridge}=await imp('security-detection/privacy-bridge.js');
const {createPrivacyWorkspace}=await imp('privacy-workspace/index.js');
const {SecurityConnectors,MemoryConnectorRepository}=await imp('security-detection/connectors.js');
const tenant=randomUUID(),officer={tenantId:tenant,identityId:randomUUID()},investigator={tenantId:tenant,identityId:randomUUID()},machine={tenantId:tenant,identityId:randomUUID()};
const other={tenantId:randomUUID(),identityId:randomUUID()},principals={officer,investigator,machine,other};
const sessionTokens=Object.fromEntries(Object.keys(principals).map(k=>[k,randomBytes(32).toString('hex')]));
const membership=Object.fromEntries(Object.entries(principals).map(([k,p])=>[p.identityId,{...p,active:true,roles:[k],attributes:{displayName:'Demo '+k,tenantLabel:k==='other'?'Other tenant (synthetic)':'Ruby Health (synthetic)'}}]));
const privacyActions=['create','read','list','update','assess','approve','notify','close','assign','reassess','reopen','regulatory-context','regulatory-evaluate','deadline-escalate','notice-draft','notice-approve','notice-handoff','notice-receipt','evidence-register','evidence-read','evidence-verify','evidence-transfer','evidence-hold','evidence-release','evidence-attest','evidence-export','analytics','work-queue','breach-register','root-cause','ai-request','ai-read','ai-review','detection-read','detection-review'];
const securityActions=['rule-draft','rule-approve','rule-retire','rule-read','simulate','alert-read','alert-review','audit-read','connector-read','connector-register','connector-approve','connector-suspend'];
const workspace=createPrivacyWorkspace({
 tokens:{verify:async t=>{const k=Object.keys(sessionTokens).find(k=>sessionTokens[k]===t);return k?principals[k]:null}},
 directory:{membership:async(t,id)=>membership[id]?.tenantId===t?membership[id]:null},
 entitlements:{entitled:async(t,cap)=>t===tenant||t===other.tenantId&&cap==='core.privacy-incidents'},
 rbac:{authorize:async({resource,action,context})=>{const role=context.roles[0];return {allowed:role==='machine'?['ingest','privacy-forward','detection-ingest','create','assign','connector-ingest'].includes(action):role==='other'?resource==='privacy.incident'&&['analytics','work-queue','breach-register','read','list'].includes(action):resource==='privacy.incident'?(privacyActions.includes(action)||['case-owner','case-investigator'].includes(action))&&!(role==='investigator'&&['approve','close','notice-approve'].includes(action)):securityActions.includes(action)&&!(role==='investigator'&&['rule-approve','rule-retire','connector-approve','connector-suspend'].includes(action))}}},
 privacyPolicy:{allowed:async({subject,resource})=>subject.tenantId===resource.tenantId,assignmentAllowed:async({assigner,candidate})=>assigner.tenantId===candidate.tenantId},
 securityPolicy:{allowed:async({subject,resource})=>subject.tenantId===resource.tenantId}
});
let time=new Date();const clock=()=>time??new Date();
const sources=new Map(),registry=new SecurityConnectors(new MemoryConnectorRepository(),workspace.securityAccess,{eligible:async(t,id)=>t===tenant&&id===machine.identityId},{resolve:async(_a,ref)=>sources.get(ref)??null},clock),engine=new SecurityDetectionEngine(new MemorySecurityRepository(),workspace.securityAccess,registry,clock);
const bridge=new SecurityPrivacyDetectionBridge(engine,{resolve:async()=>({ownerId:officer.identityId})});
const compliance={evaluate:async i=>[{framework:'SYNTHETIC PRIVACY POLICY',ruleVersion:'test-v1',recipient:'Demo privacy office',deadline:new Date(Date.parse(i.reportedAt)+48*3600_000).toISOString(),basis:'Synthetic policy only'}]};
const evidence={inspect:async(a,id,doc)=>({tenantId:a.tenantId,incidentId:id,documentId:doc,sha256:'a'.repeat(64),sizeBytes:2048,scanStatus:'CLEAN',retentionPolicyId:'synthetic',retentionPolicyVersion:'1',retainUntil:null}),eligibleCustodian:async()=>true,verifyHold:async()=>null};
const ai={recommend:async r=>({requestId:r.requestId,tenantId:r.actor.tenantId,incidentId:r.incidentId,inputDigest:r.inputDigest,schemaVersion:r.schemaVersion,providerId:'synthetic',modelId:'test-fixture',policyVersion:'synthetic',usageId:randomUUID(),output:{suggestedCategory:'PRIVACY',suggestedSeverity:'HIGH',actions:['VERIFY_RECIPIENT','PRESERVE_EVIDENCE'],missingFacts:['AFFECTED_COUNT'],outline:['KNOWN_FACTS','HUMAN_DECISION_PENDING']}})};
const svc=new IncidentService(new MemoryIncidentRepository(),workspace.privacyAccess,compliance,clock,defaultRiskPolicy,workspace.privacyAccess,undefined,evidence,ai,bridge);
const now=Date.now();
async function seed(title,days,severity,persons,stage){
 time=new Date(now-days*86400_000);let i=await svc.create(investigator,{title,description:'Synthetic acceptance-test incident. No real personal data.',category:'PRIVACY',severity,discoveryAt:new Date(time.getTime()-3600_000).toISOString()});
 const move=async next=>{time=new Date(time.getTime()+3600_000);i=await svc.transition(next==='CLOSED'?officer:investigator,i.id,i.version,next,'Synthetic review')};
 if(stage==='REPORTED')return i;
 await move('TRIAGE');i=await svc.classify(investigator,i.id,i.version,{breach:'CONFIRMED',persons,dataCategories:['Synthetic personal information'],systems:['Test system']});await move('CONTAINMENT');await move('INVESTIGATION');i=await svc.addTask(investigator,i.id,i.version,'Verify containment');
 if(stage==='INVESTIGATION')return i;
 await move('ASSESSMENT');i=await svc.assess(investigator,i.id,i.version,{sensitivity:4,misuse:3,harm:4,containment:2,rationale:'Synthetic risk factors'});await move('DECISION');i=await svc.decide(officer,i.id,i.version,'YES','Synthetic determination');
 if(stage==='DECISION')return i;
 i=await svc.obligation(officer,i.id,i.version,i.obligations[0].id,stage==='CLOSED'?'NOT_REQUIRED':'APPROVE','Synthetic decision');await move('REMEDIATION');
 if(stage==='REMEDIATION')return i;
 i=await svc.completeTask(investigator,i.id,i.version,i.tasks[0].id);await move('LESSONS');await move('CLOSED');return i;
}
await seed('Misaddressed patient records',8,'HIGH',1200,'DECISION');
await seed('Unusual access to payroll records',2,'CRITICAL',null,'INVESTIGATION');
await seed('Publicly shared document link',13,'HIGH',86,'REMEDIATION');
await seed('Lost encrypted device',4,'MEDIUM',null,'REPORTED');
await seed('Misfiled personnel document',19,'LOW',1,'CLOSED');
await seed('External service disclosure',1,'HIGH',null,'INVESTIGATION');
time=new Date(now);
const rule=await engine.draft(investigator,{name:'Sensitive patient-record access',kind:'SENSITIVE_ACCESS',sources:['ATHENA'],minimumSensitivity:'HIGH',scope:'SUBJECT',condition:{mode:'THRESHOLD',metric:'QUANTITY',minimum:100,windowMinutes:60},severity:'HIGH',correlation:{key:'test-data-access',scope:'SUBJECT',windowMinutes:60},privacySignal:'POTENTIAL_UNAUTHORIZED_ACCESS'});
await engine.approve(officer,rule.id,rule.version);
const enrolment=await registry.register(investigator,{name:'Athena patient record events',source:'ATHENA',machineId:machine.identityId,expectedIntervalMinutes:60});await registry.approve(officer,enrolment.id);
const sourceRef=randomUUID();sources.set(sourceRef,{tenantId:tenant,connectorId:enrolment.id,eventId:randomUUID(),source:'ATHENA',eventType:'PATIENT_RECORD_READ',observedAt:time.toISOString(),subjectId:randomUUID(),resourceId:null,quantity:1200,sensitivity:'RESTRICTED'});
await registry.process(machine,enrolment.id,sourceRef,engine,svc);
time=null;
const handler=workspace.handler(svc,engine,undefined,registry);
const port=Number(process.env.PORT??4389),host='127.0.0.1',origin='http://'+host+':'+port;
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml'};
const server=createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
 try{
  if(req.headers.host!==host+':'+port){res.writeHead(403);return res.end()}
  const u=new URL(req.url,origin);
  if(u.pathname.startsWith('/api/')){
   let received=0;const chunks=[];for await(const chunk of req){received+=chunk.length;if(received>65536){res.writeHead(413);return res.end()}chunks.push(chunk)}
   const request=new Request(u,{method:req.method,headers:new Headers(req.headers),...(req.method!=='GET'&&req.method!=='HEAD'?{body:Buffer.concat(chunks)}:{})});
   const out=await handler(request);
   res.writeHead(out.status,Object.fromEntries(out.headers));return res.end(Buffer.from(await out.arrayBuffer()));
  }
  if(u.pathname==='/embedded'){
   res.writeHead(200,{'Content-Type':types['.html']});return res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Ruby authenticated workspace demonstration</title><style>body{margin:0;font:14px system-ui;background:#152033;color:white}header{padding:9px 16px;display:flex;align-items:center;gap:12px;flex-wrap:wrap}button{padding:6px 10px}iframe{border:0;width:100%;height:calc(100vh - 76px);background:white}</style></head><body><header><strong>Ruby Workspace · Synthetic demonstration</strong><span id="host-session">Not signed in</span><button id="investigator">Investigator</button><button id="officer">Privacy officer</button><button id="other">Other tenant</button></header><iframe title="Privacy and Incident Management" id="privacy"></iframe><script type="module" src="/__embed.js"></script></body></html>');
  }
  if(u.pathname==='/__embed.js'){
   res.writeHead(200,{'Content-Type':types['.js']});return res.end(`import {attachPrivacyFrame} from '/privacy-workspace/ruby-privacy-host.js';
   const tokens=${JSON.stringify(sessionTokens)};let role=null;const ls=new Set();const frame=document.getElementById('privacy');const status=document.getElementById('host-session');
   function change(next){role=next;status.textContent=role?'Signed in: '+role:'Not signed in';for(const fn of ls)fn()}
   for(const key of ['investigator','officer','other'])document.getElementById(key).onclick=()=>change(key);
   const identity={getAccessToken:async()=>tokens[role]??null,subscribe:fn=>{ls.add(fn);return()=>ls.delete(fn)},signOut:()=>change(null)};
   let dispose;frame.addEventListener('load',()=>{dispose?.();dispose=attachPrivacyFrame(frame,identity);frame.contentWindow.__syntheticSwitch=change});frame.src='/privacy-workspace/';`);
  }
  if(u.pathname==='/privacy-workspace/'){const html=await readFile(resolve(dist,'index.html'),'utf8');res.writeHead(200,{'Content-Type':types['.html']});return res.end(html)}
  if(u.pathname==='/privacy-workspace/ruby-privacy-host.js'){res.writeHead(200,{'Content-Type':types['.js']});return res.end(await readFile(resolve(dist,'ruby-privacy-host.js')))}
  if(u.pathname==='/__session.js'){
   res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});return res.end('(()=>{const tokens='+JSON.stringify(sessionTokens)+';let role="officer";const listeners=new Set();function change(next){role=next;for(const fn of listeners)fn()}window.__syntheticSwitch=change;window.rubyWorkspaceIdentity={getAccessToken:async()=>tokens[role]??null,subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn)},signOut:()=>{role=null}}})();');
  }
  if(u.pathname==='/'||u.pathname==='/index.html'){const html=await readFile(resolve(dist,'index.html'),'utf8');res.writeHead(200,{'Content-Type':types['.html']});return res.end(html.replace('<head>','<head><script src="/__session.js"></script>'))}
  if(!/^(?:\/privacy-workspace)?\/assets\/[a-zA-Z0-9_-]+\.(js|css)$/.test(u.pathname)){res.writeHead(404);return res.end()}
  const data=await readFile(resolve(dist,'.'+u.pathname.replace(/^\/privacy-workspace/,'')));res.writeHead(200,{'Content-Type':types[extname(u.pathname)]});res.end(data);
 }catch{res.writeHead(500);res.end('Synthetic fixture error')}
});
server.listen(port,host,()=>console.log('Synthetic React acceptance host '+origin));
