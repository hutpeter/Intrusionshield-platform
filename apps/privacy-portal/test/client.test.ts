import {test} from 'node:test';import assert from 'node:assert/strict';import {createClient,ApiError,privacyBase,securityBase} from '../src/client.ts';
const session={identityLabel:'Test',tenantLabel:'Test tenant',permissions:[],getAccessToken:async()=> 'synthetic-token',signOut:()=>{}};
const id='10000000-0000-4000-8000-000000000001';
test('read requests use verified session token, no-store and only same-origin API routes',async()=>{
 let options:RequestInit|undefined;const client=createClient(session,async(path,opts)=>{assert.equal(path,privacyBase+'/analytics');options=opts;return Response.json({total:1})});assert.deepEqual(await client.get(privacyBase+'/analytics'),{total:1});assert.equal(options?.cache,'no-store');assert.equal((options!.headers as Record<string,string>).Authorization,'Bearer synthetic-token');assert.equal(options?.redirect,'error');
 await assert.rejects(client.get('https://outside.test/api/v1/privacy/incidents'));await assert.rejects(client.get(privacyBase+'/../../authentication/users'));
});
test('mutation sends exact JSON and optimistic If-Match; conflict not retried',async()=>{
 let calls=0;const client=createClient(session,async(path,opts)=>{calls++;assert.equal(path,privacyBase+'/'+id+'/classify');assert.equal((opts!.headers as Record<string,string>)['If-Match'],'"4"');assert.deepEqual(JSON.parse(String(opts!.body)),{breach:'CONFIRMED',persons:null,dataCategories:[],systems:[]});return new Response('{}',{status:412})});
 await assert.rejects(client.caseCommand(id,4,'classify',{breach:'CONFIRMED',persons:null,dataCategories:[],systems:[]}),e=>e instanceof ApiError&&e.status===412);assert.equal(calls,1);
});
test('missing session prevents a request; server errors do not expose response body',async()=>{
 const absent=createClient({...session,getAccessToken:async()=>null},async()=>{throw Error('should not request')});await assert.rejects(absent.get(securityBase+'/alerts'),{status:401});
 const denied=createClient(session,async()=>new Response('private case data',{status:403}));await assert.rejects(denied.get(securityBase+'/alerts'),e=>e instanceof ApiError&&!e.message.includes('private'));
});
