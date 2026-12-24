// Build the browser-only synthetic distribution from the existing frontend
// and common business modules, using the actual seeded store for fixtures.
import {mkdir,readFile,writeFile,copyFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openStore} from '../store.mjs';
import {demoUsers} from '../domain.mjs';
const root=dirname(dirname(fileURLToPath(import.meta.url))),dest=resolve(process.argv[2]??'preview/dist');
await mkdir(dest,{recursive:true});
for(const file of ['domain.mjs','operations.mjs','assessments.mjs','case-engine.mjs','reporting.mjs','hris-validation.mjs'])await copyFile(resolve(root,file),resolve(dest,file));
await writeFile(resolve(dest,'preview-api.mjs'),(await readFile(resolve(root,'preview/preview-api.mjs'),'utf8')).replaceAll("from '../","from './"));
for(const file of ['index.html','styles.css','hris-client.js'])await copyFile(resolve(root,'public',file),resolve(dest,file));
const store=openStore(':memory:');const fixtures={};
try{for(const u of [demoUsers.specialist,demoUsers.other]){
 fixtures[u.tenant]={cases:store.list(u),directory:store.hris.directory(u),policy:store.assessmentPolicy.get(u),rules:store.reminders.rules(u),audit:[],outbox:[],imports:[]};
}}finally{store.close()}
await writeFile(resolve(dest,'fixtures.mjs'),'// Fictional seed records only.\nexport default '+JSON.stringify(fixtures)+';\n');
let app=await readFile(resolve(root,'public/app.js'),'utf8');
const old=app.match(/^async function api\(path,method='GET',data\)\{.*\}$/m)?.[0];
if(!old)throw Error('API seam changed; update the preview builder');
app="import {createPreviewApi} from './preview-api.mjs';\nimport fixtures from './fixtures.mjs';\n"+app.replace(old,"const api=createPreviewApi(fixtures);");
app=app.replace('Choose a fictional persona to explore the local demonstration. Do not enter real employee or medical information.','Choose a fictional persona to explore this private browser-only demonstration. Changes reset on reload. Do not enter real employee or medical information.')
 .replace('Synthetic demonstration only — no real employee or medical data. Role switching is not production authentication.','Private synthetic browser preview — changes reset on reload. Do not enter real employee or medical data. No live Ruby backend or production authentication.')
 .replace('Synthetic .txt attachments only; existing metadata-only records are retained. Not a production document vault.','Document metadata only in this hosted preview. File attachment and download require the full server demonstration.')
 .replace("+btn('+ Attach fixture','uploadFixture')",'');
if(app.includes("+btn('+ Attach fixture','uploadFixture')"))throw Error('Unexpected file upload button');
await writeFile(resolve(dest,'app.js'),app);
console.log('Built synthetic browser preview: '+dest);
