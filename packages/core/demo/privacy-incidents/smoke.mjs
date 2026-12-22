import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
const port=43218,base='http://127.0.0.1:'+port;
const child=spawn(process.execPath,['--experimental-transform-types',new URL('server.mjs',import.meta.url).pathname],{env:{...process.env,PORT:String(port)},stdio:['ignore','pipe','inherit']});
try {
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Demo startup timeout')),5000);child.stdout.once('data',()=>{clearTimeout(timer);resolve()});child.once('exit',()=>reject(Error('Demo exited')))});
 const html=await(await fetch(base)).text();const token=html.match(/name="demo-token" content="([a-f0-9]+)"/)[1];assert.ok(token);assert.equal((await fetch(base+'/api/incidents')).status,403);
 const headers={'x-demo-token':token,'x-demo-role':'investigator','content-type':'application/json',origin:base};
 let r=await fetch(base+'/api/incidents',{headers});assert.equal(r.status,200);const rows=await r.json();assert.equal(rows.length,7);
 let analytics=await fetch(base+'/api/analytics',{headers});assert.equal(analytics.status,200);const overview=await analytics.json();assert.equal(overview.totals.incidents,7);assert.equal(overview.totals.confirmedBreaches,4);assert.equal(overview.totals.closed,1);assert.equal(overview.byDeadline.OVERDUE,2);
 const queue=await(await fetch(base+'/api/work-queue?limit=2',{headers})).json();assert.equal(queue.items.length,2);assert.equal(queue.items[0].causes[0],'OVERDUE');
 const register=await(await fetch(base+'/api/breach-register?limit=2',{headers})).json();assert.equal(register.total,4);assert.equal(register.nextOffset,2);assert.equal((await fetch(base+'/api/analytics')).status,403);
 r=await fetch(base+'/api/incidents/'+rows[0].id+'/transition',{method:'POST',headers,body:JSON.stringify({version:1,next:'TRIAGE',reason:'Synthetic triage'})});assert.equal(r.status,200);assert.equal((await r.json()).stage,'TRIAGE');
 r=await fetch(base+'/api/incidents/'+rows[0].id+'/transition',{method:'POST',headers:{...headers,origin:'https://external.example'},body:JSON.stringify({version:2,next:'CONTAINMENT',reason:'Denied'})});assert.equal(r.status,403);
 let version=2;const assignment={version,ownerId:'demo-officer',investigatorIds:['demo-investigator'],reason:'Synthetic allocation'};
 r=await fetch(base+'/api/incidents/'+rows[0].id+'/assign',{method:'POST',headers,body:JSON.stringify(assignment)});assert.equal(r.status,403);
 r=await fetch(base+'/api/incidents/'+rows[0].id+'/assign',{method:'POST',headers:{...headers,'x-demo-role':'officer'},body:JSON.stringify(assignment)});assert.equal(r.status,200);const assigned=await r.json();assert.equal(assigned.ownerId,'10000000-0000-4000-8000-000000000003');assert.equal(assigned.assignmentHistory.length,1);
 const root=base+'/api/incidents/'+rows[0].id;
 r=await fetch(root+'/ai-request',{method:'POST',headers,body:JSON.stringify({version:assigned.version,purpose:'INTAKE',eventType:'MISDIRECTED_DISCLOSURE',dataTypes:['HEALTH']})});assert.equal(r.status,200);const updated=await r.json();assert.equal(updated.aiRecommendations,undefined);assert.equal(updated.severity,assigned.severity);
 const history=await(await fetch(root+'/ai-history',{headers})).json();assert.equal(history.items.length,1);assert.equal(history.items[0].recommendation.providerId,'synthetic-demo');const review={version:updated.version,recommendationId:history.items[0].recommendation.id,decision:'ACCEPTED',reason:'Synthetic review'};
 r=await fetch(root+'/ai-review',{method:'POST',headers,body:JSON.stringify(review)});assert.equal(r.status,403);
 r=await fetch(root+'/ai-review',{method:'POST',headers:{...headers,'x-demo-role':'officer'},body:JSON.stringify(review)});assert.equal(r.status,200);
 assert.equal((await(await fetch(root+'/ai-history',{headers})).json()).items[0].review.decision,'ACCEPTED');
 const simulate=async source=>await(await fetch(base+'/api/simulate-detection',{method:'POST',headers,body:JSON.stringify({source})})).json();
 const detection=await simulate('EMAIL_SECURITY');assert.equal(detection.outcome,'CREATED');assert.equal((await simulate('EMAIL_SECURITY')).outcome,'DUPLICATE');const related=await simulate('DLP');assert.equal(related.incidentId,detection.incidentId);assert.equal(related.outcome,'CORRELATED');
 const droot=base+'/api/incidents/'+detection.incidentId;const dh=await(await fetch(droot+'/detection-history',{headers})).json();assert.equal(dh.items.length,2);
 r=await fetch(droot+'/detection-review',{method:'POST',headers:{...headers,'x-demo-role':'officer'},body:JSON.stringify({version:dh.version,eventDigest:dh.items[0].receipt.eventDigest,decision:'RELEVANT',reason:'Synthetic review'})});assert.equal(r.status,200);
 console.log('HTTP smoke: HTML, token gate, register, analytics, queue, breach register, transition, assignment authorization, cross-origin denial, synthetic assistant, independent review, detection deduplication and correlation PASS')
} finally {child.kill()}
