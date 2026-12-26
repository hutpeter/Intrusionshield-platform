import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
test('HTTP vertical slice: served UI, seed, proposal, review, trusted output and host/origin gates',async()=>{
  const reservation=createServer();reservation.listen(0,'127.0.0.1');await once(reservation,'listening');const addr=reservation.address();assert.ok(addr&&typeof addr==='object');const port=addr.port;await new Promise<void>(r=>reservation.close(()=>r()));
  const child=spawn(process.execPath,[fileURLToPath(new URL('../demo/server.ts',import.meta.url))],{env:{...process.env,EDMQ_PORT:String(port),EDMQ_DB:':memory:'},stdio:['ignore','pipe','pipe']});
  const base='http://127.0.0.1:'+port;
  const request=async(path:string,data?:unknown)=>{const r=await fetch(base+path,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});assert.ok(r.ok,await r.clone().text());return r.json();};
  try{
    let ready=false;for(let i=0;i<60;i++){try{const r=await fetch(base+'/health');if(r.ok){ready=true;break;}}catch{} await new Promise(r=>setTimeout(r,50));}assert.ok(ready,'server did not start');
    const html=await (await fetch(base+'/')).text();assert.match(html,/Ruby \| Energy Data Quality/);assert.match(html,/VEE review/);
    for(const p of ['/app.js','/style.css'])assert.equal((await fetch(base+p)).status,200);
    const s=await request('/api/overview');assert.equal(s.trusted,66);
    const issue=s.issues.find((i:any)=>i.rule==='MISSING');
    const r=await request('/api/propose',{pointId:issue.pointId,timestamp:issue.timestamp,reason:'HTTP test'});
    assert.equal(r.status,'PENDING');const a=await request('/api/decide',{id:r.id,approve:true,reason:'Checked'});assert.equal(a.status,'APPROVED');
    assert.equal((await request('/api/trusted')).length,67);
    assert.ok((await request('/api/audit')).some((x:any)=>x.action==='REVISION_APPROVED'));
    const profiles=await request('/api/sources');assert.equal(profiles[0].id,'DEMO-CSV');
    const csv='event_id,tag,timestamp,received_at,value,unit\nhttp-backfill,TOR-MTR-014,2026-12-25T10:30:00.000Z,2026-12-25T10:31:00.000Z,42,kWh';
    const preview=await request('/api/import-preview',{profileId:profiles[0].id,csv});assert.equal(preview.inserted,1);
    assert.equal((await request('/api/imports')).length,0);
    const receipt=await request('/api/import-commit',{...preview,csv});assert.equal(receipt.inserted,1);
    assert.equal((await request('/api/import-evidence?id='+receipt.id)).csv,csv);
    const policy=await request('/api/policies',{expectedVersion:0,policy:{scope:'tenant',target:'*',lateMinutes:60,spikeDelta:1,flatlineIntervals:null}});
    assert.equal(policy.version,1);assert.equal((await request('/api/effective-policy?point=OTT-MTR-001')).lateMinutes,60);
    assert.equal((await request('/api/policies')).length,1);
    const cross=await fetch(base+'/api/ingest',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://example.com'},body:'{}'});assert.equal(cross.status,403);
    const malformed=await fetch(base+'/api/ingest',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"readings":[null]}' });assert.equal(malformed.status,400);
    assert.equal((await fetch(base+'/api/nonexistent')).status,404);
  }finally{child.kill('SIGTERM');await once(child,'exit');}
});
