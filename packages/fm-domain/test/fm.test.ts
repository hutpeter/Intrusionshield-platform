import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Facilities,FMError,type Context } from '../src/fm.ts';
const fixed=()=>new Date('2026-12-26T15:00:00.000Z');
function context(actorId:string,role:Context['role'],tenantId='a',sites:Context['sites']='*'):Context{return {actorId,role,tenantId,sites}}
const admin=context('admin','ADMIN'),dispatcher=context('dispatch','DISPATCHER'),tech=context('tech','TECHNICIAN'),supervisor=context('supervisor','SUPERVISOR'),requester=context('requester','REQUESTER'),auditor=context('audit','AUDITOR');
const due='2026-12-27T15:00:00.000Z';
const directory=(tenant:string,_site:string,actor:string)=>tenant==='a'&&actor==='tech';
function seed(db=new Facilities(':memory:',fixed,directory)){
 const site=db.addLocation(admin,{kind:'SITE',code:'CAMPUS',name:'Demo campus',timezone:'America/Toronto'});
 const building=db.addLocation(admin,{kind:'BUILDING',parent:site.id,code:'B1',name:'Building 1'});
 const floor=db.addLocation(admin,{kind:'FLOOR',parent:building.id,code:'F1',name:'Level 1'});
 const room=db.addLocation(admin,{kind:'SPACE',parent:floor.id,code:'101',name:'Room 101'});
 const asset=db.addAsset(admin,{location:room.id,tag:'AHU-01',name:'Air handler',category:'HVAC',condition:3});
 return {db,site,building,floor,room,asset};
}
const fails=(fn:()=>any,code:string)=>assert.throws(fn,(e)=>e instanceof FMError&&e.code===code);
function order(f:ReturnType<typeof seed>){const r=f.db.submit(requester,{location:f.room.id,asset:f.asset.id,description:'No airflow'});const w=f.db.assign(dispatcher,r.id,r.version,{assignee:tech.actorId,priority:'P2',due});return {r,w}}
test('hierarchy, tag, validation, role restrictions',()=>{
 const {db,site,room,asset}=seed();
 assert.equal(db.assetByTag(admin,'AHU-01').id,asset.id);
 fails(()=>db.addLocation(admin,{kind:'SPACE',parent:site.id,code:'X',name:'wrong'}),'VALIDATION');
 fails(()=>db.addAsset(admin,{location:room.id,tag:'AHU-01',name:'Duplicate',category:'HVAC'}),'CONFLICT');
 fails(()=>db.addAsset(requester,{location:room.id,tag:'X',name:'No',category:'HVAC'}),'DENIED');
 fails(()=>db.addLocation(admin,{kind:'SITE',code:'S2',name:'Bad',timezone:'wrong'}),'VALIDATION');db.close();
});
test('tenant and site isolation including tag namespace and audit',()=>{
 const f=seed();const b=context('admin','ADMIN','b');
 fails(()=>f.db.assetByTag(b,'AHU-01'),'NOT_FOUND');
 const other=f.db.addLocation(b,{kind:'SITE',code:'CAMPUS',name:'Other',timezone:'UTC'});
 f.db.addAsset(b,{location:other.id,tag:'AHU-01',name:'Other asset',category:'Electrical'});
 assert.equal(f.db.assetByTag(b,'AHU-01').name,'Other asset');
 fails(()=>f.db.submit(b,{location:f.room.id,description:'Foreign'}),'NOT_FOUND');
 fails(()=>f.db.assetByTag(context('limited','SUPERVISOR','a',['elsewhere']),'AHU-01'),'NOT_FOUND');
 assert.deepEqual(f.db.audit(b,f.asset.id),[]);f.db.close();
});
test('request triage and request tracking scoped to requester',()=>{
 const f=seed();const {r,w}=order(f);
 assert.equal(f.db.requesterStatus(requester,r.id).work?.id,w.id);
 fails(()=>f.db.requesterStatus(context('other','REQUESTER'),r.id),'NOT_FOUND');
 fails(()=>f.db.assign(dispatcher,r.id,r.version,{assignee:tech.actorId,priority:'P2',due}),'CONFLICT');
 fails(()=>f.db.assign(dispatcher,r.id,2,{assignee:tech.actorId,priority:'P2',due}),'TRANSITION');
 assert.equal(f.db.summary(supervisor).open,1);f.db.close();
});
test('request rejection reason and status',()=>{
 const f=seed();const r=f.db.submit(requester,{location:f.room.id,description:'Duplicate report'});
 fails(()=>f.db.reject(dispatcher,r.id,1,''),'VALIDATION');
 assert.equal(f.db.reject(dispatcher,r.id,1,'Already reported').status,'REJECTED');
 assert.equal(f.db.requesterStatus(requester,r.id).work,null);f.db.close();
});
test('assignment status controls, hold, completion, review, reopening and immutable timeline',()=>{
 const f=seed();const {r,w}=order(f);
 fails(()=>f.db.transition(tech,w.id,1,'COMPLETE','skipping start'),'TRANSITION');
 fails(()=>f.db.transition(context('other','TECHNICIAN'),w.id,1,'START','unauthorized'),'NOT_FOUND');
 let x=f.db.transition(tech,w.id,1,'START','diagnosing');
 x=f.db.transition(tech,w.id,x.version,'HOLD','Await safe access');
 x=f.db.transition(tech,w.id,x.version,'RESUME','Access available');
 x=f.db.transition(tech,w.id,x.version,'COMPLETE','Filter replaced');
 fails(()=>f.db.transition(tech,w.id,x.version,'CLOSE','self review'),'DENIED');
 fails(()=>f.db.transition(context('tech','SUPERVISOR'),w.id,x.version,'CLOSE','same actor'),'DENIED');
 x=f.db.transition(supervisor,w.id,x.version,'CLOSE','Verified');
 assert.equal(f.db.requesterStatus(requester,r.id).work?.status,'CLOSED');
 assert.equal(f.db.summary(supervisor).closed,1);
 x=f.db.transition(supervisor,w.id,x.version,'REOPEN','Issue recurred');
 assert.equal(x.status,'ASSIGNED');assert.equal(x.closed_at,null);assert.equal(x.completed_by,null);
 assert.equal(f.db.audit(auditor,w.id).length,7);f.db.close();
});
test('stale versions and failed transitions do not mutate records or audit',()=>{
 const f=seed();const {w}=order(f);const x=f.db.transition(tech,w.id,1,'START','Started');
 fails(()=>f.db.transition(tech,w.id,1,'HOLD','Stale'),'CONFLICT');
 fails(()=>f.db.transition(tech,w.id,x.version,'HOLD',''),'VALIDATION');
 assert.equal(f.db.work(supervisor,w.id).status,'IN_PROGRESS');assert.equal(f.db.audit(auditor,w.id).length,2);
 f.db.close();
});
test('asset must match location; invalid due and priority rejected atomically',()=>{
 const f=seed();
 fails(()=>f.db.submit(requester,{location:f.floor.id,asset:f.asset.id,description:'Wrong room'}),'VALIDATION');
 const r=f.db.submit(requester,{location:f.room.id,description:'Issue'});
 fails(()=>f.db.assign(dispatcher,r.id,1,{assignee:tech.actorId,priority:'P2',due:'bad'}),'VALIDATION');
 assert.equal(f.db.request(requester,r.id).status,'SUBMITTED');fails(()=>f.db.assign(dispatcher,r.id,1,{assignee:'unknown',priority:'P2',due}),'DENIED');
 assert.equal(f.db.summary(supervisor).total,0);f.db.close();
});
test('durable reopen, scoped summary and audit protection',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'fm-'));const path=join(dir,'fm.sqlite');
 try{const f=seed(new Facilities(path,fixed,directory));const {w}=order(f);f.db.close();
 const db=new Facilities(path,()=>new Date('2026-12-28T15:00:00Z'));assert.equal(db.work(supervisor,w.id).status,'ASSIGNED');
 assert.equal(db.summary(supervisor).overdue,1);assert.equal(db.summary(context('limited','AUDITOR','a',['unrelated'])).total,0);
 db.close();
 const {DatabaseSync}=await import('node:sqlite');const raw=new DatabaseSync(path);
 assert.throws(()=>raw.exec("DELETE FROM audit"),/immutable/);assert.throws(()=>raw.exec("UPDATE audit SET action='PATCH'"),/immutable/);raw.close();
 }finally{rmSync(dir,{recursive:true,force:true})}
});

test('assignee authorizer fails closed when no directory is configured',()=>{
 const f=seed(new Facilities(':memory:',fixed));const r=f.db.submit(requester,{location:f.room.id,description:'Issue'});
 fails(()=>f.db.assign(dispatcher,r.id,1,{assignee:tech.actorId,priority:'P2',due}),'DENIED');
 assert.equal(f.db.request(requester,r.id).status,'SUBMITTED');f.db.close();
});
