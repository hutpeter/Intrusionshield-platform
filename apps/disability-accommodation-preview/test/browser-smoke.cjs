// Optional real-browser acceptance script. Run with Playwright installed
// separately; this is intentionally not included in dependency-free npm test.
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
(async()=>{
 const {createServer}=await import('../server.mjs');
 const server=createServer({database:':memory:'});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 let browser;
 try{
  browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH,args:['--no-sandbox']}:{});
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.getByRole('button',{name:/Disability specialist Full|Disability specialist Morgan/}).click();
  await page.getByRole('heading',{name:'Overview',exact:true}).waitFor();
  await page.getByRole('button',{name:'Work queue',exact:true}).click();
  await page.getByRole('heading',{name:'Open work items'}).waitFor();
  await page.getByRole('combobox',{name:'Work assignment'}).selectOption('mine');
  await page.getByRole('button',{name:'DA-1024',exact:true}).first().click();
  await page.getByRole('heading',{name:'DA-1024 — Alex Rivera'}).waitFor();
  await page.getByRole('button',{name:'Approved',exact:true}).first().click();
  await page.getByLabel('Decision reason (restricted to specialists)').fill('Synthetic browser approval');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await page.getByRole('button',{name:'Implemented',exact:true}).first().waitFor();
  await page.getByText(/Synthetic browser approval/).waitFor();
  await page.getByRole('button',{name:'Move to Active',exact:true}).click();
  await page.getByLabel('Decision reason (restricted to specialists)').fill('Synthetic approved arrangement');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await page.getByRole('button',{name:'Move to Monitoring',exact:true}).waitFor();
  await page.getByRole('button',{name:'Assign',exact:true}).click();
  await page.getByLabel('Assigned specialist').selectOption('s3');
  await page.getByLabel('Assignment reason (restricted)').fill('Synthetic assignment');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await page.getByText('Jamie Park',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Switch persona'}).click();
  await page.getByRole('button',{name:/Employee Own requests/}).click();
  await page.getByRole('button',{name:'DA-1024',exact:true}).first().click();
  await page.getByRole('button',{name:'Acknowledge receipt',exact:true}).first().click();
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await page.getByText('Acknowledged',{exact:true}).waitFor();
  assert.equal(await page.getByRole('heading',{name:'Decision and assignment history'}).count(),0);
  await page.getByRole('button',{name:'Switch persona'}).click();
  await page.getByRole('button',{name:/Department manager/}).click();
  await page.getByRole('button',{name:'DA-1024',exact:true}).first().click();
  await page.getByRole('heading',{name:'DA-1024 — Alex Rivera'}).waitFor();
  assert.equal(await page.getByRole('heading',{name:'Restricted case notes'}).count(),0);
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.deepEqual(errors,[]);
  console.log('Real-browser workflow smoke test passed.');
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r))}
})().catch(e=>{console.error(e);process.exitCode=1});
