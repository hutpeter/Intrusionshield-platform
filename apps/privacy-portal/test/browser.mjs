import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {mkdir} from 'node:fs/promises';
const port=4389,origin='http://127.0.0.1:'+port;
const server=spawn(process.execPath,[new URL('fixture-server.mjs',import.meta.url).pathname],{env:{...process.env,PORT:String(port)},stdio:['ignore','pipe','inherit']});
let browser;
try{
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Fixture did not start')),10000);server.stdout.once('data',()=>{clearTimeout(timer);resolve()});server.once('exit',()=>reject(Error('Fixture exited')))});
 browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{})});
 const browserPage=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];browserPage.on('pageerror',e=>errors.push(e.message));
 const embedded=process.env.RUBY_DIRECT_PREVIEW!=='1';await browserPage.goto(origin+(embedded?'/embedded':''));let page=browserPage;
 if(embedded){await browserPage.getByRole('button',{name:'Privacy officer',exact:true}).click();await browserPage.frameLocator('#privacy').getByText('Open incidents',{exact:true}).waitFor();page=browserPage.frames().find(f=>f.url()===origin+'/privacy-workspace/');assert.ok(page);}
 await page.getByText('Open incidents',{exact:true}).waitFor();await page.getByRole('heading',{name:'Priority work queue'}).waitFor();await page.getByRole('button',{name:'Misaddressed patient records',exact:true}).waitFor();
 if(process.env.RUBY_SCREENSHOTS){await mkdir(process.env.RUBY_SCREENSHOTS,{recursive:true});await browserPage.screenshot({path:process.env.RUBY_SCREENSHOTS+'/overview.png',fullPage:true})}
 await page.getByRole('button',{name:'Report incident'}).click();await page.getByLabel('Incident title').fill('Browser acceptance incident');await page.getByLabel('Initial description').fill('Synthetic test only.');await page.getByRole('dialog').getByRole('button',{name:'Report incident'}).click();
 await page.getByRole('heading',{name:'Browser acceptance incident'}).waitFor();await page.getByRole('status').filter({hasText:'Incident reported.'}).waitFor();
 await page.getByRole('button',{name:'Advance to Triage'}).click();await page.getByLabel('Rationale').fill('Synthetic triage');await page.getByRole('dialog').getByRole('button',{name:'Save'}).click();await page.getByRole('button',{name:'Advance to Containment'}).waitFor();
 await page.getByRole('button',{name:'Classify impact'}).click();await page.getByLabel('Breach classification').selectOption('CONFIRMED');await page.getByLabel('Affected count').fill('12');await page.getByLabel('Data categories').fill('Synthetic data');await page.getByLabel('Affected systems').fill('Test system');await page.getByRole('dialog').getByRole('button',{name:'Save'}).click();await page.getByRole('status').filter({hasText:'Classify impact recorded.'}).waitFor();
 await page.getByRole('button',{name:'AI assistant',exact:true}).click();await page.getByRole('button',{name:'Request recommendation'}).click();await page.getByRole('dialog').getByRole('button',{name:'Save'}).click();await page.getByText('Verify recipient',{exact:true}).waitFor();
 if(process.env.RUBY_SCREENSHOTS)await browserPage.screenshot({path:process.env.RUBY_SCREENSHOTS+'/case.png',fullPage:true});
 await page.getByRole('button',{name:'Breach register',exact:true}).click();await page.getByRole('button',{name:'Browser acceptance incident',exact:true}).waitFor();
 await page.getByRole('button',{name:'Security alerts',exact:true}).click();await page.getByText('Sensitive access',{exact:true}).waitFor();await page.getByRole('button',{name:'Review',exact:true}).click();await page.getByLabel('Rationale').fill('Synthetic alert acknowledged');await page.getByRole('dialog').getByRole('button',{name:'Save'}).click();await page.getByText('Acknowledged',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Detection rules',exact:true}).click();await page.getByRole('button',{name:'Sensitive patient-record access',exact:true}).waitFor();await page.getByRole('button',{name:'Create rule',exact:true}).click();await page.getByLabel('Rule name').fill('Synthetic browser rule');await page.getByRole('dialog').getByRole('button',{name:'Save'}).click();await page.getByRole('button',{name:'Synthetic browser rule',exact:true}).waitFor();
 if(process.env.RUBY_SCREENSHOTS)await browserPage.screenshot({path:process.env.RUBY_SCREENSHOTS+'/rules.png',fullPage:true});

 // Independent investigator and privacy officer, real permission adapter, linked automatic case.
 await page.evaluate(()=>window.__syntheticSwitch('investigator'));
 await page.getByText('Demo investigator',{exact:true}).waitFor();
 const autoTitle='Potential privacy incident — automated detection';
 async function openAuto(){await page.getByRole('button',{name:'All incidents',exact:true}).click();await page.getByRole('button',{name:autoTitle,exact:true}).click();await page.getByRole('heading',{name:autoTitle}).waitFor()}
 async function command(button,fields={}){await page.getByRole('button',{name:button,exact:true}).click();const d=page.getByRole('dialog');for(const [label,value] of Object.entries(fields)){const field=d.getByLabel(label);if(await field.evaluate(e=>e.tagName)==='SELECT')await field.selectOption(value);else await field.fill(value)}await d.getByRole('button',{name:'Save'}).click();await d.waitFor({state:'hidden'});await page.getByRole('status').filter({hasText:button+' recorded.'}).waitFor()}
 const rationale={Rationale:'Synthetic reviewed evidence'};
 await openAuto();
 const autoId=await page.evaluate(async title=>{const token=await window.rubyWorkspaceIdentity.getAccessToken();const r=await fetch('/api/v1/privacy/incidents',{headers:{Authorization:'Bearer '+token}});return (await r.json()).items.find(i=>i.title===title).id},autoTitle);
 await page.getByRole('button',{name:'Detection signals',exact:true}).click();await command('Review signal',rationale);
 await command('Advance to Triage',rationale);
 await page.getByRole('navigation',{name:'Incident work areas'}).getByRole('button',{name:'Overview'}).click();
 await command('Classify impact',{'Breach classification':'CONFIRMED','Affected count':'1200','Data categories':'Synthetic health records','Affected systems':'Athena test system'});
 await command('Advance to Containment',rationale);await command('Advance to Investigation',rationale);
 await command('Add task',{'Task title':'Verify access restriction'});
 await command('Advance to Assessment',rationale);
 await page.getByRole('button',{name:'Risk & assessment',exact:true}).click();await command('Record risk assessment',{'Assessment rationale':'Synthetic risk assessment'});
 await command('Advance to Decision',rationale);
 assert.equal(await page.getByRole('button',{name:'Record human determination'}).count(),0);
 const deniedApproval=await page.evaluate(async id=>{const token=await window.rubyWorkspaceIdentity.getAccessToken();const h={Authorization:'Bearer '+token};const i=await (await fetch('/api/v1/privacy/incidents/'+id,{headers:h})).json();return (await fetch('/api/v1/privacy/incidents/'+id+'/decide',{method:'POST',headers:{...h,'Content-Type':'application/json','If-Match':'"'+i.version+'"'},body:JSON.stringify({rrosh:'YES',rationale:'Unauthorized synthetic test'})})).status},autoId);assert.equal(deniedApproval,403);

 await page.evaluate(()=>window.__syntheticSwitch('officer'));await page.getByText('Demo officer',{exact:true}).waitFor();await openAuto();
 await page.getByRole('button',{name:'Risk & assessment',exact:true}).click();
 await command('Record human determination',{'Decision rationale':'Independent synthetic determination'});
 await page.getByRole('button',{name:'Deadlines & notices',exact:true}).click();
 await command('Record obligation decision',{'Decision':'APPROVE',Rationale:'Synthetic obligation approval'});
 await command('Record fulfillment',{'Verified fulfillment reference':'Synthetic proof only — no notification sent'});
 await command('Advance to Remediation',rationale);
 await page.getByRole('navigation',{name:'Incident work areas'}).getByRole('button',{name:'Overview'}).click();
 await command('Complete');await command('Advance to Lessons',rationale);await command('Advance to Closed',rationale);
 await page.getByRole('navigation',{name:'Incident work areas'}).getByRole('button',{name:'Timeline'}).click();
 await page.getByRole('heading',{name:'Auditable incident timeline'}).waitFor();await page.getByText('Detection reported',{exact:true}).waitFor();
 if(process.env.RUBY_SCREENSHOTS)await browserPage.screenshot({path:process.env.RUBY_SCREENSHOTS+'/closed.png',fullPage:true});
 // Actual tenant switch destroys previous case state; other tenant has no case and read-only permissions.
 await page.evaluate(()=>window.__syntheticSwitch('other'));await page.getByText('Other tenant (synthetic)',{exact:true}).waitFor();
 await page.getByRole('button',{name:'All incidents',exact:true}).click();await page.getByText('No records to display.',{exact:true}).waitFor();
 const securityChecks=await page.evaluate(async id=>{const token=await window.rubyWorkspaceIdentity.getAccessToken();const h={Authorization:'Bearer '+token};return {caseRead:(await fetch('/api/v1/privacy/incidents/'+id,{headers:h})).status,anonymous:(await fetch('/api/v1/privacy/workspace/session')).status,forgedScope:(await fetch('/api/v1/privacy/workspace/session?tenantId='+id,{headers:h})).status,security:(await fetch('/api/v1/security/detection/alerts',{headers:h})).status}},autoId);
 assert.ok([403,404].includes(securityChecks.caseRead));assert.equal(securityChecks.anonymous,401);assert.equal(securityChecks.forgedScope,422);assert.equal(securityChecks.security,403);
 assert.equal(await page.getByRole('button',{name:'Report incident'}).count(),0);assert.equal(await page.getByRole('button',{name:'Security alerts'}).count(),0);
 await page.evaluate(()=>window.__syntheticSwitch('officer'));await page.getByText('Demo officer',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Detection connectors',exact:true}).click();await page.getByText('Athena patient record events',{exact:true}).waitFor();await page.getByText('Recent event',{exact:true}).waitFor();if(process.env.RUBY_SCREENSHOTS)await browserPage.screenshot({path:process.env.RUBY_SCREENSHOTS+'/connectors.png',fullPage:true});
 await browserPage.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'Toggle navigation'}).click();await page.getByRole('button',{name:'Overview',exact:true}).click();await page.getByText('Open incidents',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 if(process.env.RUBY_SCREENSHOTS)await browserPage.screenshot({path:process.env.RUBY_SCREENSHOTS+'/mobile.png',fullPage:true});assert.deepEqual(errors,[]);
 await page.getByRole('button',{name:'Sign out',exact:true}).click();if(embedded)await browserPage.getByText('Not signed in',{exact:true}).waitFor();else await page.getByRole('heading',{name:'Signed out'}).waitFor();
 console.log('Browser acceptance passed: dashboard, intake, transition, classification, AI history, breach register, alerts, rule drafts, automatic detection-to-closure, independent approval, tenant isolation, mobile layout and sign out.');
}finally{await browser?.close();server.kill()}
