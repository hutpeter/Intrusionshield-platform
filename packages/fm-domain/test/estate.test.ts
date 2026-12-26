import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Facilities,FMError,type Context} from '../src/fm.ts';
import {validateEstate,readEstateSnapshot,type LocationRow,type AssetRow} from '../src/estate-snapshot.ts';
import {SqlEstateRepository,importEstate,type EstateProvider,type Parameter} from '../src/estate-sql.ts';
import {FmsAccessBoundary} from '../src/platform-access.ts';
import {rubyHost,type RubyHostDependencies} from '../src/ruby-host.ts';
import {createEstateHandler} from '../src/estate-http.ts';
import {reconcileMaximo,type MaximoMapping} from '../src/maximo-preview.ts';
const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const T='source',TARGET='tenant-A',OTHER='tenant-B',SITE=id(1),SITE2=id(2),ROOM=id(13),ASSET=id(21);
const C:Context={tenantId:TARGET,actorId:'operator',role:'ADMIN',sites:[SITE]};
const loc=(n:number,site:string,parent:string|null,kind:LocationRow['kind'],code:string):LocationRow=>({tenant:T,id:id(n),site,parent,kind,code,name:code,timezone:kind==='SITE'?'UTC':null});
const locations=[loc(1,SITE,null,'SITE','SITE'),loc(2,SITE2,null,'SITE','SITE2'),loc(11,SITE,SITE,'BUILDING','B'),loc(12,SITE,id(11),'FLOOR','F'),loc(13,SITE,id(12),'SPACE','R')];
const asset=(n:number,site:string,location:string,tag:string):AssetRow=>({tenant:T,id:id(n),site,location,tag,name:'Pump',category:'Mechanical',status:'ACTIVE',manufacturer:'M',model:null,serial:'s',condition:3,version:2});
const assets=[asset(21,SITE,ROOM,'P-1'),asset(22,SITE,ROOM,'P-2'),asset(23,SITE2,SITE2,'P-3')];
const snap=()=>validateEstate(T,locations,assets);
const err=(code:string)=>(e:unknown)=>e instanceof FMError&&e.code===code;

