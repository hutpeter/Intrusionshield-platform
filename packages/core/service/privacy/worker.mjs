// Separate process and SQL principal. Adapter selects authorized tenant inventory
// and publishes ONLY metadata events to Ruby's durable event bus.
import {pathToFileURL} from 'node:url';
import {isAbsolute} from 'node:path';
import {SqlServerProvider,SqlIncidentOutboxWorker,securityUuid} from '../../dist/index.js';
const env=process.env;
function required(k){if(!env[k]?.trim())throw Error('Missing '+k);return env[k]}
const path=required('RUBY_PRIVACY_ADAPTER_MODULE');if(!isAbsolute(path))throw Error('Absolute adapter path required');
const port=Number(env.RUBY_PRIVACY_SQL_PORT??1433);if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid SQL port');
if(env.RUBY_PRIVACY_SQL_USER&&env.RUBY_PRIVACY_SQL_USER===env.RUBY_PRIVACY_SQL_PUBLISHER_USER)throw Error('Separate SQL publisher principal required');
const db=new SqlServerProvider({server:required('RUBY_PRIVACY_SQL_SERVER'),port,database:required('RUBY_PRIVACY_SQL_DATABASE'),user:required('RUBY_PRIVACY_SQL_PUBLISHER_USER'),password:required('RUBY_PRIVACY_SQL_PUBLISHER_PASSWORD'),encrypt:true,trustServerCertificate:false});
let running=true,adapters;
for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>{running=false});
try{
 const mod=await import(pathToFileURL(path).href);adapters=await mod.createPrivacyPublisherAdapters();
 if(typeof adapters?.tenants!=='function'||typeof adapters.publisher?.publish!=='function')throw Error('Worker adapters required');
 await db.connect();const worker=new SqlIncidentOutboxWorker(db,adapters.publisher);
 while(running){
  try{
   const tenants=await adapters.tenants();
   if(!Array.isArray(tenants)||tenants.length>10000||new Set(tenants).size!==tenants.length||!tenants.every(securityUuid))throw Error('Invalid tenant inventory');
   for(const tenant of tenants){if(!running)break;try{const r=await worker.runTenant(tenant,10,300);if(r.failed||r.lostLease)console.warn('Privacy outbox delivery or lease failure')}catch{console.warn('Privacy outbox batch failed')}}
  }catch{console.warn('Privacy outbox inventory unavailable')}
  if(running)await new Promise(resolve=>setTimeout(resolve,5000));
 }
}catch{console.error('Ruby privacy publisher startup failed');process.exitCode=1}finally{await Promise.allSettled([db.disconnect(),adapters?.close?.()])}
