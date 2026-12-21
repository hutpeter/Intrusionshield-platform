import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
const port=43218,base='http://127.0.0.1:'+port;
const child=spawn(process.execPath,['--experimental-transform-types',new URL('server.mjs',import.meta.url).pathname],{env:{...process.env,PORT:String(port)},stdio:['ignore','pipe','inherit']});
try {
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Demo startup timeout')),5000);child.stdout.once('data',()=>{clearTimeout(timer);resolve()});child.once('exit',()=>reject(Error('Demo exited')))});
 const html=await(await fetch(base)).text();const token=html.match(/name="demo-token" content="([a-f0-9]+)"/)[1];assert.ok(token);assert.equal((await fetch(base+'/api/incidents')).status,403);
 const headers={'x-demo-token':token,'x-demo-role':'investigator','content-type':'application/json',origin:base};
 let r=await fetch(base+'/api/incidents',{headers});assert.equal(r.status,200);const rows=await r.json();assert.equal(rows.length,3);
 r=await fetch(base+'/api/incidents/'+rows[0].id+'/transition',{method:'POST',headers,body:JSON.stringify({version:1,next:'TRIAGE',reason:'Synthetic triage'})});assert.equal(r.status,200);assert.equal((await r.json()).stage,'TRIAGE');
 r=await fetch(base+'/api/incidents/'+rows[0].id+'/transition',{method:'POST',headers:{...headers,origin:'https://external.example'},body:JSON.stringify({version:2,next:'CONTAINMENT',reason:'Denied'})});assert.equal(r.status,403);
 let version=2;const assignment={version,ownerId:'demo-officer',investigatorIds:['demo-investigator'],reason:'Synthetic allocation'};
 r=await fetch(base+'/api/incidents/'+rows[0].id+'/assign',{method:'POST',headers,body:JSON.stringify(assignment)});assert.equal(r.status,403);
 r=await fetch(base+'/api/incidents/'+rows[0].id+'/assign',{method:'POST',headers:{...headers,'x-demo-role':'officer'},body:JSON.stringify(assignment)});assert.equal(r.status,200);const assigned=await r.json();assert.equal(assigned.ownerId,'demo-officer');assert.equal(assigned.assignmentHistory.length,1);
 console.log('HTTP smoke: HTML, token gate, register, transition, assignment authorization, cross-origin denial PASS')
} finally {child.kill()}