type Receipt={sourceTenant:string;digest:string;locationCount:number;assetCount:number;actor:string;tenant:string};
type State={locations:LocationRow[];assets:AssetRow[];receipts:Receipt[]};
function simulatedProvider(){
 let state:State={locations:[],assets:[],receipts:[]};
 const calls:{sql:string;p:Record<string,any>}[]=[];
 let connect=0,disconnect=0,rollback=0,commits=0,active=0,maxActive=0;
 let failReceipt=false,wrongRead=false,failLock=false,leak=false,commitUnknown=false;
 // Test double only; serial transaction scheduling models the import lock. It does
 // not execute T-SQL or prove SQL Server constraint/locking semantics.
 let queue=Promise.resolve();
 const factory=():EstateProvider=>{
  let working:State|null=null,release:(()=>void)|null=null;
  const view=()=>working??state;
  const log=(sql:string,p:Parameter[]=[])=>(calls.push({sql,p:Object.fromEntries(p.map(x=>[x.name,x.value]))}),calls.at(-1)!.p);
  return {
   async connect(){connect++;active++;maxActive=Math.max(maxActive,active)},
   async disconnect(){disconnect++;active--},
   async beginTransaction(){const prior=queue;queue=new Promise<void>(r=>release=r);await prior;working=structuredClone(state)},
   async commitTransaction(){assert.ok(working);state=working;working=null;commits++;release!();release=null;if(commitUnknown)throw Error('lost commit reply')},
   async rollbackTransaction(){rollback++;working=null;release?.();release=null},
   async query<U>(sql:string,p?:Parameter[]){
    const v=log(sql,p),db=view();let rows:any[];
    if(sql.includes('sp_getapplock')){assert.ok(working);assert.match(v.resource,/^Ruby\.FMS\.EstateImport:[0-9a-f]{64}$/);rows=[{result:failLock?-1:0}]}
    else if(sql.includes('COUNT_BIG')){assert.ok(working);rows=[{n:db.locations.filter(x=>x.tenant===v.tenant).length+db.assets.filter(x=>x.tenant===v.tenant).length}]}
    else if(sql.includes('FROM FMS.EstateImport')){rows=db.receipts.filter(x=>x.tenant===v.tenant)}
    else{
     assert.match(sql,/WHERE TenantId=@tenant/);
     const a=sql.includes('FROM FMS.EstateLocation')?db.locations:db.assets;
     rows=a.filter(x=>x.tenant===v.tenant);
     if(sql.includes('SiteId=CONVERT')){
      assert.match(sql,/SiteId=CONVERT\(uniqueidentifier,@site\).*Id>CONVERT\(uniqueidentifier,@after\).*ORDER BY Id/);
      rows=rows.filter(x=>x.site===v.site&&(!v.after||x.id>v.after)).sort((a,b)=>a.id.localeCompare(b.id)).slice(0,v.take);
      if(leak&&rows.length)rows=[{...rows[0],tenant:OTHER}];
     }else if(wrongRead&&rows.length)rows=[{...rows[0],name:'wrong'},...rows.slice(1)];
    }
    return {rows:structuredClone(rows) as U[],rowCount:rows.length};
   },
   async execute(sql,p){assert.ok(working);const v=log(sql,p);
    if(sql.includes('INSERT FMS.EstateLocation')){working.locations.push(v as LocationRow);return 1}
    if(sql.includes('INSERT FMS.EstateAsset')){working.assets.push(v as AssetRow);return 1}
    if(sql.includes('INSERT FMS.EstateImport')){if(failReceipt)throw Error('injected receipt write failure');working.receipts.push(v as Receipt);return 1}
    throw Error('Unexpected SQL '+sql);
   }
  };
 };
 return {factory,calls,get state(){return structuredClone(state)},get stats(){return {connect,disconnect,rollback,commits,maxActive}},failReceipt:(x:boolean)=>failReceipt=x,wrongRead:(x:boolean)=>wrongRead=x,failLock:(x:boolean)=>failLock=x,leak:(x:boolean)=>leak=x,commitUnknown:(x:boolean)=>commitUnknown=x};
}
test('read-only SQLite snapshot selects one tenant, preserves hierarchy, asset version and digest, rejects modified and missing data',()=>{
 const dir=mkdtempSync(join(tmpdir(),'fm18-')),path=join(dir,'fm.sqlite');
 try{
  const db=new Facilities(path),src={...C,tenantId:T,sites:'*'} as Context;
  const s=db.addLocation(src,{kind:'SITE',code:'S',name:'Test',timezone:'America/Toronto'});
  const a=db.addAsset(src,{location:s.id,tag:'P-1',name:'Pump',category:'M',condition:3});
  db.updateAsset(src,a.id,1,{name:'Renamed',category:'M',condition:4,status:'OUT_OF_SERVICE',reason:'Test'});
  db.addLocation({...src,tenantId:OTHER},{kind:'SITE',code:'S',name:'Other',timezone:'UTC'});db.close();
  const ss=readEstateSnapshot(path,T);assert.equal(ss.locations.length,1);assert.equal(ss.assets.length,1);assert.equal(ss.assets[0].id,a.id);assert.equal(ss.assets[0].name,'Renamed');assert.equal(ss.assets[0].version,2);
  assert.equal(readEstateSnapshot(path,T).digest,ss.digest);
  assert.throws(()=>readEstateSnapshot(path,'missing'),err('VALIDATION'));
  assert.throws(()=>readEstateSnapshot(join(dir,'absent.sqlite'),T));
  assert.throws(()=>validateEstate(T,[...locations,{...locations[0],tenant:OTHER}],assets),err('VALIDATION'));
  assert.throws(()=>validateEstate(T,locations,[{...assets[0],site:SITE2}]),err('VALIDATION'));
  assert.throws(()=>validateEstate(T,locations.map(x=>x.id===ROOM?{...x,parent:SITE2}:x),assets),err('VALIDATION'));
  assert.throws(()=>validateEstate(T,locations,[...assets,{...assets[0],id:id(100)}]),err('VALIDATION'));
  assert.equal(validateEstate(T,[...locations].reverse(),[...assets].reverse()).digest,snap().digest);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test('estate import checks digest, imports exactly once, preserves IDs and versions, replays only exact snapshot',async()=>{
 const db=simulatedProvider(),s=snap();
 await assert.rejects(importEstate(db.factory,TARGET,'admin',s,'wrong'),err('CONFLICT'));
 assert.equal(db.stats.connect,0);
 const first=await importEstate(db.factory,TARGET,'admin',s,s.digest);assert.equal(first.status,'IMPORTED');
 assert.equal(db.state.locations.length,5);assert.equal(db.state.assets.length,3);assert.ok(db.state.assets.every(a=>a.tenant===TARGET));
 assert.deepEqual(db.state.assets.map(({tenant,...row})=>row),s.assets.map(({tenant,...row})=>row));
 assert.equal(db.state.receipts[0].actor,'admin');
 assert.equal((await importEstate(db.factory,TARGET,'second',s,s.digest)).status,'ALREADY_IMPORTED');
 assert.equal(db.state.receipts.length,1);assert.equal(db.state.receipts[0].actor,'admin');
 const changed=validateEstate(T,locations,assets.map(a=>({...a,name:'changed'})));
 await assert.rejects(importEstate(db.factory,TARGET,'admin',changed,changed.digest),err('CONFLICT'));
 await importEstate(db.factory,OTHER,'admin',s,s.digest);assert.equal(db.state.assets.length,6);
 assert.equal(db.stats.connect,db.stats.disconnect);
});
test('receipt failure and mismatched readback roll back; lock denial writes nothing; retry succeeds',async()=>{
 const db=simulatedProvider(),s=snap();
 db.failReceipt(true);await assert.rejects(importEstate(db.factory,TARGET,'admin',s,s.digest),/receipt write failure/);
 assert.deepEqual(db.state,{locations:[],assets:[],receipts:[]});
 db.failReceipt(false);db.wrongRead(true);await assert.rejects(importEstate(db.factory,TARGET,'admin',s,s.digest),err('ERROR'));assert.equal(db.state.assets.length,0);
 db.wrongRead(false);db.failLock(true);await assert.rejects(importEstate(db.factory,TARGET,'admin',s,s.digest),err('CONFLICT'));assert.equal(db.state.locations.length,0);
 db.failLock(false);await importEstate(db.factory,TARGET,'admin',s,s.digest);assert.equal(db.state.receipts.length,1);assert.equal(db.stats.rollback,3);
});
test('concurrent simulated imports reconcile same receipt and independent provider; unknown commit outcome can be reconciled',async()=>{
 const db=simulatedProvider(),s=snap();
 const r=await Promise.all([importEstate(db.factory,TARGET,'a',s,s.digest),importEstate(db.factory,TARGET,'b',s,s.digest)]);
 assert.deepEqual(r.map(x=>x.status).sort(),['ALREADY_IMPORTED','IMPORTED']);
 assert.equal(db.state.receipts.length,1);assert.equal(db.stats.maxActive,2);
 db.commitUnknown(true);await assert.rejects(importEstate(db.factory,OTHER,'a',s,s.digest),/Commit outcome unknown/);db.commitUnknown(false);
 assert.equal((await importEstate(db.factory,OTHER,'a',s,s.digest)).status,'ALREADY_IMPORTED');
 const p=db.factory(),repo=new SqlEstateRepository(()=>p);
 await repo.assets(C,SITE);await assert.rejects(repo.assets(C,SITE),err('ERROR'));
});
test('SQL repository parameterized page filters, direct site denial, cursor validation, backend leak rejection',async()=>{
 const db=simulatedProvider(),s=snap();await importEstate(db.factory,TARGET,'a',s,s.digest);await importEstate(db.factory,OTHER,'b',s,s.digest);
 const repo=new SqlEstateRepository(db.factory);
 const one=await repo.assets(C,SITE,1);assert.equal(one.items.length,1);assert.equal(one.next,ASSET);
 const two=await repo.assets(C,SITE,1,one.next);assert.equal(two.items[0].id,id(22));assert.equal(two.next,null);
 assert.equal((await repo.locations(C,SITE)).items.length,4);assert.equal((await repo.assets({...C,sites:'*'},SITE2)).items.length,1);
 assert.throws(()=>repo.assets(C,SITE2),err('DENIED'));assert.throws(()=>repo.assets(C,SITE,201),err('VALIDATION'));
 assert.throws(()=>repo.assets(C,SITE,10,"x' OR 1=1"),err('VALIDATION'));
 db.leak(true);await assert.rejects(repo.assets(C,SITE),err('ERROR'));
 assert.ok(db.calls.every(call=>!call.sql.includes(TARGET)&&!call.sql.includes(OTHER)));
});
const mapping:MaximoMapping={tenantId:TARGET,siteId:SITE,sourceId:'mx01',organization:'ORG',externalSite:'NORTH',locations:{L1:ROOM},assets:{'P-1':ASSET}};
const input=(assetNumber:string,description='Pump',locationCode='L1',site='NORTH')=>({organization:'ORG',site,assetNumber,locationCode,description,sourceVersion:'2026-12-26T00:00Z'});
test('Maximo normalized preview classifies exact matches, differences, collisions, duplicates, new and invalid without mutations',async()=>{
 const db=simulatedProvider(),s=snap();await importEstate(db.factory,TARGET,'a',s,s.digest);
 const estate=await new SqlEstateRepository(db.factory).reconciliationEstate(C,SITE),before=db.state;
 const r=reconcileMaximo(mapping,TARGET,SITE,'mx01',[input('P-1'),input('p-2'),input('NEW'),input('DUP'),input('DUP'),input('UNKNOWN','Pump','missing'),input('OTHER','Pump','L1','SOUTH'),{},input('WRONG','Pump','L1')],estate);
 assert.deepEqual(r.counts,{MATCHED:1,DIFFERENT:0,NEW_CANDIDATE:2,CONFLICT:5,INVALID:1});assert.ok(r.rows[0].sourceHash);assert.equal(r.rows[0].rubyAssetId,ASSET);
 assert.equal(reconcileMaximo(mapping,TARGET,SITE,'mx01',[input('P-1','Changed')],estate).rows[0].outcome,'DIFFERENT');
 assert.equal(reconcileMaximo({...mapping,assets:{'P-1':id(23)}},TARGET,SITE,'mx01',[input('P-1')],estate).rows[0].outcome,'CONFLICT');
 assert.throws(()=>reconcileMaximo(mapping,OTHER,SITE,'mx01',[input('P-1')],estate),err('DENIED'));
 assert.throws(()=>reconcileMaximo({...mapping,assets:{X:ASSET,Y:ASSET}},TARGET,SITE,'mx01',[input('X')],estate),err('VALIDATION'));
 assert.deepEqual(db.state,before);
});
test('Ruby host adapter checks session, entitlement, RBAC, ABAC scope and passes only trusted context',async()=>{
 const observed:any[]=[];let entitled=true,permit=true,scope=true,active=true;
 const deps:RubyHostDependencies={
  session:async t=>t==='session'?{tenantId:TARGET,identityId:'identity',active}:null,
  capability:async(t,c)=>{observed.push([t,c]);return entitled},
  authorization:{authorize:async r=>{observed.push(r);return {allowed:permit,reason:'test'}}},
  scope:async()=>({allowed:scope,role:'SUPERVISOR',sites:[SITE],roles:['fm-supervisor'],attributes:{department:'facilities',siteId:'ignored'}})
 };
 const boundary=new FmsAccessBoundary(rubyHost(deps),'registered-in-test');
 const req={resource:'fms.asset',action:'read',siteId:SITE};
 assert.deepEqual(await boundary.context('session',req),{tenantId:TARGET,actorId:'identity',role:'SUPERVISOR',sites:[SITE]});
 assert.deepEqual(observed[0],[TARGET,'registered-in-test']);assert.deepEqual(observed[1].context,{identityId:'identity',tenantId:TARGET,roles:['fm-supervisor'],attributes:{department:'facilities',siteId:SITE}});
 for(const change of [()=>entitled=false,()=>{entitled=true;permit=false},()=>{permit=true;scope=false},()=>{scope=true;active=false}]){
  change();await assert.rejects(boundary.context('session',req),err('DENIED'));
 }
 active=true;await assert.rejects(boundary.context('session',{...req,siteId:SITE2}),err('DENIED'));await assert.rejects(boundary.context('forged',req),err('DENIED'));
});
test('real loopback HTTP estate API authenticates every call, narrows site, projects requester data, and protects preview',async()=>{
 const db=simulatedProvider(),s=snap();await importEstate(db.factory,TARGET,'a',s,s.digest);
 let entitlement=true,rbac=true,abac=true,denyAsset=false;
 const access=new FmsAccessBoundary(rubyHost({
  session:async token=>['manager','requester'].includes(token)?{identityId:token,tenantId:TARGET,active:true}:null,
  capability:async()=>entitlement,authorization:{authorize:async r=>({allowed:rbac&&!(denyAsset&&r.resource==='fms.asset'),reason:'test'})},
  scope:async m=>({allowed:abac,role:m.identityId==='manager'?'SUPERVISOR':'REQUESTER',sites:[SITE],roles:[],attributes:{}})
 }),'test-registered-fms');
 const server=createServer(createEstateHandler({access,repository:new SqlEstateRepository(db.factory),mapping:async()=>mapping}));
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const url='http://127.0.0.1:'+(server.address() as {port:number}).port+'/api/fm/estate/v1/sites/';
 const get=(p:string,token='manager')=>fetch(url+p,{headers:{Authorization:'Bearer '+token,'X-Tenant-Id':OTHER,'X-Role':'ADMIN'}});
 const post=(body:unknown,token='manager')=>fetch(url+SITE+'/maximo-preview',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
 try{
  assert.equal((await fetch(url+SITE+'/assets')).status,403);
  assert.equal((await get(SITE+'/assets','forged')).status,403);assert.equal((await get(SITE2+'/assets')).status,403);
  const good=await get(SITE+'/assets?limit=1');assert.equal(good.status,200);assert.equal(good.headers.get('cache-control'),'no-store');assert.equal((await good.json()).items[0].tenant,TARGET);
  const request=await get(SITE+'/assets','requester');const data=await request.json();assert.deepEqual(Object.keys(data.items[0]).sort(),['id','location','name','site','status','tag']);
  assert.equal((await get(SITE+'/assets?tenant='+OTHER)).status,400);assert.equal((await get(SITE+'/assets?limit=1&limit=2')).status,400);
  assert.equal((await post({sourceId:'mx01',records:[input('P-1')],tenant:OTHER})).status,400);
  assert.equal((await post({sourceId:'mx01',records:[input('P-1')]},'requester')).status,403);
  assert.equal((await post({sourceId:'other',records:[input('P-1')]})).status,403);
  denyAsset=true;assert.equal((await post({sourceId:'mx01',records:[input('P-1')]})).status,403);denyAsset=false;
  const preview=await post({sourceId:'mx01',records:[input('P-1')]});assert.equal(preview.status,200);assert.equal((await preview.json()).counts.MATCHED,1);
  entitlement=false;assert.equal((await get(SITE+'/assets')).status,403);entitlement=true;rbac=false;assert.equal((await get(SITE+'/assets')).status,403);rbac=true;abac=false;assert.equal((await get(SITE+'/assets')).status,403);
  assert.equal(db.state.assets.length,3);
 }finally{server.closeAllConnections();server.close();await once(server,'close')}
});
