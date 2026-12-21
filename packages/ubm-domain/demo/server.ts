import {createServer, type IncomingMessage, type ServerResponse} from 'node:http';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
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
 const batches:{id:string;count:number;errors:number;exceptions:number}[]=[];
 const providers=[{id:'synthetic-provider',name:'Synthetic electric utility',source:'CSV',status:'Demo profile'}];
 let erp={target:'Tyler Munis (simulation)',reference:'UBM-DEMO',status:'Not exported'};
 const previews=new Map<string,{csv:string;mapping:typeof syntheticMapping}>();
 const billView=(b:Bill)=>({...b,issues:b.status==='review'?ledger.reviewIssues(tenant,b.id):[]});
 const body=async(req:IncomingMessage)=>{let size=0;const chunks:Buffer[]=[];for await(const chunk of req){size+=chunk.length;if(size>21_000_000)throw Error('Request too large');chunks.push(chunk);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));};
 const json=(res:ServerResponse,data:unknown,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
 return createServer(async(req,res)=>{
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
   if(req.method==='POST'&&path==='/api/accounts'){const input=await body(req);if(!['USD','CAD','EUR'].includes(input.currency))throw Error('Demo supports two-decimal USD, CAD and EUR only');const account=ledger.createAccount(tenant,{id:randomUUID(),providerId:input.providerId,accountNumber:input.accountNumber,facilityId:input.facilityId,utility:input.utility,unit:input.unit,currency:input.currency} as Omit<UtilityAccount,'tenantId'>);json(res,account,201);return;}
   if(req.method==='POST'&&path==='/api/approve'){const {id}=await body(req);const b=ledger.approve(tenant,id);json(res,b);return;}
   if(req.method==='POST'&&path==='/api/import/preview'){
    const input=await body(req);const mapping=input.mapping??syntheticMapping;const rows=previewImport(ledger,tenant,input.csv,mapping);const id=randomUUID();previews.clear();previews.set(id,{csv:input.csv,mapping});
    json(res,{id,count:rows.length,valid:rows.filter(r=>r.input).length,errors:rows.filter(r=>r.error).length,exceptions:rows.filter(r=>r.issues?.length).length,rows:rows.slice(0,100)});return;
   }
   if(req.method==='POST'&&path==='/api/import/commit'){
    const {id,confirm}=await body(req);const preview=previews.get(id);if(!preview||confirm!==true)throw Error('Preview and explicit confirmation required');
    const rows=commitImport(ledger,tenant,preview.csv,preview.mapping);previews.delete(id);
    const batch={id,count:rows.filter(r=>r.input&&!r.error).length,errors:rows.filter(r=>r.error).length,exceptions:rows.filter(r=>r.issues?.length).length};batches.unshift(batch);json(res,batch);return;
   }
   if(req.method==='GET'&&path==='/api/imports'){json(res,batches);return;}
   if(req.method==='GET'&&path==='/api/template'){res.writeHead(200,{'Content-Type':'text/csv','Content-Disposition':'attachment; filename="ubm-template.csv"'});res.end(Object.values(syntheticMapping).join(',')+'\n');return;}
   if(req.method==='GET'&&path==='/api/providers'){json(res,providers);return;}
   if(req.method==='POST'&&path==='/api/providers'){const {name,source}=await body(req);if(typeof name!=='string'||!name.trim()||name.length>100||!['CSV','PDF','API','EDI'].includes(source))throw Error('Invalid provider profile');const p={id:randomUUID(),name:name.trim(),source,status:'Draft / not connected'};providers.push(p);json(res,p,201);return;}
   if(req.method==='GET'&&path==='/api/erp'){json(res,erp);return;}
   if(req.method==='POST'&&path==='/api/erp'){const {target,reference}=await body(req);if(!['Tyler Munis (simulation)','Generic CSV','INFOR EAMS (simulation)'].includes(target)||typeof reference!=='string'||!reference.trim()||reference.length>100)throw Error('Invalid export profile');erp={target,reference,status:'Not exported'};json(res,erp);return;}
   if(req.method==='GET'&&path==='/api/export'){const approved=ledger.bills(tenant).filter(b=>b.status==='approved');const replaced=new Set(approved.map(b=>b.supersedesId).filter(Boolean));const lines=[['invoiceNumber','accountId','periodStart','periodEnd','currency','totalMinor','reference'].join(',')];for(const b of approved)if(!replaced.has(b.id))lines.push([b.invoiceNumber,b.accountId,b.periodStart,b.periodEnd,b.currency,b.totalMinor,erp.reference].map(csvCell).join(','));res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="ubm-approved-bills.csv"'});res.end(lines.join('\r\n'));return;}
   if(req.method==='POST'&&path==='/api/erp/ack'){erp={...erp,status:'Simulated acknowledgement (no ERP contact)'};json(res,erp);return;}
   json(res,{error:'Not found'},404);
  }catch(e){json(res,{error:e instanceof Error?e.message:'Request failed'},400);}
 });
}
if(process.argv[1]===fileURLToPath(import.meta.url)){const port=Number(process.env.UBM_PORT??4480);createDemo().listen(port,'127.0.0.1',()=>console.log('Ruby UBM demo: http://127.0.0.1:'+port));}
