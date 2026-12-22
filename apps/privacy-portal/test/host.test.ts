import {test} from 'node:test';
import assert from 'node:assert/strict';
import {authenticatedSession,type WorkspaceIdentity} from '../src/host.ts';
const tenantId='10000000-0000-4000-8000-000000000001',identityId='20000000-0000-4000-8000-000000000001';
const profile={tenantId,identityId,tenantLabel:'Test tenant',identityLabel:'Test identity',permissions:['privacy:read']};
test('workspace profile derives permissions from authenticated server, never browser roles',async()=>{
 const controller=new AbortController();let calls=0;
 const host:WorkspaceIdentity={getAccessToken:async()=>'test-token',subscribe:()=>()=>{},signOut:()=>{}};
 const session=await authenticatedSession(host,controller.signal,async(path,opts)=>{calls++;assert.equal(path,'/api/v1/privacy/workspace/session');assert.equal((opts!.headers as Record<string,string>).Authorization,'Bearer test-token');assert.equal(opts!.cache,'no-store');return Response.json(profile)});
 assert.deepEqual(session.permissions,['privacy:read']);assert.equal(await session.getAccessToken(),'test-token');assert.equal(calls,1);
 controller.abort();assert.equal(await session.getAccessToken(),null);
});
test('a silently switched token cannot send a request under an earlier tenant or identity',async()=>{
 let token='first';const host={getAccessToken:async()=>token,subscribe:()=>()=>{},signOut:()=>{}};
 const session=await authenticatedSession(host,new AbortController().signal,async(_p,opts)=>Response.json({...profile,tenantId:(opts!.headers as Record<string,string>).Authorization==='Bearer first'?tenantId:identityId}));
 token='other';assert.equal(await session.getAccessToken(),null);
});
test('failed workspace authentication exposes no grant or private server body',async()=>{
 const host={getAccessToken:async()=>'test',subscribe:()=>()=>{},signOut:()=>{}};
 for(const status of [401,403,503])await assert.rejects(authenticatedSession(host,new AbortController().signal,async()=>new Response('private details',{status})),e=>e instanceof Error&&!e.message.includes('private details'));
});
