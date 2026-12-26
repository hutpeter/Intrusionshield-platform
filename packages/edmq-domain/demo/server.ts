import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Edmq, DomainError, operator, reviewer, seed } from '../src/edmq.ts';
const dir=dirname(fileURLToPath(import.meta.url));
const port=Number(process.env.EDMQ_PORT||4482);
const dbPath=process.env.EDMQ_DB||resolve(dir,'.local','edmq.sqlite');
if(dbPath!==':memory:')mkdirSync(dirname(dbPath),{recursive:true});
const edmq=new Edmq(dbPath);seed(edmq);
const staticFiles:Record<string,[string,string]>={'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8']};
function json(res:ServerResponse,status:number,data:unknown){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));}
async function body(req:IncomingMessage){
  if(req.headers['content-type']?.split(';')[0]!=='application/json')throw new DomainError('JSON content type required',415);
  let size=0;const chunks:Buffer[]=[];for await(const chunk of req){size+=chunk.length;if(size>2_000_000)throw new DomainError('Body exceeds 2 MB',413);chunks.push(chunk);}
  let v;try{v=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new DomainError('Invalid JSON');}
  if(!v||typeof v!=='object'||Array.isArray(v))throw new DomainError('JSON object required');return v;
}
const server=createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  try {
    // Demo identities are fixed server-side, never inferred from client-provided tenant/actor IDs.
    const allowedHosts=new Set(['127.0.0.1:'+port,'localhost:'+port]);if(!allowedHosts.has(req.headers.host||''))throw new DomainError('Loopback host required',403);
    const url=new URL(req.url||'/', 'http://127.0.0.1:'+port),path=url.pathname;
    if(req.method==='POST' && req.headers.origin && req.headers.origin!=='http://'+req.headers.host)throw new DomainError('Cross-origin mutation denied',403);
    if(req.method==='GET'&&staticFiles[path]){const [file,type]=staticFiles[path];res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store'});res.end(readFileSync(resolve(dir,'public',file)));return;}
    if(req.method==='GET'){
      if(path==='/health')return json(res,200,{status:'ok',mode:'synthetic-local-demo'});
      if(path==='/api/overview')return json(res,200,edmq.summary(operator));
      if(path==='/api/points')return json(res,200,edmq.points(operator));
      if(path==='/api/raw')return json(res,200,edmq.raw(operator,url.searchParams.get('point')||undefined));
      if(path==='/api/revisions')return json(res,200,edmq.revisions(operator));
      if(path==='/api/audit')return json(res,200,edmq.auditTrail(operator));
      if(path==='/api/trusted')return json(res,200,edmq.trusted(operator));
      if(path==='/api/sources')return json(res,200,edmq.sources(operator));
      if(path==='/api/policies')return json(res,200,edmq.policies(operator));
      if(path==='/api/effective-policy')return json(res,200,edmq.effectivePolicy(operator,url.searchParams.get('point')||''));
      if(path==='/api/imports')return json(res,200,edmq.imports(operator));
      if(path==='/api/import-evidence')return json(res,200,edmq.importEvidence(operator,url.searchParams.get('id')||''));
      if(path==='/api/classifications')return json(res,200,edmq.calculations.classifications(operator));
      if(path==='/api/virtual-meters')return json(res,200,edmq.calculations.virtuals(operator));
      if(path==='/api/reconciliations')return json(res,200,edmq.calculations.bills(operator));
      if(path==='/api/reconciliation-evidence')return json(res,200,edmq.calculations.billEvidence(operator,url.searchParams.get('id')||''));
      if(path==='/api/counter-profiles')return json(res,200,edmq.lifecycle.counterProfiles(operator));
      if(path==='/api/counter-history')return json(res,200,edmq.lifecycle.counterHistory(operator));
      if(path==='/api/publications')return json(res,200,edmq.lifecycle.publications(operator));
      if(path==='/api/publication-evidence')return json(res,200,edmq.lifecycle.publicationEvidence(operator,url.searchParams.get('id')||''));
      if(path==='/api/publication-review-evidence')return json(res,200,edmq.lifecycle.reviewPublicationEvidence(reviewer,url.searchParams.get('id')||''));
    }
    if(req.method==='POST'){
      const b=await body(req);
      if(path==='/api/points')return json(res,201,edmq.register(operator,b));
      if(path==='/api/ingest')return json(res,201,edmq.ingest(operator,b.readings));
      if(path==='/api/sources')return json(res,201,edmq.saveSource(operator,b.profile,b.expectedVersion));
      if(path==='/api/policies')return json(res,201,edmq.savePolicy(operator,b.policy,b.expectedVersion));
      if(path==='/api/import-preview')return json(res,200,edmq.previewImport(operator,b.profileId,b.csv));
      if(path==='/api/import-commit')return json(res,201,edmq.commitImport(operator,b.profileId,b.csv,b.profileVersion,b.sha256,b.inserted,b.replayed,b.stateHash));
      if(path==='/api/classifications')return json(res,201,edmq.calculations.classify(operator,b.classification,b.expectedVersion));
      if(path==='/api/virtual-meters')return json(res,201,edmq.calculations.saveVirtual(operator,b.meter,b.expectedVersion));
      if(path==='/api/evaluate')return json(res,200,edmq.calculations.evaluate(operator,b));
      if(path==='/api/reconciliation-preview')return json(res,200,edmq.calculations.previewBill(operator,b));
      if(path==='/api/reconciliation-record')return json(res,201,edmq.calculations.recordBill(operator,b.request,b.previewSha256));
      if(path==='/api/resolve')return json(res,201,edmq.proposeResolution(operator,b.pointId,b.timestamp,b.request));
      if(path==='/api/counter-profiles')return json(res,201,edmq.lifecycle.saveCounter(operator,b.profile,b.expectedVersion));
      if(path==='/api/counter-evaluate')return json(res,200,edmq.lifecycle.evaluateCounter(operator,b));
      if(path==='/api/counter-propose')return json(res,201,edmq.lifecycle.proposeCounter(operator,b.request,b.method,b.reason,b.manualValue));
      if(path==='/api/counter-decide')return json(res,200,edmq.lifecycle.decideCounter(reviewer,b.id,b.approve,b.reason));
      if(path==='/api/publication-preview')return json(res,200,edmq.lifecycle.previewPublication(operator,b));
      if(path==='/api/publication-submit')return json(res,201,edmq.lifecycle.submitPublication(operator,b.request,b.expectedVersion,b.previewSha256));
      if(path==='/api/publication-decide')return json(res,200,edmq.lifecycle.decidePublication(reviewer,b.id,b.approve,b.reason));
      if(path==='/api/propose')return json(res,201,edmq.propose(operator,b.pointId,b.timestamp,b.reason,b.value));
      if(path==='/api/decide')return json(res,200,edmq.decide(reviewer,b.id,b.approve,b.reason));
    }
    return json(res,404,{error:'Not found'});
  }catch(e){if(e instanceof DomainError)return json(res,e.status,{error:e.message});console.error(e);return json(res,500,{error:'Internal demo error'});}
});
server.listen(port,'127.0.0.1',()=>console.log('Ruby EDMQ synthetic demo: http://127.0.0.1:'+port));
process.on('SIGTERM',()=>server.close(()=>edmq.close()));
