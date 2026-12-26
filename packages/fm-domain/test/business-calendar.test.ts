import test from 'node:test';
import assert from 'node:assert/strict';
import {businessDeadline,calendarInput,type BusinessCalendar} from '../src/business-calendar.ts';
import {Facilities,FMError,type Context} from '../src/fm.ts';
import {FmsAccessBoundary,type FmsHostAccess} from '../src/platform-access.ts';
const week:BusinessCalendar={weekdays:[1,2,3,4,5],opens:'09:00',closes:'17:00',holidays:[]};
const fails=(f:()=>unknown,code:string)=>assert.throws(f,e=>e instanceof FMError&&e.code===code);
test('business calendar weekend, excluded local dates, seconds, exact boundary and invalid definition',()=>{
 const rules={...week,holidays:['2026-12-28']};
 assert.equal(businessDeadline('2026-12-25T21:30:00.000Z',90,'America/Toronto',rules),'2026-12-29T15:00:00.000Z');
 assert.equal(businessDeadline('2026-12-25T21:30:30.000Z',30,'America/Toronto',rules),'2026-12-29T14:00:30.000Z');
 assert.equal(businessDeadline('2026-12-25T21:30:00.000Z',30,'America/Toronto',rules),'2026-12-25T22:00:00.000Z');
 assert.equal(businessDeadline('2026-12-25T22:00:00.000Z',60,'America/Toronto',rules),'2026-12-29T15:00:00.000Z');
 assert.equal(businessDeadline('2026-12-26T00:00:00.000Z',60,'Asia/Kathmandu',{weekdays:[6],opens:'06:00',closes:'07:00',holidays:[]}),'2026-12-26T01:15:00.000Z');
 fails(()=>calendarInput({...week,weekdays:[1,1]}),'VALIDATION');fails(()=>calendarInput({...week,closes:'08:00'}),'VALIDATION');fails(()=>calendarInput({...week,holidays:['2026-02-30']}),'VALIDATION');
});
test('DST spring gap, fall fold and non-hour daylight transition count actual working elapsed minutes',()=>{
 const sunday={weekdays:[0],opens:'01:00',closes:'04:00',holidays:[]};
 assert.equal(businessDeadline('2026-03-08T06:00:00.000Z',120,'America/Toronto',sunday),'2026-03-08T08:00:00.000Z');
 // The 02 hour does not exist in spring. A 90-minute SLA in a 01:30–03:30 window needs the next Sunday.
 assert.equal(businessDeadline('2026-03-08T06:30:00.000Z',90,'America/Toronto',{...sunday,opens:'01:30',closes:'03:30'}),'2026-03-15T06:00:00.000Z');
 // During fall, a narrow window 01:15–01:45 occurs twice; off-window time between repetitions does not count.
 assert.equal(businessDeadline('2026-11-01T05:15:00.000Z',45,'America/Toronto',{...sunday,opens:'01:15',closes:'01:45'}),'2026-11-01T06:30:00.000Z');
 // Lord Howe advances by 30 minutes in October.
 assert.equal(businessDeadline('2026-10-03T15:00:00.000Z',60,'Australia/Lord_Howe',{...sunday,opens:'01:30',closes:'03:00'}),'2026-10-03T16:00:00.000Z');
});
test('calendar optimized calculation agrees with independent minute walk across offset transitions',()=>{
 const cases=[
  ['2026-03-08T05:55:00Z','America/Toronto',100,{weekdays:[0,1],opens:'01:10',closes:'03:20',holidays:[]}],
  ['2026-11-01T05:00:00Z','America/Toronto',70,{weekdays:[0],opens:'01:15',closes:'01:45',holidays:[]}],
  ['2026-10-03T14:00:00Z','Australia/Lord_Howe',155,{weekdays:[0,1],opens:'01:00',closes:'04:00',holidays:[]}],
  ['2026-12-25T21:55:00Z','America/Toronto',95,{...week,holidays:['2026-12-28']}],
 ] as const;
 function walk(start:string,zone:string,minutes:number,rules:BusinessCalendar){
  const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  let t=Date.parse(start),remaining=minutes;
  for(let i=0;i<20000;i++,t+=60000){
   const p=Object.fromEntries(fmt.formatToParts(new Date(t)).map(x=>[x.type,x.value])),d=p.year+'-'+p.month+'-'+p.day,hm=p.hour+':'+p.minute;
   if(rules.weekdays.includes(new Date(d+'T00:00:00Z').getUTCDay())&&!rules.holidays.includes(d)&&hm>=rules.opens&&hm<rules.closes&&--remaining===0)return new Date(t+60000).toISOString();
  }throw Error('Oracle horizon exceeded');
 }
 for(const [start,zone,n,r] of cases)assert.equal(businessDeadline(start,n,zone,r),walk(start,zone,n,r));
});
const C=(role:Context['role'],actorId=role.toLowerCase(),tenantId='t',sites:Context['sites']='*'):Context=>({role,actorId,tenantId,sites});
const sup=C('SUPERVISOR'),admin=C('ADMIN'),dispatch=C('DISPATCHER'),tech=C('TECHNICIAN','t1'),auditor=C('AUDITOR');
function fixture(){
 let now=new Date('2026-12-25T21:30:00Z');const db=new Facilities(':memory:',()=>now,(_t,_s,a)=>a==='t1');
 const site=db.addLocation(admin,{kind:'SITE',code:'ON',name:'Ontario',timezone:'America/Toronto'}),remote=db.addLocation(admin,{kind:'SITE',code:'OT',name:'Other',timezone:'UTC'});
 const submit=()=>db.submit(dispatch,{location:site.id,description:'Repair'});
 const assign=()=>{const r=submit();return db.assign(dispatch,r.id,r.version,{assignee:'t1',priority:'P2'})};
 return {db,site,remote,assign,date:(s:string)=>{now=new Date(s)}};
}
test('calendar version pinning for reactive assignment and elapsed fallback, scoped policy validation',()=>{
 const {db,site,remote,assign}=fixture();
 const v1=db.setBusinessCalendar(sup,site.id,0,{...week,holidays:['2026-12-28'],reason:'Initial calendar'});
 db.setSla(sup,{site:site.id,priority:'P2',responseMinutes:30,resolutionMinutes:90,calendarVersion:v1.version});
 let w1=assign();assert.equal(w1.due,'2026-12-29T15:00:00.000Z');
 const v2=db.setBusinessCalendar(sup,site.id,1,{...week,reason:'Holiday removed'});
 fails(()=>db.setBusinessCalendar(sup,site.id,1,{...week,reason:'Stale'}),'CONFLICT');
 fails(()=>db.setBusinessCalendar(tech,site.id,2,{...week,reason:'Denied'}),'DENIED');
 fails(()=>db.setSla(sup,{site:remote.id,priority:'P2',responseMinutes:30,resolutionMinutes:90,calendarVersion:1}),'NOT_FOUND');
 assert.equal(assign().due,w1.due);
 db.setSla(sup,{site:site.id,priority:'P2',responseMinutes:30,resolutionMinutes:90,calendarVersion:v2.version});
 const w2=assign();assert.equal(w2.due,'2026-12-28T15:00:00.000Z');
 db.setSla(sup,{site:site.id,priority:'P2',responseMinutes:30,resolutionMinutes:90});const w3=assign();assert.equal(w3.due,'2026-12-25T23:00:00.000Z');
 const list=db.orders(sup);assert.equal(list.find(w=>w.id===w1.id)?.sla.calendar_version,1);assert.equal(list.find(w=>w.id===w2.id)?.sla.calendar_version,2);assert.equal(list.find(w=>w.id===w3.id)?.sla.calendar_version,null);
 assert.equal(db.businessCalendars(C('AUDITOR','a','t',[remote.id])).length,0);assert.equal(db.businessCalendars(C('AUDITOR','a','x')).length,0);db.close();
});
test('contractor policy, local expiry, revocation, renewal and business contract deadline snapshot',()=>{
 const {db,site,assign,date}=fixture();
 const v=db.registerVendor(sup,{site:site.id,code:'C',name:'Contractor',contact:'Synthetic',kind:'CONTRACTOR'});
 const cal=db.setBusinessCalendar(sup,site.id,0,{...week,holidays:['2026-12-28'],reason:'Contract calendar'});
 const x=db.addContract(sup,{vendor:v.id,reference:'X',title:'Service',scope:'Maintenance',starts:'2026-12-01',ends:'2027-01-31',responseMinutes:30,resolutionMinutes:90,calendarVersion:cal.version});
 const w=assign();
 db.setVendorCompliance(sup,v.id,0,{insurance:true,certification:true,reason:'Both required'});
 fails(()=>db.setVendorCompliance(sup,v.id,0,{insurance:false,certification:false,reason:'Stale'}),'CONFLICT');
 fails(()=>db.referContractor(dispatch,w.id,w.version,{contract:x.id,reason:'Missing evidence'}),'DENIED');
 const ins=db.recordCredential(sup,v.id,{kind:'INSURANCE',reference:'I-1',issuer:'Insurer',starts:'2026-12-01',ends:'2026-12-25'});
 const cert=db.recordCredential(sup,v.id,{kind:'CERTIFICATION',reference:'C-1',issuer:'Issuer',starts:'2026-12-01',ends:'2027-01-31'});
 assert.equal(db.vendors(auditor)[0].compliance.status,'COMPLIANT');
 fails(()=>db.recordCredential(sup,v.id,{kind:'CERTIFICATION',reference:'c-1',issuer:'Same',starts:'2026-12-01',ends:'2027-01-31'}),'CONFLICT');
 const e=db.referContractor(dispatch,w.id,w.version,{contract:x.id,reason:'Ready'});
 assert.equal(e.response_due,'2026-12-25T22:00:00.000Z');assert.equal(e.resolution_due,'2026-12-29T15:00:00.000Z');
 const audit=db.audit(sup,w.id).find(a=>a.action==='CONTRACTOR_REFERRED');assert.ok(audit);assert.match(audit.details,new RegExp(ins.id));assert.match(audit.details,new RegExp(cert.id));
 date('2026-12-26T04:59:00Z');assert.equal(db.vendors(sup)[0].compliance.status,'COMPLIANT');
 date('2026-12-26T05:00:00Z');assert.equal(db.vendors(sup)[0].compliance.status,'BLOCKED');assert.deepEqual(db.vendors(sup)[0].compliance.missing,['INSURANCE']);
 const w2=assign();fails(()=>db.referContractor(dispatch,w2.id,w2.version,{contract:x.id,reason:'Expired'}),'DENIED');
 db.recordCredential(sup,v.id,{kind:'INSURANCE',reference:'I-2',issuer:'Insurer',starts:'2026-12-26',ends:'2027-12-31'});
 db.revokeCredential(sup,v.id,{credential:cert.id,reason:'Revoked'});assert.deepEqual(db.vendors(sup)[0].compliance.missing,['CERTIFICATION']);
 fails(()=>db.revokeCredential(sup,v.id,{credential:cert.id,reason:'Repeat'}),'CONFLICT');
 fails(()=>db.recordCredential(C('SUPERVISOR','other','else'),v.id,{kind:'CERTIFICATION',reference:'C-2',issuer:'X',starts:'2026-12-26',ends:'2027-01-01'}),'NOT_FOUND');
 fails(()=>db.recordCredential(dispatch,v.id,{kind:'CERTIFICATION',reference:'C-2',issuer:'X',starts:'2026-12-26',ends:'2027-01-01'}),'DENIED');
 db.recordCredential(sup,v.id,{kind:'CERTIFICATION',reference:'C-2',issuer:'Issuer',starts:'2026-12-26',ends:'2027-01-01'});assert.equal(db.vendors(sup)[0].compliance.status,'COMPLIANT');
 db.referContractor(dispatch,w2.id,w2.version,{contract:x.id,reason:'Renewal confirmed'});
 assert.equal(db.engagements(sup).find(r=>r.id===e.id)?.resolution_due,e.resolution_due);db.close();
});
test('host identity and entitlement boundary is fail closed, scopes trusted site and rejects stale/unlicensed membership',async()=>{
 const membership={identityId:'identity-x',tenantId:'tenant-x',active:true};
 let enabled=true,permitted=true,active=true,who='identity-x',sites:readonly string[]|'*'=['s1','s2'],throws=false;
 const host:FmsHostAccess={verifySession:async token=>token==='verified'?{...membership,identityId:who,active}:null,entitled:async(tenant,cap)=>{assert.equal(tenant,'tenant-x');assert.equal(cap,'test.fms');if(throws)throw Error('down');return enabled},authorize:async(_m,r,a,s)=>{assert.equal(r,'work');assert.equal(a,'view');return {allowed:permitted,role:'TECHNICIAN',sites}}};
 const g=new FmsAccessBoundary(host,'test.fms'),req={resource:'work',action:'view',siteId:'s1'};
 const c=await g.context('verified',{...req,tenantId:'spoof',role:'ADMIN'} as any);assert.deepEqual(c,{tenantId:'tenant-x',actorId:'identity-x',role:'TECHNICIAN',sites:['s1']});
 assert.ok(Object.isFrozen(c));assert.ok(Object.isFrozen(c.sites));
 const deny=async(token='verified',r=req)=>assert.rejects(()=>g.context(token,r),e=>e instanceof FMError&&e.code==='DENIED');
 await deny('invalid');await deny('verified',{...req,siteId:'s3'});enabled=false;await deny();enabled=true;permitted=false;await deny();permitted=true;active=false;await deny();active=true;who=' ';await deny();who='identity-x';throws=true;await deny();throws=false;
 sites='*';assert.deepEqual((await g.context('verified',req)).sites,['s1']);assert.equal((await g.context('verified',{...req,siteId:null})).sites,'*');
});
