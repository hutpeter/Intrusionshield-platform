import {createServer, type IncomingMessage, type ServerResponse} from 'node:http';
import {randomBytes} from 'node:crypto';
import {readFileSync,mkdirSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {Facilities,FMError,type Context} from '../src/fm.ts';
import {localDay,addDays} from '../src/calendar.ts';
import {csvExport,ASSET_HEADER} from '../src/csv.ts';

const dir=dirname(fileURLToPath(import.meta.url));
export const personas: Record<string,{label:string;role:Context['role'];actorId:string;tenantId:string}> = {
 supervisor:{label:'Morgan Lee · Facilities supervisor',role:'SUPERVISOR',actorId:'morgan',tenantId:'ruby-demo'},
 dispatcher:{label:'Jordan Chen · Dispatcher',role:'DISPATCHER',actorId:'jordan',tenantId:'ruby-demo'},
 hvac:{label:'Alex Rivera · HVAC technician',role:'TECHNICIAN',actorId:'alex',tenantId:'ruby-demo'},
 plumber:{label:'Sam Taylor · Plumbing technician',role:'TECHNICIAN',actorId:'sam',tenantId:'ruby-demo'},
 requester:{label:'Casey Patel · Requester',role:'REQUESTER',actorId:'casey',tenantId:'ruby-demo'},
 admin:{label:'Riley Brooks · Tenant administrator',role:'ADMIN',actorId:'riley',tenantId:'ruby-demo'},
 auditor:{label:'Avery Wilson · Auditor',role:'AUDITOR',actorId:'avery',tenantId:'ruby-demo'},
 alternate:{label:'Separate tenant · Supervisor',role:'SUPERVISOR',actorId:'other',tenantId:'separate-demo'}
};
const C=(key:string):Context=>({...personas[key],sites:'*'});
const auth=(tenant:string,_site:string,actor:string)=>tenant==='ruby-demo'&&['alex','sam'].includes(actor);
export function seed(db:Facilities,clock:()=>Date){
 if(db.locations(C('admin')).length)return;
 const admin=C('admin'),sup=C('supervisor'),requester=C('requester'),dispatch=C('dispatcher'),tech=C('hvac'),plumber=C('plumber');
 const estate=[
  ['CIVIC','Civic Centre','Administration building','Level 1','Mechanical room'],
  ['HEALTH','Community Health Campus','Outpatient centre','Level 1','Plant room'],
  ['EDU','Westbrook School','Main school building','Level 1','Service room']
 ];
 const locations=estate.map(([code,name,b,f,r])=>{
  const s=db.addLocation(admin,{kind:'SITE',name,code,timezone:'America/Toronto'});
  const build=db.addLocation(admin,{kind:'BUILDING',parent:s.id,code:code+'-B',name:b});
  const floor=db.addLocation(admin,{kind:'FLOOR',parent:build.id,code:code+'-L1',name:f});
  const room=db.addLocation(admin,{kind:'SPACE',parent:floor.id,code:code+'-R1',name:r});
  db.setSla(sup,{site:s.id,priority:'P1',responseMinutes:15,resolutionMinutes:240});
  db.setSla(sup,{site:s.id,priority:'P2',responseMinutes:60,resolutionMinutes:1440});
  return room;
 });
 const definitions=[
 [0,'AHU-101','Main air handling unit','HVAC',3],[0,'PMP-102','Domestic water pump','Plumbing',4],[0,'ELP-103','Distribution panel','Electrical',4],
 [1,'AHU-201','Outpatient air handler','HVAC',4],[1,'VLV-202','Isolation valve','Plumbing',2],[1,'UPS-203','Emergency power UPS','Electrical',3],
 [2,'BLR-301','Heating boiler','HVAC',3],[2,'FAN-302','Exhaust fan','HVAC',4],[2,'PMP-303','Circulation pump','Plumbing',5]
 ] as const;
 const assets=definitions.map(([i,tag,name,category,condition])=>db.addAsset(admin,{location:locations[i].id,tag,name,category,condition,manufacturer:'Demo manufacturer'}));
 const tasks=[
  [1,'Water leaking by the mechanical room pump','sam','P2'],
  [0,'Airflow low in administration offices','alex','P2'],
  [4,'Isolation valve difficult to operate','sam','P3'],
  [6,'Boiler temperature inconsistent','alex','P3'],
  [8,'Circulation pump vibration','sam','P4'],
 ] as const;
 for(const [i,description,assignee,priority] of tasks){
  const r=db.submit(requester,{location:assets[i].location,asset:assets[i].id,description});const w=db.assign(dispatch,r.id,r.version,{assignee,priority});
  if(i===0)db.transition(tech,w.id,w.version,'START','Inspect airflow and operating condition');
  if(i===4){let v=db.transition(plumber,w.id,w.version,'START','Inspected valve');v=db.addCost(plumber,w.id,v.version,{kind:'LABOR',minutes:30,amountMinor:4500,currency:'CAD',description:'Inspection labor'});db.transition(plumber,w.id,v.version,'COMPLETE','Valve adjusted; ready for review')}
  if(i===8){let v=db.transition(plumber,w.id,w.version,'START','Checked pump');v=db.transition(plumber,w.id,v.version,'COMPLETE','Mount corrected');db.transition(sup,w.id,v.version,'CLOSE','Verified')}
 }
 db.submit(requester,{location:locations[1].id,description:'Service room light is not operating'});
 db.submit(requester,{location:locations[2].id,asset:assets[7].id,description:'Exhaust fan producing unusual noise'});
 const today=localDay(clock(),'America/Toronto');
 const plans=[
 {name:'AHU filter and condition inspection',asset:assets[0],anchor:addDays(today,-2),frequency:'MONTHLY',checklist:['Check filter condition','Inspect for unusual noise or leakage','Record findings'],assignee:'alex'},
 {name:'Domestic pump inspection',asset:assets[1],anchor:today,frequency:'WEEKLY',checklist:['Observe operating condition','Record leakage or vibration'],assignee:'sam'},
 {name:'Heating system condition review',asset:assets[6],anchor:addDays(today,3),frequency:'MONTHLY',checklist:['Observe general condition','Record and flag defects'],assignee:'alex'}
 ] as const;
 for(const v of plans){const p=db.addPlan(sup,{name:v.name,asset:v.asset.id,location:v.asset.location,anchor:v.anchor,frequency:v.frequency,interval:1,priority:'P3',checklist:[...v.checklist],assignee:v.assignee});
  db.generate(sup,p.id,addDays(today,-7),addDays(today,14));
 }
 // Synthetic site-level stock; receipts are ledger entries, not accounting valuations.
 for(const [i,sku,name,unit,threshold,qty] of [[0,'FILTER-M8','Air filter MERV 8','each',5,18],[0,'PUMP-SEAL','Pump seal kit','kit',2,4],[1,'VLV-GASKET','Valve gasket','each',5,3],[1,'BELT-A42','Drive belt A42','each',4,12],[2,'FAN-BEARING','Fan bearing kit','kit',2,2],[2,'FUSE-10A','10 A fuse','each',5,24]] as const){
  const part=db.registerPart(sup,{site:locations[i].site,sku,name,unit,reorderLevel:threshold});db.receiveStock(sup,part.id,part.version,{quantity:qty,reason:'Synthetic initial stock receipt'});
 }
 // Internal synthetic contracting and purchasing records; no communication or real order sent.
 const providers=locations.map((l,i)=>db.registerVendor(sup,{site:l.site,code:['MECH-SVC','CAMPUS-SUP','EDU-SVC'][i],name:['Civic Mechanical Services','Campus Maintenance Supply','Westbrook Engineering'][i],kind:i===1?'SUPPLIER':'BOTH',contact:'Synthetic business contact'}));
 const business=db.setBusinessCalendar(sup,locations[0].site,0,{weekdays:[1,2,3,4,5],opens:'09:00',closes:'17:00',holidays:[],reason:'Synthetic weekday calendar'});
 db.setSla(sup,{site:locations[0].site,priority:'P3',responseMinutes:240,resolutionMinutes:960,calendarVersion:business.version});
 db.setVendorCompliance(sup,providers[0].id,0,{insurance:true,certification:true,reason:'Synthetic contractor policy'});
 db.recordCredential(sup,providers[0].id,{kind:'INSURANCE',reference:'DEMO-INS-01',issuer:'Synthetic insurer',starts:addDays(today,-30),ends:addDays(today,45)});
 db.recordCredential(sup,providers[0].id,{kind:'CERTIFICATION',reference:'DEMO-CERT-01',issuer:'Synthetic issuing body',starts:addDays(today,-30),ends:addDays(today,180)});
 const contract=db.addContract(sup,{vendor:providers[0].id,reference:'FM-MECH-01',title:'Mechanical equipment service',scope:'HVAC and mechanical troubleshooting',starts:addDays(today,-20),ends:addDays(today,45),responseMinutes:120,resolutionMinutes:1440,calendarVersion:business.version});
 db.addContract(sup,{vendor:providers[2].id,reference:'FM-EDU-01',title:'School plant maintenance',scope:'Boilers and circulation systems',starts:addDays(today,-30),ends:addDays(today,180),responseMinutes:240,resolutionMinutes:2880});
 const contractWork=db.orders(sup).find(w=>w.site===locations[0].site&&w.status==='ASSIGNED');
 if(contractWork)db.referContractor(dispatch,contractWork.id,contractWork.version,{contract:contract.id,reason:'Synthetic mechanical service referral'});
 const part=db.stock(sup).find(p=>p.sku==='VLV-GASKET')!;
 db.createPurchase(dispatch,{part:part.id,vendor:providers[1].id,quantity:12,unitMinor:650,currency:'CAD',reason:'Replenish below reorder threshold'});
 db.addLocation({...C('alternate'),role:'ADMIN'},{kind:'SITE',code:'OTHER',name:'Isolated demonstration portfolio',timezone:'UTC'});
}
function reply(res:ServerResponse,status:number,data:unknown){
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));
}
async function readBody(req:IncomingMessage,limit=600000){
 const chunks:Buffer[]=[];let n=0;
 if(!String(req.headers['content-type']??'').startsWith('application/json'))throw new FMError('VALIDATION','JSON body required');
 for await(const part of req){const b=Buffer.from(part);n+=b.length;if(n>limit)throw new FMError('VALIDATION','Request too large');chunks.push(b)}
 try{const v=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!v||typeof v!=='object'||Array.isArray(v))throw Error();return v}catch{throw new FMError('VALIDATION','Invalid JSON object')}
}
const adminRoles=['ADMIN','SUPERVISOR','DISPATCHER','AUDITOR'];
export function createDemo(path=':memory:',clock=()=>new Date(),options:{schedulerIntervalMs?:number}={}){
 const db=new Facilities(path,clock,auth);seed(db,clock);
 const sessions=new Map<string,string>();
 const assets={ '/':'index.html','/app.js':'app.js','/styles.css':'styles.css'};
 const server=createServer(async(req,res)=>{
  try{
   const host=req.headers.host??'';if(!/^(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(host)){reply(res,403,{error:'DENIED',message:'Local loopback access only'});return}
   const url=new URL(req.url??'/','http://'+host),route=url.pathname,method=req.method;
   if(method==='POST'&&(req.headers.origin&&req.headers.origin!=='http://'+host||req.headers['sec-fetch-site']==='cross-site')){reply(res,403,{error:'DENIED',message:'Cross-origin mutation blocked'});return}
   let token=/\brubyfm=([a-f0-9]{48})(?:;|$)/.exec(req.headers.cookie??'')?.[1]??'';
   let persona=sessions.get(token);
   if(!persona){token=randomBytes(24).toString('hex');persona='supervisor';if(sessions.size>=1000)sessions.delete(sessions.keys().next().value!);sessions.set(token,persona);res.setHeader('Set-Cookie','rubyfm='+token+'; Path=/; HttpOnly; SameSite=Strict')}
   const ctx=C(persona);
   if(method==='GET'&&Object.hasOwn(assets,route)){
    const f=assets[route as keyof typeof assets];res.writeHead(200,{'Content-Type':f.endsWith('.js')?'text/javascript; charset=utf-8':f.endsWith('.css')?'text/css; charset=utf-8':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'","X-Content-Type-Options":"nosniff"});res.end(readFileSync(join(dir,'public',f)));return;
   }
   if(method==='GET'&&route==='/api/fm/v1/snapshot'){
    const manager=adminRoles.includes(ctx.role),requester=ctx.role==='REQUESTER';
    const orders=requester?[]:db.orders(ctx);
    reply(res,200,{persona,personas:Object.entries(personas).map(([id,p])=>({id,label:p.label,tenantId:p.tenantId})),role:ctx.role,actorId:ctx.actorId,tenantId:ctx.tenantId,now:clock().toISOString(),
      technicians:ctx.tenantId==='ruby-demo'?[{id:'alex',name:'Alex Rivera · HVAC'},{id:'sam',name:'Sam Taylor · Plumbing'}]:[],
      locations:db.locations(ctx),assets:db.assets(ctx),requests:db.requests(ctx),orders,
      businessCalendars:manager?db.businessCalendars(ctx):[],vendors:manager?db.vendors(ctx):[],contracts:manager?db.contracts(ctx):[],engagements:manager?db.engagements(ctx):[],purchases:manager?db.purchases(ctx):[],stock:requester?[]:db.stock(ctx),stockHistory:manager?db.stockHistory(ctx):[],plans:manager?db.plans(ctx):[],schedules:manager?db.schedules(ctx):[],scheduleRuns:manager?db.scheduleRuns(ctx):[],inspections:requester?[]:db.inspections(ctx),report:manager?db.report(ctx):null,policies:manager?db.slaPolicies(ctx):[],audit:manager?db.auditAll(ctx):[]
    });return;
   }
   if(method==='GET'&&route==='/api/fm/v1/work-detail'){
    const id=url.searchParams.get('id')??'';reply(res,200,{work:db.work(ctx,id),checklist:db.checklist(ctx,id),costs:db.costs(ctx,id),materials:db.workMaterials(ctx,id),evidence:db.evidence(ctx,id),audit:adminRoles.includes(ctx.role)?db.audit(ctx,id):[]});return;
   }
   if(method==='GET'&&route==='/api/fm/v1/evidence'){
    const file=db.evidenceFile(ctx,url.searchParams.get('work')??'',url.searchParams.get('id')??'');
    res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="'+file.filename+'"','Content-Length':file.bytes,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"});res.end(file.content);return;
   }
   if(method==='POST'&&route==='/api/fm/v1/evidence'){
    const body=await readBody(req,1450000);reply(res,200,db.addEvidence(ctx,body.id,body.version,body.input));return;
   }
   if(method==='GET'&&route==='/api/fm/v1/export'){
    if(!adminRoles.includes(ctx.role))throw new FMError('DENIED','Export requires management or audit role');
    const type=url.searchParams.get('type');let csv:string;
    if(type==='assets')csv=csvExport(ASSET_HEADER,db.assets(ctx).map(a=>[db.locations(ctx).find(l=>l.id===a.location)?.code,a.tag,a.name,a.category,a.manufacturer,a.model,a.serial,a.condition]));
    else if(type==='work')csv=csvExport(['Work ID','Description','Site','Priority','Status','Due UTC','Assignee','Closed UTC','PM Date'],db.orders(ctx).map(w=>[w.id,w.description,db.locations(ctx).find(l=>l.id===w.site)?.name,w.priority,w.status,w.due,w.assignee,w.closed_at,w.pm?.day]));
    else if(type==='stock')csv=csvExport(['Site','SKU','Part','Unit','On hand','Reorder level','Low stock'],db.stock(ctx).map(p=>[db.locations(ctx).find(l=>l.id===p.site)?.name,p.sku,p.name,p.unit,p.on_hand,p.reorder_level,p.low?'Yes':'No']));
    else if(type==='stock-movements')csv=csvExport(['Sequence','Site','SKU','Movement','Quantity','Balance after','Work','Original issue','Actor','At','Reason'],db.stockHistory(ctx).map(m=>[m.seq,db.locations(ctx).find(l=>l.id===m.site)?.name,m.sku,m.kind,m.quantity,m.balance_after,m.work,m.issue_id,m.actor,m.at,m.reason]));
    else if(type==='contracts')csv=csvExport(['Site','Reference','Vendor','Title','Start','End','Status','Response minutes','Resolution minutes','Calendar version','Compliance'],db.contracts(ctx).map(x=>[db.locations(ctx).find(l=>l.id===x.site)?.name,x.reference,x.vendor_name,x.title,x.starts,x.ends,x.status,x.response_min,x.resolution_min,x.calendar_version,x.compliance_status]));
    else if(type==='credentials')csv=csvExport(['Provider','Site','Credential type','Reference','Issuer','Start','Expiry','Status','Revocation reason'],db.vendors(ctx).flatMap(v=>v.compliance.credentials.map((d:any)=>[v.name,db.locations(ctx).find(l=>l.id===v.site)?.name,d.kind,d.reference,d.issuer,d.starts,d.ends,d.status,d.revoked_reason])));
    else if(type==='work-costs')csv=csvExport(['Work','Site','Asset','Type','Description','Minutes','Minor amount','Currency','Actor','At'],db.orders(ctx).flatMap(w=>(db.costs(ctx,w.id) as any[]).map(l=>[w.id,db.locations(ctx).find(x=>x.id===w.site)?.name,w.asset,l.kind,l.description,l.minutes,l.amount_minor,l.currency,l.actor,l.at])));
    else if(type==='purchases')csv=csvExport(['ID','Site','SKU','Vendor','Quantity','Received','Status','Currency','Estimated minor units','Order reference','Requested by','Approved / rejected by'],db.purchases(ctx).map(x=>[x.id,db.locations(ctx).find(l=>l.id===x.site)?.name,x.sku,x.vendor_name,x.quantity,x.received,x.status,x.currency,x.estimate_minor,x.order_ref,x.created_by,x.decision_by]));
    else if(type==='audit')csv=csvExport(['Sequence','Actor','Record','Action','At','Details'],db.auditAll(ctx).map(a=>[a.seq,a.actor,a.record,a.action,a.at,a.details]));
    else throw new FMError('VALIDATION','Unknown export type');
    res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="ruby-fm-'+type+'.csv"','Cache-Control':'no-store'});res.end(csv);return;
   }
   if(method==='POST'&&route==='/api/fm/v1/session'){
    const body=await readBody(req);if(!Object.hasOwn(personas,body.persona))throw new FMError('VALIDATION','Unknown demo persona');
    sessions.set(token,body.persona);reply(res,200,{persona:body.persona});return;
   }
   if(method==='POST'&&route==='/api/fm/v1/action'){
    const b=await readBody(req),input=b.input??{};let r:unknown;
    switch(b.action){
     case 'location':r=db.addLocation(ctx,input);break;
     case 'asset':r=db.addAsset(ctx,input);break;
     case 'asset-update':r=db.updateAsset(ctx,b.id,b.version,input);break;
     case 'request':r=db.submit(ctx,input);break;
     case 'reject':r=db.reject(ctx,b.id,b.version,input.reason);break;
     case 'assign':r=db.assign(ctx,b.id,b.version,input);break;
     case 'reassign':r=db.reassign(ctx,b.id,b.version,input);break;
     case 'part-register':r=db.registerPart(ctx,input);break;
     case 'stock-receive':r=db.receiveStock(ctx,b.id,b.version,input);break;
     case 'stock-issue':r=db.issueStock(ctx,b.id,b.version,input);break;
     case 'stock-return':r=db.returnStock(ctx,b.id,b.version,input);break;
     case 'business-calendar':r=db.setBusinessCalendar(ctx,b.id,b.version,input);break;
     case 'vendor-compliance':r=db.setVendorCompliance(ctx,b.id,b.version,input);break;
     case 'vendor-credential':r=db.recordCredential(ctx,b.id,input);break;
     case 'credential-revoke':r=db.revokeCredential(ctx,b.id,input);break;
     case 'vendor-register':r=db.registerVendor(ctx,input);break;
     case 'vendor-status':r=db.setVendorActive(ctx,b.id,b.version,input);break;
     case 'contract-register':r=db.addContract(ctx,input);break;
     case 'contract-refer':r=db.referContractor(ctx,b.id,b.version,input);break;
     case 'engagement-action':r=db.updateEngagement(ctx,b.id,b.version,input);break;
     case 'purchase-create':r=db.createPurchase(ctx,input);break;
     case 'purchase-action':r=db.advancePurchase(ctx,b.id,b.version,input);break;
     case 'purchase-receive':r=db.receivePurchase(ctx,b.id,b.version,input);break;
     case 'transition':r=db.transition(ctx,b.id,b.version,input.action,input.reason);break;
     case 'plan':r=db.addPlan(ctx,input);break;
     case 'revise-plan':r=db.revisePlan(ctx,b.id,b.version,input);break;
     case 'generate':r=db.generate(ctx,b.id,input.from,input.to);break;
     case 'schedule':r=db.configureSchedule(ctx,b.id,b.version,input);break;
     case 'run-schedules':r=db.runSchedules(ctx);break;
     case 'check-item':r=db.checkItem(ctx,b.id,b.version,input);break;
     case 'cost':r=db.addCost(ctx,b.id,b.version,input);break;
     case 'sla':r=db.setSla(ctx,input);break;
     case 'preview-import':r=db.previewImport(ctx,input.csv);break;
     case 'commit-import':r=db.commitImport(ctx,input.csv,input.digest);break;
     default:throw new FMError('VALIDATION','Unknown action')
    }
    reply(res,200,r);return;
   }
   reply(res,404,{error:'NOT_FOUND',message:'Unknown route'});
  }catch(e){
   if(e instanceof FMError){reply(res,{VALIDATION:400,DENIED:403,NOT_FOUND:404,CONFLICT:409,TRANSITION:409}[e.code]??400,{error:e.code,message:e.message});return}
   if(e instanceof TypeError){reply(res,400,{error:'VALIDATION',message:'Malformed fields'});return}
   console.error(e);reply(res,500,{error:'ERROR',message:'Operation failed'});
  }
 });
 // Trusted local system actor; real Ruby service principals and entitlement checks are a production gate.
 const tick=()=>{for(const tenantId of ['ruby-demo','separate-demo'])try{db.runSchedules({tenantId,actorId:'fm-scheduler',role:'ADMIN',sites:'*'})}catch(e){console.error('FM scheduler tick failed',e)}};
 let timer:ReturnType<typeof setInterval>|undefined;
 if(options.schedulerIntervalMs){server.on('listening',()=>{tick();timer=setInterval(tick,options.schedulerIntervalMs);timer.unref()})}
 server.on('close',()=>{if(timer)clearInterval(timer);db.close()});return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const local=join(dir,'.local');mkdirSync(local,{recursive:true});
 const port=Number(process.env.FM_PORT??4483),path=process.env.FM_DB??join(local,'fm.sqlite');
 const server=createDemo(path,()=>new Date(),{schedulerIntervalMs:60000});
 server.listen(port,'127.0.0.1',()=>console.log('Ruby FMS demo: http://127.0.0.1:'+port+' (local synthetic data only; not production)'));
}
