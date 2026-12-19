import {test} from "node:test";
import assert from "node:assert/strict";
import {CustomerDirectory} from "../src/accounts.ts";
import {DirectoryService,type VerifiedContext} from "../src/service.ts";
const user:VerifiedContext={tenantId:"a",actorId:"u1",kind:"user",permissions:["crm.accounts.read","crm.accounts.create"]};
const event={eventId:"e1",version:1,accountId:"org",profile:{tenantId:"a",profileId:"p1",displayName:"Test",email:"test@example.invalid",approved:true}};
test("service derives tenant from context and denies missing permission",async()=>{const repo=new CustomerDirectory();const service=new DirectoryService(repo);await service.createAccount(user,{id:"org",name:"Test",industry:"Energy"});assert.equal((await service.search({...user,tenantId:"b"})).total,0);await assert.rejects(service.contacts(user,"org"),/Forbidden/);});
test("only authorized service identities may consume onboarding",async()=>{const repo=new CustomerDirectory();const service=new DirectoryService(repo);await service.createAccount(user,{id:"org",name:"Test",industry:"Energy"});const ctx:VerifiedContext={...user,permissions:["crm.onboarding.consume"]};await assert.rejects(service.consume(ctx,event,"c1"),/Forbidden/);await assert.rejects(service.consume({...ctx,kind:"service",tenantId:"b"},event,"c1"),/Forbidden/);assert.equal((await service.consume({...ctx,kind:"service"},event,"c1")).id,"c1");});
