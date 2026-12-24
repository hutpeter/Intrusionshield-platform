import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {openStore} from './store.mjs';
import {demoUsers,fail} from './domain.mjs';
const assets={'/':'index.html','/app.js':'app.js','/styles.css':'styles.css','/hris-client.js':'hris-client.js'};
const mime={'index.html':'text/html; charset=utf-8','app.js':'text/javascript; charset=utf-8','styles.css':'text/css; charset=utf-8','hris-client.js':'text/javascript; charset=utf-8'};
export function createServer({database='ruby-demo.sqlite'}={}){
 const store=openStore(database),sessions=new Map();
 const server=http.createServer(async(req,res)=>{
  const send=(status,data,headers={})=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",...headers});res.end(Buffer.isBuffer(data)||typeof data==='string'?data:JSON.stringify(data))};
  const body=async()=>{if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']??''))fail('JSON required',415);let b='';for await(const chunk of req){b+=chunk;if(b.length>32768)fail('Request too large',413)}try{const parsed=JSON.parse(b);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))fail('Object required');return parsed}catch{fail('Malformed JSON')}};
  try{
   const url=new URL(req.url,'http://localhost'),p=url.pathname;
   if(req.method==='GET'&&assets[p]){send(200,await readFile(new URL('public/'+assets[p],import.meta.url),'utf8'),{'Content-Type':mime[assets[p]]});return}
   if(req.method==='GET'&&p==='/api/health'){send(200,{status:'ok',mode:'synthetic demo'});return}
   const token=(req.headers.cookie??'').match(/(?:^|; )ruby_session=([a-f0-9]+)/)?.[1]; const session=token&&sessions.get(token); const u=session&&session.exp>Date.now()?session.user:null;
   if(req.method!=='GET'&&req.headers.origin&&req.headers.origin!=='http://'+req.headers.host)fail('Cross-origin request rejected',403);
   if(req.method==='POST'&&p==='/api/demo-login'){const b=await body();const user=Object.hasOwn(demoUsers,b.persona)?demoUsers[b.persona]:null;if(!user)fail('Unknown demo persona');if(token)sessions.delete(token);const k=randomBytes(32).toString('hex');sessions.set(k,{user,exp:Date.now()+8*3600000});send(200,user,{'Set-Cookie':'ruby_session='+k+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800'});return}
   if(req.method==='POST'&&p==='/api/logout'){if(token)sessions.delete(token);send(200,{}, {'Set-Cookie':'ruby_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'});return}
   if(!u)fail('Sign in to the synthetic demo',401);
   if(req.method==='GET'&&p==='/api/me')return send(200,u);
   if(req.method==='GET'&&p==='/api/people')return send(200,store.people(u));
   if(req.method==='GET'&&p==='/api/specialists')return send(200,store.specialists(u));
   if(req.method==='GET'&&p==='/api/work-queue')return send(200,store.queue(u,url.searchParams.get('asOf')??undefined));
   if(req.method==='GET'&&p==='/api/hris/directory')return send(200,store.hris.directory(u));
   if(req.method==='POST'&&p==='/api/hris/preview'){const b=await body();return send(200,store.hris.preview(u,b.records));}
   if(req.method==='POST'&&p==='/api/hris/apply')return send(200,store.hris.apply(u,await body()));
   if(req.method==='GET'&&p==='/api/hris/history')return send(200,store.hris.history(u));
   if(req.method==='GET'&&p==='/api/reminders/rules')return send(200,store.reminders.rules(u));
   if(req.method==='PUT'&&p==='/api/reminders/rules')return send(200,store.reminders.setRules(u,await body()));
   if(req.method==='GET'&&p==='/api/reminders/outbox')return send(200,store.reminders.list(u));
   if(req.method==='POST'&&p==='/api/reminders/generate')return send(200,store.reminders.generate(u,await body()));
   const reminder=p.match(/^\/api\/reminders\/outbox\/([a-f0-9-]+)\/review$/);
   if(reminder&&req.method==='POST')return send(200,store.reminders.reviewed(u,reminder[1]));
   if(req.method==='GET'&&p==='/api/reports/management')return send(200,store.report(u,url.searchParams.get('asOf')??undefined));
   if(req.method==='GET'&&p==='/api/assessments/policy')return send(200,store.assessmentPolicy.get(u));
   if(req.method==='PUT'&&p==='/api/assessments/policy')return send(200,store.assessmentPolicy.set(u,await body()));
   if(req.method==='GET'&&p==='/api/cases')return send(200,store.list(u));
   if(req.method==='POST'&&p==='/api/cases')return send(201,store.create(u,await body()));
   if(req.method==='GET'&&p==='/api/audit')return send(200,store.audit(u));
   const uploads=p.match(/^\/api\/cases\/([A-Z0-9-]+)\/attachments$/);
   if(uploads&&req.method==='POST')return send(201,store.vault.upload(u,uploads[1],await body()));
   const download=p.match(/^\/api\/cases\/([A-Z0-9-]+)\/attachments\/([a-f0-9-]+)$/);
   if(download&&req.method==='GET'){const file=store.vault.download(u,download[1],download[2]);return send(200,file.content,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="'+file.filename+'"','Content-Length':file.size});}
   const match=p.match(/^\/api\/cases\/([A-Z0-9-]+)$/);
   if(match&&req.method==='GET')return send(200,store.detail(u,match[1]));
   if(match&&req.method==='PATCH')return send(200,store.update(u,match[1],await body()));
   fail('Not found',404);
  }catch(e){send(e.status??500,{error:e.status?e.message:'Request failed'});if(!e.status)console.error(e)}
 });
 server.on('close',()=>store.close());return server;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){const port=Number(process.env.PORT??4480);createServer({database:process.env.RUBY_DEMO_DB??'ruby-demo.sqlite'}).listen(port,'127.0.0.1',()=>console.log('Ruby demo: http://127.0.0.1:'+port+' (synthetic data only)'))}
