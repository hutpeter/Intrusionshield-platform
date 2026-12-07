import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detail, overview } from './portal.js';
import { Tickets } from './workflow.js';
import { portal, deliver } from './server.js';
import { createServer } from 'node:http';

function setup(path=':memory:') {
  const users = ['Client','ClientAdmin','L1','L2','RubyAdmin','Client'].map((role,i)=>({
    id:'user'+i,login:'user'+i,tenant:'A',role,status:'ACTIVE',queueContact:role==='L1',
    sms:'+12025550100',email:'owner@example.invalid',tokenHash:createHash('sha256').update('test').digest('hex')
  }));
  users.push({...users[1],tenant:'B',login:'other-admin'});
  let time = '2028-01-31T12:00:00.000Z';
  const store = new Tickets(path,users,()=>new Date(time));
  const [client,admin,l1,l2,ruby,peer,other] = users;
  const id = store.initiate('A',client.id,'Test ticket');
  const ticket = () => store.get(client,id);
  const act = (actor,action,note='') => store.change(actor,id,ticket().version,action,note);
  return {users,store,id,ticket,act,client,admin,l1,l2,ruby,peer,other,setTime:t=>{time=t;}};
}

test('L1 and L2 replies, stale cancellation, escalation and satisfied closure',()=>{
  const {store,act,ticket,client,l1,l2,ruby,setTime} = setup();
  act(l1,'assess'); act(l1,'respond','Try exporting again');
  assert.equal(ticket().due,'2028-02-29T12:00:00.000Z');
  act(client,'reply','Still fails'); assert.equal(ticket().state,'L1Assessment');
  setTime('2028-03-01T12:00:00Z'); store.expire(); assert.equal(ticket().due,null);
  act(l1,'forward'); act(l2,'assess'); act(l2,'respond','Try the patch');
  act(client,'reply','Same error'); assert.equal(ticket().state,'L2Assessment');
  act(l2,'respond','Retry now'); act(client,'satisfied');
  assert.equal(ticket().state,'ClosedSatisfied'); assert.throws(()=>act(ruby,'reopen'));
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM history').get().n,ticket().version);
});

