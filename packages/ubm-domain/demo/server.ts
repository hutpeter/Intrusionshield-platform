import {createServer, type IncomingMessage, type ServerResponse} from 'node:http';
import {readFileSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {EvidenceStore} from './evidence.ts';
import {fileURLToPath} from 'node:url';
import {syntheticPortfolio,syntheticMapping} from '../src/synthetic.ts';
import {commitImport,previewImport} from '../src/import.ts';
import type {Bill, UtilityAccount} from '../src/index.ts';

const assets = new Map([['/', ['index.html','text/html; charset=utf-8']], ['/app.js',['app.js','text/javascript; charset=utf-8']], ['/style.css',['style.css','text/css; charset=utf-8']]]);
const csvCell=(v:unknown)=>{let s=String(v??'');if(/^[\s]*[=+@\-\t\r]/.test(s)&&typeof v!=='number')s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
export function createDemo(accountCount=500, months=60){
 const {ledger,tenant,csv}=syntheticPortfolio(accountCount,months);
 const seeded=commitImport(ledger,tenant,csv,syntheticMapping);
 for(const row of seeded){if(!row.input)throw Error(row.error);if(row.issues?.length)throw Error('Invalid seed');if(row.input.periodEnd<'2026-01-01'||months<60)ledger.approve(tenant,row.input.id);}
 // A distinct next-period bill demonstrates missing evidence without falsifying history.
 const a=ledger.accounts(tenant)[0];
 const last=ledger.bills(tenant).filter(b=>b.accountId===a.id).at(-1)!;
 const start=last.periodEnd;const endDate=new Date(start+'T00:00:00Z');endDate.setUTCMonth(endDate.getUTCMonth()+1);const end=endDate.toISOString().slice(0,10);
 ledger.ingest(tenant,{id:'demo-exception',accountId:a.id,invoiceNumber:'DEMO-MISSING-EVIDENCE',periodStart:start,periodEnd:end,invoiceDate:end,dueDate:end,quantity:1200,unit:a.unit,currency:a.currency,subtotalMinor:16800,taxMinor:840,totalMinor:17640});
 const evidence=new EvidenceStore();
 const audit:{id:string;at:string;actor:string;action:string;reference:string;before?:unknown;after?:unknown}[]=[];
 const event=(action:string,reference:string,before?:unknown,after?:unknown)=>audit.push({id:randomUUID(),at:new Date().toISOString(),actor:'local-demo-operator (unverified)',action,reference,before,after});
 const snapshot=(b:Bill)=>createHash('sha256').update(JSON.stringify(b)).digest('hex');
 const getBill=(id:string)=>{const b=ledger.bills(tenant).find(b=>b.id===id);if(!b)throw Error('Bill not found');return b;};
 const fields=(input:any)=>{const n=(k:string,integer=false)=>{const v=input[k];if(typeof v!=='number'&& (typeof v!=='string'||!(/^-?\d+(?:\.\d+)?$/.test(v))))throw Error('Invalid '+k);const x=Number(v);if(!Number.isFinite(x)||(integer&&!Number.isSafeInteger(x)))throw Error('Invalid '+k);return x;};return {periodStart:input.periodStart,periodEnd:input.periodEnd,invoiceDate:input.invoiceDate,dueDate:input.dueDate,quantity:n('quantity'),subtotalMinor:n('subtotalMinor',true),taxMinor:n('taxMinor',true),totalMinor:n('totalMinor',true)};};
 type Batch={id:string;count:number;errors:number;exceptions:number;state:'committed'|'rolled-back';createdAt:string;sourceSha256:string;totals:Record<string,string>;records:readonly Bill[];rejections:{row:number;error:string}[];rollback?:{at:string;reason:string}};
 const batches:Batch[]=[];
 const batchView=({records,rejections,...meta}:Batch)=>{const active=new Set(ledger.bills(tenant));return {...meta,canRollback:meta.state==='committed'&&records.length>0&&records.every(b=>active.has(b)),rejectedRows:rejections.length};};

 const providers=[{id:'synthetic-provider',name:'Synthetic electric utility',source:'CSV',status:'Demo profile'}];
 const exports=new Map<string,{id:string;sha256:string;createdAt:string;target:string;reference:string;rowCount:number;totals:Record<string,string>;state:'prepared'|'acknowledged';payload:string}>();
 const exportView=({payload,...meta}:typeof exports extends Map<string,infer V>?V:never)=>meta;
 const approvedExport=()=>{const approved=ledger.bills(tenant).filter(b=>b.status==='approved');const replaced=new Set(approved.map(b=>b.supersedesId).filter(Boolean));return approved.filter(b=>!replaced.has(b.id));};
 let erp={target:'Tyler Munis (simulation)',reference:'UBM-DEMO',status:'Not exported'};
 const previews=new Map<string,{csv:string;mapping:typeof syntheticMapping}>();
 const billView=(b:Bill)=>({...b,issues:b.status==='review'?ledger.reviewIssues(tenant,b.id):[]});
 const body=async(req:IncomingMessage)=>{let size=0;const chunks:Buffer[]=[];for await(const chunk of req){size+=chunk.length;if(size>21_000_000)throw Error('Request too large');chunks.push(chunk);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));};
 const json=(res:ServerResponse,data:unknown,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
 const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try{
   const host=req.headers.host??'';if(!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)){json(res,{error:'Local demo only'},403);return;}
   const url=new URL(req.url??'/', 'http://localhost');const path=url.pathname;
   if(req.method==='POST'&&(req.headers.origin&&req.headers.origin!=='http://'+host||!req.headers['content-type']?.startsWith('application/json'))){json(res,{error:'Invalid request origin or format'},403);return;}
   if(req.method==='GET'&&assets.has(path)){const [name,type]=assets.get(path)!;res.writeHead(200,{'Content-Type':type});res.end(readFileSync(new URL(name,import.meta.url)));return;}
   if(req.method==='GET'&&path==='/api/summary'){
    const accounts=ledger.accounts(tenant),bills=ledger.bills(tenant);const approved=bills.filter(b=>b.status==='approved');const replaced=new Set(approved.map(b=>b.supersedesId).filter(Boolean));const current=approved.filter(b=>!replaced.has(b.id));
    const monthly=new Map<string,bigint>();for(const b of current){const key=b.periodStart.slice(0,7)+'|'+b.currency;monthly.set(key,(monthly.get(key)??0n)+BigInt(b.totalMinor));}
    json(res,{accounts:accounts.length,facilities:new Set(accounts.map(a=>a.facilityId)).size,bills:bills.length,review:bills.length-approved.length,exceptions:bills.filter(b=>b.status==='review'&&ledger.reviewIssues(tenant,b.id).length>0).length,totals:ledger.totals(tenant),monthly:[...monthly].sort(([a],[b])=>a.localeCompare(b)).map(([key,total])=>({month:key.split('|')[0],currency:key.split('|')[1],totalMinor:total.toString()})),recent:bills.slice(-5).reverse().map(billView)});return;
   }
   if(req.method==='GET'&&(path==='/api/accounts'||path==='/api/bills')){
    const q=(url.searchParams.get('q')??'').toLowerCase();const status=url.searchParams.get('status');const page=Math.max(1,Math.min(100000,Math.trunc(Number(url.searchParams.get('page')))||1));const size=25;
    const records=(path.endsWith('accounts')?ledger.accounts(tenant):ledger.bills(tenant).slice().reverse().map(billView)).filter(r=>JSON.stringify(r).toLowerCase().includes(q)&&(!status||status==='all'||('status' in r&&(status==='exceptions'?r.status==='review'&&r.issues.length>0:r.status===status))));
    json(res,{items:records.slice((page-1)*size,page*size),total:records.length,page,size});return;
   }
   if(req.method==='POST'&&path==='/api/accounts'){const input=await body(req);if(!['USD','CAD','EUR'].includes(input.currency))throw Error('Demo supports two-decimal USD, CAD and EUR only');const account=ledger.createAccount(tenant,{id:randomUUID(),providerId:input.providerId,accountNumber:input.accountNumber,facilityId:input.facilityId,utility:input.utility,unit:input.unit,currency:input.currency} as Omit<UtilityAccount,'tenantId'>);event('account-created',account.id,undefined,account);json(res,account,201);return;}
   if(req.method==='GET'&&path==='/api/evidence'){json(res,evidence.list());return;}
   if(req.method==='POST'&&path==='/api/evidence/upload'){const input=await body(req);const d=await evidence.upload(input.name,input.base64);event('evidence-uploaded',d.id,undefined,{sha256:d.sha256,size:d.size,pages:d.pages.length});json(res,d,201);return;}
   if(req.method==='GET'&&path==='/api/evidence/detail'){json(res,evidence.get(url.searchParams.get('id')??''));return;}
   if(req.method==='GET'&&path==='/api/evidence/page'){const png=await evidence.preview(url.searchParams.get('id')??'',Number(url.searchParams.get('page')??1));res.writeHead(200,{'Content-Type':'image/png'});res.end(png);return;}
   if(req.method==='GET'&&path==='/api/evidence/original'){const id=url.searchParams.get('id')??'';const original=evidence.original(id);res.writeHead(200,{'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="utility-evidence.pdf"'});res.end(original);return;}
   if(req.method==='POST'&&path==='/api/evidence/commit'){const input=await body(req);if(input.confirm!==true)throw Error('Confirm extracted values against original evidence');
    const d=evidence.get(input.evidenceId);if(d.state!=='staged')throw Error('Evidence is already linked');
    const b=ledger.ingest(tenant,{id:randomUUID(),accountId:input.accountId,invoiceNumber:input.invoiceNumber,unit:input.unit,currency:input.currency,...fields(input),sourceDocumentId:d.id});
    evidence.link(d.id,b.bill.id);event('bill-staged-from-pdf',b.bill.id,undefined,{bill:b.bill,evidenceSha256:d.sha256,candidates:d.candidates});json(res,b,201);return;}
   if(req.method==='GET'&&path==='/api/bill/detail'){const b=getBill(url.searchParams.get('id')??'');json(res,{...billView(b),version:snapshot(b),audit:audit.filter(a=>a.reference===b.id)});return;}
   if(req.method==='POST'&&path==='/api/bill/correct'){const input=await body(req);const old=getBill(input.id);if(input.version!==snapshot(old))throw Error('Bill changed; reload review');
    if(input.confirm!==true||typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>500)throw Error('Provide a correction reason and confirm');
    let document=old.sourceDocumentId; if(input.evidenceId){const d=evidence.get(input.evidenceId);if(d.state!=='staged')throw Error('Evidence is already linked');document=d.id;}
    const result=ledger.correctReview(tenant,old.id,{...fields(input),sourceDocumentId:document});if(input.evidenceId)evidence.link(input.evidenceId,old.id);
    event('bill-corrected',old.id,old,{bill:result.bill,reason:input.reason.trim()});json(res,result);return;}
   if(req.method==='GET'&&path==='/api/audit'){json(res,audit.slice(-100).reverse());return;}
   if(req.method==='POST'&&path==='/api/approve'){const {id}=await body(req);const before=getBill(id);const b=ledger.approve(tenant,id);if(before.status!=='approved')event('bill-approved',id,before,b);json(res,b);return;}
   if(req.method==='POST'&&path==='/api/import/preview'){
    const input=await body(req);const mapping=input.mapping??syntheticMapping;const rows=previewImport(ledger,tenant,input.csv,mapping);const id=randomUUID();previews.clear();previews.set(id,{csv:input.csv,mapping});
    json(res,{id,count:rows.length,valid:rows.filter(r=>r.input).length,errors:rows.filter(r=>r.error).length,exceptions:rows.filter(r=>r.issues?.length).length,rows:rows.slice(0,100)});return;
   }
   if(req.method==='POST'&&path==='/api/import/commit'){
    const {id,confirm}=await body(req);const preview=previews.get(id);if(!preview||confirm!==true)throw Error('Preview and explicit confirmation required');
    const rows=commitImport(ledger,tenant,preview.csv,preview.mapping);previews.delete(id);
    const accepted=new Set(rows.flatMap(r=>r.input&&!r.error?[r.input.id]:[]));const records=ledger.bills(tenant).filter(b=>accepted.has(b.id));
    const totals=new Map<string,bigint>();for(const b of records)totals.set(b.currency,(totals.get(b.currency)??0n)+BigInt(b.totalMinor));
    const batch:Batch={id,count:records.length,errors:rows.filter(r=>r.error).length,exceptions:rows.filter(r=>r.issues?.length).length,state:'committed',createdAt:new Date().toISOString(),sourceSha256:createHash('sha256').update(preview.csv).digest('hex'),totals:Object.fromEntries([...totals].map(([k,v])=>[k,v.toString()])),records,rejections:rows.flatMap(r=>r.error?[{row:r.row,error:r.error}]:[])};
    batches.unshift(batch);event('csv-batch-committed',id,undefined,batchView(batch));json(res,batchView(batch));return;
   }
   if(req.method==='GET'&&path==='/api/imports'){json(res,batches.map(batchView));return;}
   if(req.method==='GET'&&path==='/api/import/errors'){
    const batch=batches.find(b=>b.id===url.searchParams.get('id'));if(!batch)throw Error('Import batch not found');
    res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="ubm-import-rejections.csv"'});
    res.end(['row,error',...batch.rejections.map(r=>[r.row,r.error].map(csvCell).join(','))].join('\r\n'));return;
   }
   if(req.method==='POST'&&path==='/api/import/rollback'){
    const input=await body(req),batch=batches.find(b=>b.id===input.id);
    if(!batch||batch.state!=='committed'||input.confirm!==true||typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>500)throw Error('Select a committed batch and confirm a rollback reason');
    if(!batch.records.length)throw Error('No imported bills to roll back');
    const before=batchView(batch);const removed=ledger.rollbackImportedReviews(tenant,batch.records);
    batch.state='rolled-back';batch.rollback={at:new Date().toISOString(),reason:input.reason.trim()};
    event('csv-batch-rolled-back',batch.id,{...before,bills:removed},batchView(batch));
    json(res,batchView(batch));return;
   }
   if(req.method==='GET'&&path==='/api/template'){res.writeHead(200,{'Content-Type':'text/csv','Content-Disposition':'attachment; filename="ubm-template.csv"'});res.end(Object.values(syntheticMapping).join(',')+'\n');return;}
   if(req.method==='GET'&&path==='/api/providers'){json(res,providers);return;}
   if(req.method==='POST'&&path==='/api/providers'){const {name,source}=await body(req);if(typeof name!=='string'||!name.trim()||name.length>100||!['CSV','PDF','API','EDI'].includes(source))throw Error('Invalid provider profile');const p={id:randomUUID(),name:name.trim(),source,status:'Draft / not connected'};providers.push(p);event('provider-draft-created',p.id,undefined,p);json(res,p,201);return;}
   if(req.method==='GET'&&path==='/api/erp'){json(res,erp);return;}
   if(req.method==='POST'&&path==='/api/erp'){const {target,reference}=await body(req);if(!['Tyler Munis (simulation)','Generic CSV','INFOR EAMS (simulation)'].includes(target)||typeof reference!=='string'||!reference.trim()||reference.length>100)throw Error('Invalid export profile');erp={target,reference,status:'Not exported'};json(res,erp);return;}
   if(req.method==='GET'&&path==='/api/export/batches'){json(res,[...exports.values()].map(exportView).reverse());return;}
   if(req.method==='POST'&&path==='/api/export/prepare'){
    const bills=approvedExport();const lines=[['invoiceNumber','accountId','periodStart','periodEnd','currency','totalMinor','reference'].join(',')];
    const totals=new Map<string,bigint>();for(const b of bills){lines.push([b.invoiceNumber,b.accountId,b.periodStart,b.periodEnd,b.currency,b.totalMinor,erp.reference].map(csvCell).join(','));totals.set(b.currency,(totals.get(b.currency)??0n)+BigInt(b.totalMinor));}
    const payload=lines.join('\r\n'),sha256=createHash('sha256').update(payload).digest('hex');const existing=[...exports.values()].find(x=>x.sha256===sha256&&x.target===erp.target&&x.reference===erp.reference);
    if(existing){json(res,exportView(existing));return;}if(exports.size>=20)throw Error('Demo export batch limit reached');
    const batch={id:randomUUID(),sha256,createdAt:new Date().toISOString(),target:erp.target,reference:erp.reference,rowCount:bills.length,totals:Object.fromEntries([...totals].map(([k,v])=>[k,v.toString()])),state:'prepared' as const,payload};exports.set(batch.id,batch);event('export-batch-prepared',batch.id,undefined,exportView(batch));json(res,exportView(batch),201);return;
   }
   if(req.method==='GET'&&path==='/api/export/download'){const b=exports.get(url.searchParams.get('id')??'');if(!b)throw Error('Export batch not found');res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="ubm-export-batch.csv"'});res.end(b.payload);return;}
   if(req.method==='POST'&&path==='/api/export/acknowledge'){const input=await body(req),b=exports.get(input.id);if(!b||input.sha256!==b.sha256||input.confirm!==true)throw Error('Confirm matching export batch and checksum');if(b.state!=='acknowledged'){b.state='acknowledged';event('export-acknowledged-simulation',b.id,undefined,exportView(b));}json(res,exportView(b));return;}
   if(req.method==='POST'&&path==='/api/ems/compare'){const input=await body(req),b=getBill(input.id);
    if(b.status!=='approved')throw Error('Compare only approved bills');
    if(input.confirm!==true||input.periodStart!==b.periodStart||input.periodEnd!==b.periodEnd||input.unit!==b.unit)throw Error('Confirm matching period, unit and meter boundary');
    if(typeof input.measured!=='string'||!/^\d+(?:\.\d+)?$/.test(input.measured))throw Error('Invalid measured quantity');const measured=Number(input.measured);
    if(!Number.isFinite(measured))throw Error('Invalid measured quantity');
    const result={billId:b.id,periodStart:b.periodStart,periodEnd:b.periodEnd,unit:b.unit,billed:b.quantity,measured,variance:b.quantity-measured,variancePercent:b.quantity===0?null:(b.quantity-measured)/b.quantity*100,mode:'manual simulation — not live telemetry'};
    event('ems-comparison-manual',b.id,undefined,result);json(res,result);return;
   }
   if(req.method==='GET'&&path==='/api/export'){const approved=ledger.bills(tenant).filter(b=>b.status==='approved');const replaced=new Set(approved.map(b=>b.supersedesId).filter(Boolean));const lines=[['invoiceNumber','accountId','periodStart','periodEnd','currency','totalMinor','reference'].join(',')];for(const b of approved)if(!replaced.has(b.id))lines.push([b.invoiceNumber,b.accountId,b.periodStart,b.periodEnd,b.currency,b.totalMinor,erp.reference].map(csvCell).join(','));res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="ubm-approved-bills.csv"'});res.end(lines.join('\r\n'));return;}
   if(req.method==='POST'&&path==='/api/erp/ack'){erp={...erp,status:'Simulated acknowledgement (no ERP contact)'};json(res,erp);return;}
   json(res,{error:'Not found'},404);
  }catch(e){json(res,{error:e instanceof Error?e.message:'Request failed'},400);}
 });
 server.once('close',()=>evidence.close());return server;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){const port=Number(process.env.UBM_PORT??4480);createDemo().listen(port,'127.0.0.1',()=>console.log('Ruby UBM demo: http://127.0.0.1:'+port));}
