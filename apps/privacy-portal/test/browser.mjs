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
 const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);await page.getByText('Open incidents',{exact:true}).waitFor();await page.getByRole('heading',{name:'Priority work queue'}).waitFor();await page.getByRole('button',{name:'Misaddressed patient records',exact:true}).waitFor();
 if(process.env.RUBY_SCREENSHOTS){await mkdir(process.env.RUBY_SCREENSHOTS,{recursive:true});await page.screenshot({path:process.env.RUBY_SCREENSHOTS+'/overview.png',fullPage:true})}
 await page.getByRole('button',{name:'Report incident'}).click();await page.getByLabel('Incident title').fill('Browser acceptance incident');await page.getByLabel('Initial description').fill('Synthetic test only.');await page.getByRole('dialog').getByRole('button',{name:'Report incident'}).click();
 await page.getByRole('heading',{name:'Browser acceptance incident'}).waitFor();await page.getByRole('status').filter({hasText:'Incident reported.'}).waitFor();
 await page.getByRole('button',{name:'Advance to Triage'}).click();await page.getByLabel('Rationale').fill('Synthetic triage');await page.getByRole('dialog').getByRole('button',{name:'Save'}).click();await page.getByRole('button',{name:'Advance to Containment'}).waitFor();
 await page.getByRole('button',{name:'Classify impact'}).click();await page.getByLabel('Breach classification').selectOption('CONFIRMED');await page.getByLabel('Affected count').fill('12');await page.getByLabel('Data categories').fill('Synthetic data');await page.getByLabel('Affected systems').fill('Test system');await page.getByRole('dialog').getByRole('button',{name:'Save'}).click();await page.getByRole('status').filter({hasText:'Classify impact recorded.'}).waitFor();
 await page.getByRole('button',{name:'AI assistant',exact:true}).click();await page.getByRole('button',{name:'Request recommendation'}).click();await page.getByRole('dialog').getByRole('button',{name:'Save'}).click();await page.getByText('Verify recipient',{exact:true}).waitFor();
 if(process.env.RUBY_SCREENSHOTS)await page.screenshot({path:process.env.RUBY_SCREENSHOTS+'/case.png',fullPage:true});
 await page.getByRole('button',{name:'Breach register',exact:true}).click();await page.getByRole('button',{name:'Browser acceptance incident',exact:true}).waitFor();
 await page.getByRole('button',{name:'Security alerts',exact:true}).click();await page.getByText('Sensitive access',{exact:true}).waitFor();await page.getByRole('button',{name:'Review',exact:true}).click();await page.getByLabel('Rationale').fill('Synthetic alert acknowledged');await page.getByRole('dialog').getByRole('button',{name:'Save'}).click();await page.getByText('Acknowledged',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Detection rules',exact:true}).click();await page.getByRole('button',{name:'Sensitive patient-record access',exact:true}).waitFor();await page.getByRole('button',{name:'Create rule',exact:true}).click();await page.getByLabel('Rule name').fill('Synthetic browser rule');await page.getByRole('dialog').getByRole('button',{name:'Save'}).click();await page.getByRole('button',{name:'Synthetic browser rule',exact:true}).waitFor();
 if(process.env.RUBY_SCREENSHOTS)await page.screenshot({path:process.env.RUBY_SCREENSHOTS+'/rules.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'Toggle navigation'}).click();await page.getByRole('button',{name:'Overview',exact:true}).click();await page.getByText('Open incidents',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 if(process.env.RUBY_SCREENSHOTS)await page.screenshot({path:process.env.RUBY_SCREENSHOTS+'/mobile.png',fullPage:true});assert.deepEqual(errors,[]);
 await page.getByRole('button',{name:'Sign out',exact:true}).click();await page.getByRole('heading',{name:'Signed out'}).waitFor();
 console.log('Browser acceptance passed: dashboard, intake, transition, classification, AI history, breach register, alerts, rule drafts, mobile layout and sign out.');
}finally{await browser?.close();server.kill()}