test('stale closure at deadline is durable, audited once, and reopened by Ruby admin',()=>{
  const dir = mkdtempSync(join(tmpdir(),'ruby-tickets-'));
  try {
    const path = join(dir,'test.sqlite');
    const {store,users,act,ticket,id,client,l1,l2,ruby,admin,setTime} = setup(path);
    act(l1,'assess'); act(l1,'forward'); act(l2,'assess'); act(l2,'respond','Please test');
    setTime(ticket().due); assert.throws(()=>act(client,'reply','Late'),/stale/); store.expire();
    assert.equal(ticket().state,'ClosedStale'); assert.throws(()=>act(admin,'reopen'));
    act(ruby,'reopen'); assert.equal(ticket().state,'L2Assessment'); store.db.close();
    const restored = new Tickets(path,users);
    assert.equal(restored.get(client,id).state,'L2Assessment');
    assert.equal(restored.db.prepare("SELECT count(*) AS n FROM history WHERE state='ClosedStale'").get().n,1);
    restored.db.close();
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test('version checks, tenant and owner scope, L1 closure',()=>{
  const {store,act,id,ticket,client,peer,other,admin,l1} = setup();
  assert.equal(store.list(peer).length,0); assert.equal(store.list(other).length,0);
  assert.throws(()=>store.get(other,id)); assert.throws(()=>store.get(peer,id));
  assert.equal(store.get(admin,id).owner,client.id);
  act(l1,'assess'); assert.throws(()=>store.change(l1,id,1,'respond','retry'),/Refresh/);
  act(l1,'respond','Try it'); assert.throws(()=>act(admin,'satisfied'));
  act(client,'satisfied'); assert.equal(ticket().state,'ClosedSatisfied');
});

test('notification delivery retries with stable ID, respects channel and opt-out',async t=>{
  const {store,act,l1,client} = setup();
  assert.equal(store.db.prepare('SELECT recipient FROM alert').get().recipient,l1.id);
  const calls=[];
  const relay=createServer(async(req,res)=>{
    let raw=''; for await(const chunk of req) raw+=chunk;
    calls.push({key:req.headers['idempotency-key'],...JSON.parse(raw)});
    res.writeHead(calls.length===1?503:202).end();
  });
  await new Promise(resolve=>relay.listen(0,'127.0.0.1',resolve)); t.after(()=>relay.close());
  const url='http://127.0.0.1:'+relay.address().port;
  store.setPreference(client,'sms','+1 (202) 555-0199'); act(l1,'assess');
  await deliver(store,url,'test');
  store.db.exec('UPDATE delivery SET retryAfter=0');
  await deliver(store,url,'test');
  assert.equal(calls[0].key,calls[1].key); assert.equal(calls[1].to,'+12025550199');
  store.setPreference(client,'email','new@example.test'); act(l1,'respond','Try it');
  await deliver(store,url,'test'); assert.equal(calls[2].to,'new@example.test');
  store.setPreference(client,'off'); act(client,'satisfied');
  await deliver(store,url,'test'); assert.equal(calls.length,3);
});

test('portal authenticates, enforces scope, accepts preferences and ticket actions',async t=>{
  const {store,id,client,l1,peer} = setup();
  const app=portal(store); await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve)); t.after(()=>app.close());
  const base='http://127.0.0.1:'+app.address().port;
  const headers=u=>({Authorization:'Basic '+Buffer.from(u.login+':test').toString('base64'),Origin:base});
  assert.equal((await fetch(base)).status,401);
  assert.equal((await fetch(base+'/ticket/'+id,{headers:headers(peer)})).status,404);
  const post=(u,path,body)=>fetch(base+path,{method:'POST',headers:headers(u),body,redirect:'manual'});
  for (const invalid of ['channel=sms','channel=sms&sms=bad','channel=email&email=bad'])
    assert.equal((await post(client,'/preferences',invalid)).status,400);
  assert.equal((await post(client,'/preferences','channel=sms&sms=%2B12025550199')).status,303);
  const settings = await (await fetch(base,{headers:headers(client)})).text();
  assert.match(settings,/name="sms"[^>]+value="\+12025550199"/);
  assert.equal((await post(client,'/preferences','channel=email&email=owner%40example.test')).status,303);
  assert.equal(store.preference(client),'email');
  assert.equal((await post(l1,'/ticket/'+id,'version=1&action=assess')).status,303);
  const html=await (await fetch(base+'/ticket/'+id,{headers:headers(client)})).text();
  assert.match(html,/L1 assessment/); assert.match(html,/Ticket history/);
});

test('existing and new tickets show stable numbers and the current workflow holder',()=>{
  const dir = mkdtempSync(join(tmpdir(),'ruby-number-'));
  try {
    const path = join(dir,'test.sqlite');
    const {store,users,id,client,l1} = setup(path);
    store.change(l1,id,1,'assess');
    store.change(l1,id,2,'respond','Please retry');
    // Recreate the pre-numbering schema with a ticket already waiting on its client.
    store.db.exec('DROP VIEW numbered_ticket; DROP TABLE ticket_number');
    store.db.close();
    const upgraded = new Tickets(path,users);
    for (const html of [overview(upgraded,l1), detail(upgraded,client,id)]) {
      assert.match(html,/CS-000001/);
      assert.match(html,/Currently with: Client \(user0\)/);
    }
    upgraded.change(client,id,3,'reply','Still fails');
    assert.match(detail(upgraded,l1,id),/Currently with: L1 support queue/);
    upgraded.change(l1,id,4,'forward');
    assert.match(detail(upgraded,l1,id),/Currently with: L2 support queue/);
    const next = upgraded.initiate('A',client.id,'Another ticket');
    assert.match(detail(upgraded,client,next),/CS-000002/);
    assert.match(detail(upgraded,client,id),/CS-000001/);
    upgraded.db.close();
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('client creates a numbered ticket from the menu and checks its queued SMS',async t=>{
  const {store,client,l1,peer} = setup();
  const app=portal(store);
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  t.after(()=>app.close());
  const base='http://127.0.0.1:'+app.address().port;
  const request=(user,path,body)=>fetch(base+path,{headers:{
    Authorization:'Basic '+Buffer.from(user.login+':test').toString('base64'),Origin:base},
    method:body?'POST':'GET',body,redirect:'manual'});
  await request(client,'/preferences','channel=sms&sms=%2B12025550199');
  assert.match(await (await request(client,'/')).text(),/href="\/tickets\/new"/);
  const form=await (await request(client,'/tickets/new')).text();
  const requestId=form.match(/name="requestId" value="([^"]+)"/)[1];
  const body=new URLSearchParams({requestId,subject:'SMS test',description:'Check the queue',owner:peer.id,tenant:'B'});
  assert.equal((await request(l1,'/tickets/new',body)).status,403);
  const created=await request(client,'/tickets/new',body);
  assert.equal(created.status,303);
  assert.equal((await request(client,'/tickets/new',body)).status,303);
  const path=created.headers.get('location');
  const html=await (await request(client,path)).text();
  assert.match(html,/CS-000002 · SMS test/);
  assert.match(html,/Check the queue/);
  assert.match(html,/SMS queued · New · L1 queue/);
  assert.equal((await request(peer,path)).status,404);
  assert.equal(store.list(l1).length,2);
  assert.equal((await request(l1,path,'version=1&action=assess')).status,303);
  assert.match(await (await request(client,path)).text(),/SMS queued · L1 assessment/);
});

test('browser signs out of L1, ignores cached Basic credentials and assesses as L2',async t=>{
  const {store,act,id,l1,l2} = setup();
  act(l1,'assess'); act(l1,'forward');
  const app=portal(store);
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve)); t.after(()=>app.close());
  const base='http://127.0.0.1:'+app.address().port;
  const request=(path,cookie='',body)=>fetch(base+path,{method:body===undefined?'GET':'POST',
    headers:{Accept:'text/html',Cookie:cookie,Origin:base,Authorization:'Basic '+Buffer.from(l1.login+':test').toString('base64')},
    body,redirect:'manual'});
  const login=async user=>{
    const res=await request('/login','',new URLSearchParams({login:user.login,token:'test'}));
    assert.equal(res.status,303);
    return res.headers.get('set-cookie').split(';')[0];
  };
  const first=await login(l1);
  assert.match(await (await request('/',first)).text(),/Sign out \/ switch user/);
  assert.equal((await request('/logout',first,'')).status,303);
  assert.equal((await request('/',first)).headers.get('location'),'/login');
  assert.equal((await request('/login','','login=unknown&token=bad')).status,401);
  const second=await login(l2);
  const path='/ticket/'+id;
  assert.match(await (await request(path,second)).text(),/Begin assessment/);
  assert.equal((await request(path,second,'version=3&action=assess')).status,303);
  assert.equal(store.get(l2,id).state,'L2Assessment');
});

test('query, report and onboarding permissions across organizations and domains',async t=>{
  // Organization accounts can have identical local user IDs.
  const users=['Alpha','Beta','Gamma'].flatMap(tenant =>
    ['Client','ClientAdmin','L1','L2','RubyAdmin'].map(role=>({
      id:role,tenant,login:tenant+role,role,status:'ACTIVE',queueContact:role==='L1',
      domain:tenant==='Gamma'?'BAS/EM':'Athena',tokenHash:createHash('sha256').update('test').digest('hex')
    })));
  const store=new Tickets(':memory:',users,()=>new Date('2028-01-31T12:00:00Z'));
  const ids=Object.fromEntries(['Alpha','Beta','Gamma'].map(tenant=>[tenant,
    store.initiate(tenant,'Client',tenant+' equipment',undefined,'Sterilizer stopped','Equipment and device data')]));
  store.initiate('Alpha','ClientAdmin','Admin ticket');
  store.change(users[2],ids.Alpha,1,'assess','Found unusual calibration');
  const app=portal(store);
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  t.after(()=>{app.close();store.db.close();});
  const base='http://127.0.0.1:'+app.address().port;
  const request=(role,path,body)=>fetch(base+path,{headers:{Authorization:'Basic '+Buffer.from('Alpha'+role+':test').toString('base64'),Origin:base},
    method:body?'POST':'GET',body,redirect:'manual'});
  const html=async(role,path)=>{const res=await request(role,path);assert.equal(res.status,200);return res.text();};
  const all=await html('Client','/search');
  assert.match(all,/Beta equipment/);assert.doesNotMatch(all,/Gamma equipment/);
  assert.match(await html('Client','/search?q=CALIBRATION'),/Alpha equipment/);
  assert.match(await html('Client','/search?q=CS-000002'),/Beta equipment/);
  assert.doesNotMatch(await html('Client','/search?scope=mine'),/Beta equipment|Admin ticket/);
  assert.match(await html('Client','/search?scope=organization'),/Admin ticket/);
  assert.match(await html('Client','/search/'+ids.Beta),/Sterilizer stopped/);
  assert.equal((await request('Client','/search/'+ids.Gamma)).status,404);
  const limits=new URLSearchParams({Client:'mine',ClientAdmin:'organization',L1:'all',L2:'all',RubyAdmin:'all'});
  assert.equal((await request('Client','/visibility',limits)).status,403);
  assert.equal((await request('ClientAdmin','/visibility',limits)).status,303);
  assert.doesNotMatch(await html('Client','/search?scope=all'),/Beta equipment|Admin ticket/);
  assert.equal((await request('Client','/search/'+ids.Beta)).status,404);
  const beta=await fetch(base+'/search/'+ids.Alpha,{headers:{Authorization:'Basic '+Buffer.from('BetaClient:test').toString('base64')}});
  assert.equal(beta.status,404);
  for (const role of ['L1','L2','RubyAdmin']) {
    const report=await html(role,'/reports?org=Gamma&issuer=Client&type=Equipment+and+device+data&from=2028-01-31&to=2028-01-31');
    assert.match(report,/Gamma equipment/);assert.doesNotMatch(report,/Alpha equipment|Beta equipment/);
    assert.match(await html(role,'/reports/'+ids.Gamma),/Sterilizer stopped/);
    assert.equal((await request(role,'/search/'+ids.Gamma)).status,404);
    assert.match(await html(role,'/reports?from=2028-02-01'),/0 tickets/);
  }
  assert.match(await html('ClientAdmin','/reports'),/Admin ticket/);
  assert.doesNotMatch(await html('Client','/reports'),/Admin ticket|Gamma equipment/);
  assert.equal((await request('ClientAdmin','/reports/'+ids.Beta)).status,404);
  assert.match(await html('Client','/reports?org=Gamma'),/0 tickets/);
});

test('direct SMS and email: status, receipt, retry, isolation of demo backlog and opt-out',async()=>{
  const {providers,processProvider}=await import('./providers.js');
  const {store,client,l1,act}=setup();
  store.setPreference(client,'sms','+12025550199');
  act(l1,'assess');
  store.providers=providers({TWILIO_ACCOUNT_SID:'AC'+'a'.repeat(32),TWILIO_AUTH_TOKEN:'test',
    TWILIO_FROM:'+12025550100',RESEND_API_KEY:'test',RESEND_FROM:'ruby@example.test'});
  act(l1,'respond','Please retry');
  const calls=[];
  const reply=data=>Response.json(data);
  let limited=true;
  const transport=async(url,init)=>{
    calls.push({url,init});
    if (url.includes('twilio') && init.method==='POST') {
      assert.equal(init.body.get('To'),'+12025550199');
      assert.match(init.body.get('Body'),/CS-000001/);
      if (limited) {limited=false;return new Response('',{status:429});}
      return reply({sid:'SM123',status:'queued'});
    }
    if (url.includes('twilio')) return reply({status:'delivered'});
    if (init.method==='POST') {
      assert.equal(JSON.parse(init.body).to[0],'tester@example.test');
      assert.ok(init.headers['Idempotency-Key']);
      return reply({id:'email1'});
    }
    return reply({last_event:'delivered'});
  };
  const run=async channel=>processProvider(store,channel,store.providers[channel],transport);
  const due=()=>store.db.exec('UPDATE delivery SET retryAfter=0');
  const state=provider=>store.db.prepare('SELECT outcome FROM delivery WHERE provider=? ORDER BY rowid DESC').get(provider)?.outcome;
  await run('sms'); assert.equal(state('Twilio'),'retrying');
  due();await run('sms'); assert.equal(state('Twilio'),'accepted');
  due();await run('sms'); await run('sms'); assert.equal(state('Twilio'),'delivered');
  assert.equal(calls.length,3);
  store.setPreference(client,'email','tester@example.test');act(client,'reply','Still failing');
  await run('email');assert.equal(state('Resend'),'accepted');
  due();await run('email');assert.equal(state('Resend'),'delivered');
  act(l1,'respond','Try again'); store.setPreference(client,'off');
  act(client,'satisfied'); await run('email');assert.equal(calls.length,5);
  assert.equal(state('Resend'),'canceled');
});

test('ambiguous direct SMS submission is not repeated',async()=>{
  const {providers,processProvider}=await import('./providers.js');
  const {store,client,l1,act}=setup();
  store.providers=providers({TWILIO_ACCOUNT_SID:'AC'+'b'.repeat(32),TWILIO_AUTH_TOKEN:'test',TWILIO_FROM:'+12025550100'});
  store.setPreference(client,'sms','+12025550199'); act(l1,'assess');
  let attempts=0;
  const run=()=>processProvider(store,'sms',store.providers.sms,async()=>{attempts++;throw Error('Connection lost');});
  await run(); await run();
  assert.equal(attempts,1);
  assert.equal(store.db.prepare('SELECT outcome FROM delivery').get().outcome,'unconfirmed');
});
