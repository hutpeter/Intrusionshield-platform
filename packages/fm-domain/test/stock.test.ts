import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {Facilities,FMError,type Context} from '../src/fm.ts';
const c=(role:Context['role'],actorId=role.toLowerCase(),tenantId='a',sites:Context['sites']='*'):Context=>({role,actorId,tenantId,sites});
const admin=c('ADMIN'),sup=c('SUPERVISOR'),dispatch=c('DISPATCHER'),tech=c('TECHNICIAN','tech'),other=c('TECHNICIAN','other'),requester=c('REQUESTER');
const fails=(f:()=>any,code:string)=>assert.throws(f,e=>e instanceof FMError&&e.code===code);
function fixture(path=':memory:'){
 const clock=()=>new Date('2026-12-26T15:00:00Z'),auth=(tenant:string,site:string,actor:string)=>tenant==='a'&&['tech','other'].includes(actor);
 const db=new Facilities(path,clock,auth);
 const site=db.addLocation(admin,{kind:'SITE',name:'Main',code:'MAIN',timezone:'America/Toronto'});
 const site2=db.addLocation(admin,{kind:'SITE',name:'Other',code:'OTHER',timezone:'America/Toronto'});
 const request=db.submit(requester,{location:site.id,description:'Replace a filter'});
 const w=db.assign(dispatch,request.id,request.version,{assignee:'tech',priority:'P2'});
 const part=db.registerPart(sup,{site:site.id,sku:'a-123',name:'Filter',unit:'each',reorderLevel:3});
 const remote=db.registerPart(sup,{site:site2.id,sku:'A-123',name:'Filter',unit:'each',reorderLevel:1});
 return {db,site,site2,w,part,remote,clock,auth};
}
test('site-scoped register, canonical SKU, receipt, low stock and audit',()=>{
 const {db,site,site2,part,remote}=fixture();
 assert.equal(part.sku,'A-123');assert.equal(part.on_hand,0);
 fails(()=>db.registerPart(sup,{site:site.id,sku:'a-123',name:'Duplicate',unit:'each',reorderLevel:3}),'CONFLICT');
 fails(()=>db.registerPart(tech,{site:site.id,sku:'a-124',name:'Filter',unit:'each',reorderLevel:0}),'DENIED');
 fails(()=>db.receiveStock(tech,part.id,part.version,{quantity:1,reason:'test'}),'DENIED');
 fails(()=>db.receiveStock(c('SUPERVISOR','s','a',[site2.id]),part.id,part.version,{quantity:1,reason:'test'}),'NOT_FOUND');
 fails(()=>db.receiveStock(c('SUPERVISOR','s','b'),part.id,part.version,{quantity:1,reason:'test'}),'NOT_FOUND');
 fails(()=>db.receiveStock(sup,part.id,part.version,{quantity:1.5,reason:'test'}),'VALIDATION');
 const r=db.receiveStock(sup,part.id,part.version,{quantity:3,reason:'Receipt RC-01'});
 assert.equal(r.part.on_hand,3);assert.equal(db.stock(sup).find(x=>x.id===part.id)?.low,true);
 fails(()=>db.receiveStock(sup,part.id,part.version,{quantity:2,reason:'Stale'}),'CONFLICT');
 assert.equal(db.stockHistory(sup).length,1);assert.equal(db.stock(c('SUPERVISOR','s','a',[site2.id]))[0].id,remote.id);
 assert.equal(db.stockHistory(c('SUPERVISOR','s','a',[site2.id])).length,0);assert.equal(db.stock(c('SUPERVISOR','s','b')).length,0);
 fails(()=>db.stock(requester),'DENIED');fails(()=>db.stockHistory(tech),'DENIED');db.close();
});
test('issue and partial return require active assigned work, scope, stock and original issue',()=>{
 const {db,w,part,remote}=fixture();
 let p=db.receiveStock(sup,part.id,part.version,{quantity:5,reason:'RC-01'}).part;
 db.receiveStock(sup,remote.id,remote.version,{quantity:5,reason:'RC-02'});
 const give=(w:any,q:number,partOverride=p)=>({part:partOverride.id,partVersion:partOverride.version,quantity:q,reason:'Replace filter'});
 fails(()=>db.issueStock(tech,w.id,w.version,give(w,1)),'TRANSITION');
 let active=db.transition(tech,w.id,w.version,'START','Begin');
 fails(()=>db.issueStock(other,w.id,active.version,give(active,1)),'NOT_FOUND');
 fails(()=>db.issueStock(sup,w.id,active.version,give(active,1)),'DENIED');
 fails(()=>db.issueStock(tech,w.id,active.version,give(active,6)),'CONFLICT');
 fails(()=>db.issueStock(tech,w.id,active.version,give(active,1,remote)),'NOT_FOUND');
 fails(()=>db.issueStock(tech,w.id,active.version,{...give(active,1),partVersion:1}),'CONFLICT');
 assert.equal(db.workMaterials(sup,w.id).length,0);assert.equal(db.stockHistory(sup).length,2);
 const issued=db.issueStock(tech,w.id,active.version,give(active,4));p=issued.part;active=issued.work;assert.equal(p.on_hand,1);
 fails(()=>db.issueStock(tech,w.id,1,give(active,1)),'CONFLICT');
 const ret=(q:number,issue=issued.id)=>({issue,partVersion:p.version,quantity:q,reason:'Unused'});
 fails(()=>db.returnStock(tech,w.id,active.version,ret(5)),'CONFLICT');
 fails(()=>db.returnStock(tech,w.id,active.version,ret(1,remote.id)),'NOT_FOUND');
 const r=db.returnStock(tech,w.id,active.version,ret(2));p=r.part;active=r.work;assert.equal(p.on_hand,3);
 assert.equal(db.workMaterials(sup,w.id)[0].returnable,2);
 fails(()=>db.returnStock(tech,w.id,active.version,ret(3)),'CONFLICT');
 const r2=db.returnStock(tech,w.id,active.version,ret(2));p=r2.part;active=r2.work;assert.equal(p.on_hand,5);
 fails(()=>db.returnStock(tech,w.id,active.version,ret(1)),'CONFLICT');
 assert.equal(db.stockHistory(sup).length,5);assert.equal(db.workMaterials(sup,w.id).length,3);
 assert.equal(db.costs(sup,w.id).length,0); // counts are not financial cost entries
 active=db.transition(tech,w.id,active.version,'COMPLETE','Done');active=db.transition(sup,w.id,active.version,'CLOSE','Verified');
 fails(()=>db.issueStock(tech,w.id,active.version,give(active,1)),'TRANSITION');
 assert.equal(db.workMaterials(sup,w.id).length,3);db.close();
});
test('stock movements and balances persist; competing stale connections cannot over-issue; ledger immutable',()=>{
 const dir=mkdtempSync(join(tmpdir(),'fm-stock-'));try{
 const path=join(dir,'fms.sqlite'),f=fixture(path),{db,w,part}=f;
 const p=db.receiveStock(sup,part.id,part.version,{quantity:3,reason:'Receipt'}).part;
 const a=db.transition(tech,w.id,w.version,'START','Active'),second=new Facilities(path,f.clock,f.auth);
 const issued=db.issueStock(tech,w.id,a.version,{part:p.id,partVersion:p.version,quantity:2,reason:'Issue'});
 fails(()=>second.issueStock(tech,w.id,a.version,{part:p.id,partVersion:p.version,quantity:2,reason:'Stale attempt'}),'CONFLICT');
 fails(()=>second.issueStock(tech,w.id,issued.work.version,{part:p.id,partVersion:issued.part.version,quantity:2,reason:'Beyond balance'}),'CONFLICT');
 assert.equal(second.stock(sup).find(x=>x.id===part.id)?.on_hand,1);
 const raw=new DatabaseSync(path);assert.throws(()=>raw.exec("UPDATE stock_movements SET quantity=9"),/immutable/);assert.throws(()=>raw.exec("DELETE FROM stock_movements"),/immutable/);raw.close();
 second.close();db.close();const reopened=new Facilities(path,f.clock,f.auth);assert.equal(reopened.stock(sup).find(x=>x.id===part.id)?.on_hand,1);assert.equal(reopened.workMaterials(sup,w.id).length,1);reopened.close();
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test('reassign work with version, reason and directory check, preserve deadlines/material history; revoke old owner',()=>{
 const {db,w,part}=fixture();
 fails(()=>db.reassign(tech,w.id,w.version,{assignee:'other',reason:'Handoff'}),'DENIED');
 fails(()=>db.reassign(dispatch,w.id,w.version,{assignee:'outsider',reason:'Handoff'}),'DENIED');
 fails(()=>db.reassign(dispatch,w.id,w.version,{assignee:'tech',reason:'Handoff'}),'VALIDATION');
 const active=db.transition(tech,w.id,w.version,'START','Begin');
 fails(()=>db.reassign(dispatch,w.id,active.version,{assignee:'other',reason:'Handoff'}),'TRANSITION');
 const p=db.receiveStock(sup,part.id,part.version,{quantity:4,reason:'Receipt'}).part;
 const issue=db.issueStock(tech,w.id,active.version,{part:p.id,partVersion:p.version,quantity:2,reason:'Material'});
 const held=db.transition(tech,w.id,issue.work.version,'HOLD','Shift ended');
 fails(()=>db.reassign(dispatch,w.id,active.version,{assignee:'other',reason:'Stale'}),'CONFLICT');
 const handoff=db.reassign(dispatch,w.id,held.version,{assignee:'other',reason:'Second shift'});
 assert.equal(handoff.due,w.due);assert.equal(handoff.status,'ON_HOLD');
 fails(()=>db.work(tech,w.id),'NOT_FOUND');fails(()=>db.workMaterials(tech,w.id),'NOT_FOUND');
 assert.equal(db.workMaterials(other,w.id).length,1);assert.ok(db.audit(sup,w.id).some(x=>x.action==='WORK_REASSIGNED'));
 const resumed=db.transition(other,w.id,handoff.version,'RESUME','Received handoff');
 const returned=db.returnStock(other,w.id,resumed.version,{issue:issue.id,partVersion:issue.part.version,quantity:1,reason:'Unused'});
 assert.equal(returned.part.on_hand,3);db.close();
});
