import {createHash} from "node:crypto";
import type {Account,AccountContact,ProfileEvent} from "./accounts.ts";
import type {DirectoryRepository,AuditActor} from "./service.ts";
type Params=Record<string,string|number|null|Buffer>;
export interface SqlSession {query<T>(sql:string,params:Params):Promise<T[]>;}
/** Driver must bind named parameters, and run the callback on one connection in a SERIALIZABLE transaction with rollback on error. */
export interface SqlDriver extends SqlSession {serializable<T>(work:(tx:SqlSession)=>Promise<T>):Promise<T>;}
type ContactRow=AccountContact & {profileVersion:number|null};
const accounts="TenantId AS tenantId, AccountId AS id, Name AS name, Industry AS industry, ParentAccountId AS parentId";
const contacts="TenantId AS tenantId, ContactId AS id, AccountId AS accountId, DisplayName AS displayName, Email AS email, SourceProfileId AS sourceProfileId, ProfileVersion AS profileVersion";
function id(v:string){if(typeof v!=="string"||!v||v!==v.trim()||v.length>128)throw new Error("Invalid identifier");return v;}
function field(v:string,max=300){if(typeof v!=="string"||!v.trim()||v.trim().length>max)throw new Error("Invalid field");return v.trim();}
function email(v:string){const s=field(v,320);if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))throw new Error("Invalid email");return s;}
function contact(r:ContactRow):AccountContact{return {tenantId:r.tenantId,id:r.id,accountId:r.accountId,displayName:r.displayName,email:r.email,...(r.sourceProfileId?{sourceProfileId:r.sourceProfileId}:{})};}
function validateActor(actor:AuditActor,kind:"user"|"service"){if(!actor||actor.kind!==kind)throw new Error("Invalid audit actor");id(actor.actorId);}
async function audit(tx:SqlSession,tenant:string,actor:AuditActor,action:string,entityType:string,entityId:string,correlationId:string|null=null){
 await tx.query("INSERT INTO CRM.AuditEvents (TenantId,ActorId,ActorKind,Action,EntityType,EntityId,CorrelationId) VALUES (@tenant,@actorId,@kind,@action,@entityType,@entityId,@correlationId)",{tenant,actorId:actor.actorId,kind:actor.kind,action,entityType,entityId,correlationId});
}
export class SqlDirectoryRepository implements DirectoryRepository {
 readonly #db:SqlDriver;
 constructor(db:SqlDriver){this.#db=db;}
 async createAccount(tenant:string,input:Omit<Account,"tenantId">,actor:AuditActor):Promise<Account>{
  validateActor(actor,"user");
  const a={tenantId:id(tenant),id:id(input.id),name:field(input.name),industry:field(input.industry),parentId:input.parentId===undefined?null:id(input.parentId)};
  await this.#db.serializable(async tx=>{await tx.query("INSERT INTO CRM.Accounts (TenantId,AccountId,Name,Industry,ParentAccountId) VALUES (@tenantId,@id,@name,@industry,@parentId)",a);await audit(tx,a.tenantId,actor,"create","account",a.id);});
  return {tenantId:a.tenantId,id:a.id,name:a.name,industry:a.industry,...(a.parentId?{parentId:a.parentId}:{})};
 }
 async updateAccount(tenant:string,accountId:string,input:{name:string;industry:string},actor:AuditActor):Promise<Account|undefined>{
  validateActor(actor,"user");const p={tenant:id(tenant),accountId:id(accountId),name:field(input.name),industry:field(input.industry)};
  return this.#db.serializable(async tx=>{
   const [old]=await tx.query<Account>("SELECT "+accounts+" FROM CRM.Accounts WITH (UPDLOCK,HOLDLOCK) WHERE TenantId=@tenant AND AccountId=@accountId",p);
   if(!old)return undefined;
   await tx.query("UPDATE CRM.Accounts SET Name=@name,Industry=@industry,UpdatedAt=SYSUTCDATETIME() WHERE TenantId=@tenant AND AccountId=@accountId",p);
   await audit(tx,tenant,actor,"update","account",accountId);
   return {tenantId:tenant,id:accountId,name:p.name,industry:p.industry,...(old.parentId?{parentId:old.parentId}:{})};
  });
 }
 async getAccount(tenant:string,accountId:string):Promise<Account|undefined>{
  const [a]=await this.#db.query<Account>("SELECT "+accounts+" FROM CRM.Accounts WHERE TenantId=@tenant AND AccountId=@accountId",{tenant:id(tenant),accountId:id(accountId)});return a;
 }
 async searchAccounts(tenant:string,query:string,offset:number,limit:number){
  if(typeof query!=="string"||query.length>300||!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>100)throw new Error("Invalid search");
  const p={tenant:id(tenant),q:query.trim(),offset,limit};
  const where=" FROM CRM.Accounts WHERE TenantId=@tenant AND (CHARINDEX(@q,Name)>0 OR CHARINDEX(@q,Industry)>0 OR @q='')";
  return this.#db.serializable(async tx=>{const [count]=await tx.query<{total:number}>("SELECT COUNT(*) AS total"+where,p);const items=await tx.query<Account>("SELECT "+accounts+where+" ORDER BY AccountId OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY",p);return {items,total:count.total};});
 }
 async listContacts(tenant:string,accountId:string){const rows=await this.#db.query<ContactRow>("SELECT "+contacts+" FROM CRM.Contacts WHERE TenantId=@tenant AND AccountId=@accountId ORDER BY ContactId",{tenant:id(tenant),accountId:id(accountId)});return rows.map(contact);}
 async createManualContact(tenant:string,input:{id:string;accountId:string;displayName:string;email:string},actor:AuditActor){
  validateActor(actor,"user");
  const c={tenantId:id(tenant),id:id(input.id),accountId:id(input.accountId),displayName:field(input.displayName),email:email(input.email)};
  await this.#db.serializable(async tx=>{await tx.query("INSERT INTO CRM.Contacts (TenantId,ContactId,AccountId,DisplayName,Email) VALUES (@tenantId,@id,@accountId,@displayName,@email)",c);await audit(tx,c.tenantId,actor,"create","contact",c.id);});return c;
 }
 async applyApprovedProfile(tenant:string,event:ProfileEvent,newId:string,actor:AuditActor):Promise<AccountContact>{
  validateActor(actor,"service");
  id(tenant);const p=event.profile;
  if(p.tenantId!==tenant||p.approved!==true||!Number.isSafeInteger(event.version)||event.version<1)throw new Error("Invalid event");
  const args={tenant,eventId:id(event.eventId),accountId:id(event.accountId),profileId:id(p.profileId),version:event.version,displayName:field(p.displayName),email:email(p.email),newId:id(newId)};
  const hash=createHash("sha256").update(JSON.stringify([tenant,args.eventId,args.accountId,args.profileId,args.version,args.displayName,args.email])).digest();
  return this.#db.serializable(async tx=>{
   const [prior]=await tx.query<{contactId:string;payloadHash:Buffer}>("SELECT ContactId AS contactId, PayloadHash AS payloadHash FROM CRM.OnboardingInbox WITH (UPDLOCK,HOLDLOCK) WHERE TenantId=@tenant AND EventId=@eventId",args);
   if(prior){if(!prior.payloadHash.equals(hash))throw new Error("Conflicting event");const [row]=await tx.query<ContactRow>("SELECT "+contacts+" FROM CRM.Contacts WHERE TenantId=@tenant AND ContactId=@contactId",{tenant,contactId:prior.contactId});if(!row)throw new Error("Missing replay contact");return contact(row);}
   const [old]=await tx.query<ContactRow>("SELECT "+contacts+" FROM CRM.Contacts WITH (UPDLOCK,HOLDLOCK) WHERE TenantId=@tenant AND SourceProfileId=@profileId",args);
   if(old&&(old.accountId!==args.accountId||BigInt(old.profileVersion??0)>=BigInt(args.version)))throw new Error("Stale version or account reassignment");
   const contactId=old?.id??args.newId;
   const values={...args,contactId};
   if(old)await tx.query("UPDATE CRM.Contacts SET DisplayName=@displayName, Email=@email, ProfileVersion=@version, UpdatedAt=SYSUTCDATETIME() WHERE TenantId=@tenant AND ContactId=@contactId",values);
   else await tx.query("INSERT INTO CRM.Contacts (TenantId,ContactId,AccountId,SourceProfileId,ProfileVersion,DisplayName,Email) VALUES (@tenant,@contactId,@accountId,@profileId,@version,@displayName,@email)",values);
   await tx.query("INSERT INTO CRM.OnboardingInbox (TenantId,EventId,PayloadHash,ContactId) VALUES (@tenant,@eventId,@hash,@contactId)",{tenant,eventId:args.eventId,hash,contactId});
   await audit(tx,tenant,actor,old?"onboarding.update":"onboarding.create","contact",contactId,args.eventId);
   return {tenantId:tenant,id:contactId,accountId:args.accountId,sourceProfileId:args.profileId,displayName:args.displayName,email:args.email};
  });
 }
}
