import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from '../server.mjs';

// This is a lightweight client/server contract harness, not a real browser.
// It runs the actual module against the real HTTP service while capturing
// rendered markup and invoking navigation handlers with a minimal DOM stub.
test('frontend module navigation and role-projected markup against real HTTP API',async()=>{
 const server=createServer({database:':memory:'});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+server.address().port;
 const handlers={},elements=new Map();
 const app={innerHTML:'',addEventListener:(type,fn)=>{handlers[type]=fn}};
 elements.set('#app',app);elements.set('#modal',{});elements.set('#toast',{textContent:''});
 elements.set('#queue-rows',{innerHTML:''});elements.set('#case-rows',{innerHTML:''});elements.set('#outbox-rows',{innerHTML:''});
 const originalFetch=globalThis.fetch,oldDoc=globalThis.document;
 let cookie='';
 globalThis.document={querySelector:s=>elements.get(s)};
 globalThis.fetch=async(path,options={})=>{
  const headers=new Headers(options.headers??{});if(cookie)headers.set('cookie',cookie);
  const response=await originalFetch(base+path,{...options,headers});
  if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
  return response;
 };
 const click=action=>handlers.click({target:{closest:()=>({dataset:{action}})}});
 try{
  await import('../public/app.js');
  assert.match(app.innerHTML,/Choose a fictional persona/);
  await click('login:specialist');
  assert.match(app.innerHTML,/Overview/);
  await click('nav:hris');assert.match(app.innerHTML,/Employee directory/);assert.match(app.innerHTML,/EMP-0001/);
  await click('nav:reminders');assert.match(app.innerHTML,/Reminder policy/);assert.match(app.innerHTML,/Notification outbox/);
  await click('nav:reports');assert.match(app.innerHTML,/Management reporting/);assert.match(app.innerHTML,/Department breakdown withheld/);
  await click('nav:policy');assert.match(app.innerHTML,/Assessment and approval policy/);assert.match(app.innerHTML,/Independent specialist approval/);
  await click('nav:queue');
  assert.match(app.innerHTML,/Open work items/);assert.match(app.innerHTML,/DA-1024/);
  handlers.change({target:{id:'queue-owner',value:'mine'}});
  assert.match(elements.get('#queue-rows').innerHTML,/DA-1024/);
  assert.doesNotMatch(elements.get('#queue-rows').innerHTML,/DA-1025/);
  await click('open:DA-1024');
  assert.match(app.innerHTML,/Decision and assignment history/);assert.match(app.innerHTML,/Structured accommodation assessment/);assert.match(app.innerHTML,/Attach fixture/);
  assert.match(app.innerHTML,/Restricted synthetic specialist note/);
  assert.match(app.innerHTML,/Place on hold/);
  await click('logout');
  await click('login:employee');
  assert.doesNotMatch(app.innerHTML,/nav:hris|nav:reminders|nav:reports|nav:policy/);
  await click('open:DA-1024');
  assert.match(app.innerHTML,/Case correspondence/);
  assert.doesNotMatch(app.innerHTML,/Restricted synthetic specialist note|Decision and assignment history|Document register|Structured accommodation assessment/);
  await click('logout');
  await click('login:manager');
  await click('open:DA-1024');
  assert.doesNotMatch(app.innerHTML,/Restricted synthetic specialist note|Case correspondence|Decision and assignment history/);
  assert.equal(elements.get('#toast').textContent,'');
 } finally {
  globalThis.fetch=originalFetch;
  if(oldDoc===undefined)delete globalThis.document;else globalThis.document=oldDoc;
  await new Promise(r=>server.close(r));
 }
});
