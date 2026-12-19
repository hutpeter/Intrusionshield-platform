import type {Account,AccountContact,ProfileEvent} from "./accounts.ts";
type Awaitable<T> = T | Promise<T>;
export type Permission = "crm.accounts.read"|"crm.accounts.create"|"crm.contacts.read"|"crm.contacts.create"|"crm.onboarding.consume";
export type VerifiedContext = Readonly<{tenantId:string;actorId:string;kind:"user"|"service";permissions:readonly Permission[]}>;
export type AuditActor = Readonly<{actorId:string;kind:"user"|"service"}>;
export interface DirectoryRepository {
 createAccount(tenant:string,input:Omit<Account,"tenantId">,actor:AuditActor):Awaitable<Account>;
 getAccount(tenant:string,id:string):Awaitable<Account|undefined>;
 searchAccounts(tenant:string,query:string,offset:number,limit:number):Awaitable<{items:Account[];total:number}>;
 listContacts(tenant:string,accountId:string):Awaitable<AccountContact[]>;
 createManualContact(tenant:string,input:{id:string;accountId:string;displayName:string;email:string},actor:AuditActor):Awaitable<AccountContact>;
 applyApprovedProfile(tenant:string,event:ProfileEvent,newId:string,actor:AuditActor):Awaitable<AccountContact>;
}
/** Context must be constructed by authenticated middleware; never deserialize it from client input. */
export class DirectoryService {
 readonly #repo:DirectoryRepository;
 constructor(repo:DirectoryRepository){this.#repo=repo;}
 #scope(ctx:VerifiedContext,permission:Permission,kind:"user"|"service"="user"):string {
  if(!ctx||ctx.kind!==kind||!ctx.actorId||!ctx.tenantId||ctx.tenantId!==ctx.tenantId.trim()||!ctx.permissions.includes(permission)) throw new Error("Forbidden");
  return ctx.tenantId;
 }
 async createAccount(ctx:VerifiedContext,input:Omit<Account,"tenantId">){return this.#repo.createAccount(this.#scope(ctx,"crm.accounts.create"),input,ctx);}
 async search(ctx:VerifiedContext,query="",offset=0,limit=50){return this.#repo.searchAccounts(this.#scope(ctx,"crm.accounts.read"),query,offset,limit);}
 async contacts(ctx:VerifiedContext,accountId:string){return this.#repo.listContacts(this.#scope(ctx,"crm.contacts.read"),accountId);}
 async createContact(ctx:VerifiedContext,input:{id:string;accountId:string;displayName:string;email:string}){return this.#repo.createManualContact(this.#scope(ctx,"crm.contacts.create"),input,ctx);}
 async consume(ctx:VerifiedContext,event:ProfileEvent,newId:string){const tenant=this.#scope(ctx,"crm.onboarding.consume","service");if(event.profile.tenantId!==tenant) throw new Error("Forbidden");return this.#repo.applyApprovedProfile(tenant,event,newId,ctx);}
}
