import { reconcileProfile, type Contact, type ApprovedProfile } from "./index.ts";

export type Account = Readonly<{tenantId:string; id:string; name:string; industry:string; parentId?:string}>;
export type AccountContact = Contact & Readonly<{accountId:string}>;
export type ProfileEvent = Readonly<{eventId:string; version:number; accountId:string; profile:ApprovedProfile}>;
const required = (v:string) => { if(typeof v !== "string" || !v.trim() || v.length > 300) throw new Error("Invalid field"); return v.trim(); };

/** In-memory reference adapter only. Scope is supplied by a trusted application boundary, never by request JSON. */
export class CustomerDirectory {
  #accounts = new Map<string,Account>();
  #contacts = new Map<string,AccountContact>();
  #versions = new Map<string,number>();
  #events = new Map<string,string>();
  #key(tenant:string,id:string) { return JSON.stringify([required(tenant),required(id)]); }
  createAccount(tenant:string,input:Omit<Account,"tenantId">):Account {
    const key=this.#key(tenant,input.id);
    if(this.#accounts.has(key)) throw new Error("Account already exists");
    if(input.parentId && !this.#accounts.has(this.#key(tenant,input.parentId))) throw new Error("Parent not found");
    const account=Object.freeze({tenantId:tenant,id:input.id,name:required(input.name),industry:required(input.industry),...(input.parentId?{parentId:input.parentId}:{})});
    this.#accounts.set(key,account); return account;
  }
  getAccount(tenant:string,id:string):Account|undefined {return this.#accounts.get(this.#key(tenant,id));}
  listAccounts(tenant:string):Account[] {required(tenant);return [...this.#accounts.values()].filter(a=>a.tenantId===tenant);}
  listContacts(tenant:string,accountId:string):AccountContact[] {
    if(!this.getAccount(tenant,accountId)) throw new Error("Account not found");
    return [...this.#contacts.values()].filter(c=>c.tenantId===tenant && c.accountId===accountId);
  }
  applyApprovedProfile(tenant:string,event:ProfileEvent,newId:string):AccountContact {
    const p=event.profile;
    if(p.tenantId!==tenant || p.approved!==true) throw new Error("Invalid event scope or approval");
    if(!Number.isSafeInteger(event.version)||event.version<1) throw new Error("Invalid version");
    if(!this.getAccount(tenant,event.accountId)) throw new Error("Account not found");
    const key=this.#key(tenant,p.profileId), eventKey=this.#key(tenant,event.eventId);
    const fingerprint=JSON.stringify([p.profileId,event.accountId,event.version,p.displayName,p.email]);
    const previous=this.#events.get(eventKey), existing=this.#contacts.get(key);
    if(previous!==undefined){if(previous!==fingerprint||!existing) throw new Error("Conflicting event");return existing;}
    if(existing && existing.accountId!==event.accountId) throw new Error("Account reassignment requires review");
    if(existing && event.version<=(this.#versions.get(key)??0)) throw new Error("Stale profile version");
    if(!existing && [...this.#contacts.values()].some(c=>c.tenantId===tenant&&c.id===newId)) throw new Error("Duplicate contact ID");
    const contact=Object.freeze({...reconcileProfile(tenant,existing,p,newId),accountId:event.accountId});
    this.#contacts.set(key,contact);this.#versions.set(key,event.version);this.#events.set(eventKey,fingerprint);return contact;
  }
}
