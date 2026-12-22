// Run on a private interface behind the authenticated Ruby HTTPS gateway.
// Deployment owns the trusted adapter module; test fixtures are not a fallback.
import {pathToFileURL} from 'node:url';
import {isAbsolute} from 'node:path';
import {createPrivacyHttpServer} from './http.mjs';
import {SqlServerProvider,createSqlPrivacyService} from '../../dist/index.js';
const env=process.env;
function required(k){if(!env[k]?.trim())throw Error('Missing '+k);return env[k]}
function integer(k,def,min,max){const n=Number(env[k]??def);if(!Number.isInteger(n)||n<min||n>max)throw Error('Invalid '+k);return n}
const adapterPath=required('RUBY_PRIVACY_ADAPTER_MODULE');
if(!isAbsolute(adapterPath))throw Error('Adapter module must be an absolute deployment-controlled path');
const db=new SqlServerProvider({server:required('RUBY_PRIVACY_SQL_SERVER'),port:integer('RUBY_PRIVACY_SQL_PORT',1433,1,65535),database:required('RUBY_PRIVACY_SQL_DATABASE'),user:required('RUBY_PRIVACY_SQL_USER'),password:required('RUBY_PRIVACY_SQL_PASSWORD'),encrypt:true,trustServerCertificate:false});
let server,adapters;
async function stop(){
 const hard=setTimeout(()=>process.exit(1),20000);hard.unref();
 try{if(server)await new Promise(resolve=>{server.close(resolve);server.closeIdleConnections()});await adapters?.close?.();await db.disconnect();clearTimeout(hard)}catch{process.exitCode=1}
}
try{
 const module=await import(pathToFileURL(adapterPath).href);
 if(typeof module.createPrivacyAdapters!=='function')throw Error('Adapter factory missing');
 adapters=await module.createPrivacyAdapters();
 if(!adapters?.ports)throw Error('Adapter ports missing');
 await db.connect();
 const service=createSqlPrivacyService(db,adapters.ports);
 if(!await service.ready())throw Error('Required dependencies unavailable');
 server=createPrivacyHttpServer(service);
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(integer('RUBY_PRIVACY_PORT',4412,1,65535),env.RUBY_PRIVACY_BIND??'127.0.0.1',resolve)});
 console.log('Ruby privacy service listening');
 let stopping=false;for(const sig of ['SIGTERM','SIGINT'])process.on(sig,()=>{if(!stopping){stopping=true;void stop()}});
}catch{console.error('Ruby privacy service startup failed; verify configuration and dependency health');await stop();process.exitCode=1}
