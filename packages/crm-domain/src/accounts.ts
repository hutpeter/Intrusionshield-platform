import { reconcileProfile, type Contact, type ApprovedProfile } from "./index.ts";

export type Account = Readonly<{tenantId:string; id:string; name:string; industry:string; parentId?:string}>;
export type AccountContact = Omit<Contact,"sourceProfileId"> & Readonly<{accountId:string;sourceProfileId?:string}>;
export type ProfileEvent = Readonly<{eventId:string; version:number; accountId:string; profile:ApprovedProfile}>;
const required = (v:string) => { if(typeof v !== "string" || !v.trim() || v.length > 300) throw new Error("Invalid field"); return v.trim(); };

/** In-memory reference adapter only. Scope is supplied by a trusted application boundary, never by request JSON. */
export class CustomerDirectory {
  #accounts = new Map<string,Account>();
  #contacts = new Map<string,Contact & Readonly<{accountId:string}>>();
  #manual = new Map<string,AccountContact>();
  #versions = new Map<string,number>();
  #events = new Map<string,string>();
  #key(tenant:string,id:string) { for(const v of [tenant,id]) { if(typeof v!=="string" || !v || v!==v.trim() || v.length>128) throw new Error("Invalid identifier"); } return JSON.stringify([tenant,id]); }
  createAccount(tenant:string,input:Omit<Account,"tenantId">):Account {
    const key=this.#key(tenant,input.id);
    if(this.#accounts.has(key)) throw new Error("Account already exists");
    if(input.parentId && !this.#accounts.has(this.#key(tenant,input.parentId))) throw new Error("Parent not found");
    const account=Object.freeze({tenantId:tenant,id:input.id,name:required(input.name),industry:required(input.industry),...(input.parentId?{parentId:input.parentId}:{})});
    this.#accounts.set(key,account); return account;
  }
  updateAccount(tenant:string,accountId:string,input:{name:string;industry:string}):Account|undefined {
    const key=this.#key(tenant,accountId);const old=this.#accounts.get(key);if(!old)return undefined;
    const updated=Object.freeze({...old,name:required(input.name),industry:required(input.industry)});
    this.#accounts.set(key,updated);return updated;
  }
  getAccount(tenant:string,id:string):Account|undefined {return this.#accounts.get(this.#key(tenant,id));}
  listAccounts(tenant:string):Account[] {required(tenant);return [...this.#accounts.values()].filter(a=>a.tenantId===tenant);}
  listContacts(tenant:string,accountId:string):AccountContact[] {
    if(!this.getAccount(tenant,accountId)) throw new Error("Account not found");
    return [...this.#contacts.values(),...this.#manual.values()].filter(c=>c.tenantId===tenant && c.accountId===accountId);
  }
  createManualContact(tenant:string,input:{id:string;accountId:string;displayName:string;email:string}):AccountContact {
    const key=this.#key(tenant,input.id);
    if(!this.getAccount(tenant,input.accountId)) throw new Error("Account not found");
    if(this.#manual.has(key)||[...this.#contacts.values()].some(c=>c.tenantId===tenant&&c.id===input.id)) throw new Error("Duplicate contact ID");
    const email=required(input.email);
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Invalid email");
    const contact=Object.freeze({tenantId:tenant,id:input.id,accountId:input.accountId,displayName:required(input.displayName),email});
    this.#manual.set(key,contact);return contact;
  }
  searchAccounts(tenant:string,query:string,offset=0,limit=50):{items:Account[];total:number} {
    if(typeof query!=="string"||query.length>300||!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>100) throw new Error("Invalid search");
    const q=query.trim().toLowerCase();
    const matches=this.listAccounts(tenant).filter(a=>a.name.toLowerCase().includes(q)||a.industry.toLowerCase().includes(q)).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
    return {items:matches.slice(offset,offset+limit),total:matches.length};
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
    if(!existing && (this.#manual.has(this.#key(tenant,newId)) || [...this.#contacts.values()].some(c=>c.tenantId===tenant&&c.id===newId))) throw new Error("Duplicate contact ID");
    const contact=Object.freeze({...reconcileProfile(tenant,existing,p,newId),accountId:event.accountId});
    this.#contacts.set(key,contact);this.#versions.set(key,event.version);this.#events.set(eventKey,fingerprint);return contact;
  }
}
